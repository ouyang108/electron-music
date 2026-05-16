// =====================================================================
// 音频分析 Web Worker
// ---------------------------------------------------------------------
// 主线程负责 fetch + decodeAudioData，把 PCM Float32Array 通过
// Transferable 传过来。Worker 里做：
//   1. type=init        预热 essentia.js（加载 wasm）
//   2. type=spectrogram 切帧 + 加窗 + FFT，输出 spectrogram
//   3. type=transcribe  PredominantPitchMelodia + 量化 → MusicXML
//
// 通信协议（主 -> Worker）：
//   { id: number, type: string, payload?: any }
//
// 通信协议（Worker -> 主）：
//   { id, ok: true, result?: any }
//   { id, ok: false, error: string }
// =====================================================================

import { Essentia } from 'essentia.js'
import { EssentiaWASM } from 'essentia.js/dist/essentia-wasm.es.js'

// Worker 内部的 essentia 单例
let essentia: any = null
let initPromise: Promise<void> | null = null

// 兼容不同版本的 wasm 导出形态
async function init(): Promise<void> {
  if (essentia) return
  if (!initPromise) {
    initPromise = (async () => {
      if (typeof EssentiaWASM.Essentia === 'function') {
        essentia = new EssentiaWASM.Essentia(EssentiaWASM)
      } else {
        const Module =
          typeof EssentiaWASM === 'function'
            ? await (EssentiaWASM as () => unknown)()
            : EssentiaWASM
        essentia = new Essentia(Module)
      }
    })()
  }
  await initPromise
}

// ---------------------------------------------------------------------
// Spectrogram 任务
// ---------------------------------------------------------------------

interface SpectrogramPayload {
  channelData: Float32Array
  sampleRate: number
  duration: number
  frameSize: number
  hopSize: number
  windowType: string
}

function computeSpectrogram(payload: SpectrogramPayload): {
  frames: Float32Array[]
  numFrames: number
  numBins: number
  sampleRate: number
  frameSize: number
  hopSize: number
  duration: number
  hopDuration: number
} {
  const { channelData, sampleRate, duration, frameSize, hopSize, windowType } = payload
  const numFrames = Math.max(0, Math.floor((channelData.length - frameSize) / hopSize) + 1)
  const frames: Float32Array[] = []

  for (let i = 0; i < numFrames; i++) {
    const start = i * hopSize
    const frameData = new Float32Array(frameSize)
    frameData.set(channelData.subarray(start, start + frameSize))

    const frameVec = essentia.arrayToVector(frameData)
    const windowed = essentia.Windowing(frameVec, false, frameSize, windowType)
    const spectrum = essentia.Spectrum(windowed.frame, frameSize)

    frames.push(essentia.vectorToArray(spectrum.spectrum))

    frameVec.delete?.()
    windowed.frame.delete?.()
    spectrum.spectrum.delete?.()
  }

  return {
    frames,
    numFrames,
    numBins: frames[0]?.length ?? 0,
    sampleRate,
    frameSize,
    hopSize,
    duration,
    hopDuration: hopSize / sampleRate
  }
}

// ---------------------------------------------------------------------
// Transcribe 任务（音频 → 单声部 MusicXML）
// ---------------------------------------------------------------------

interface TranscribePayload {
  channelData: Float32Array
  sampleRate: number
  duration: number
  /** 量化用的 BPM，默认 120 */
  bpm?: number
}

interface TranscribedNote {
  /** MIDI 编号（60 = 中央 C） */
  midi: number
  /** 起始时间（秒） */
  start: number
  /** 持续时长（秒） */
  duration: number
}

/**
 * 把 essentia 的 pitch contour 切成离散音符
 * 规则：连续帧 pitch > 0 且 confidence 足够，并且 midi 编号相同，归为一个音符
 */
function pitchContourToNotes(
  pitches: Float32Array,
  confidences: Float32Array,
  hopTime: number,
  confThreshold = 0.4,
  minDurationSec = 0.08
): TranscribedNote[] {
  const notes: TranscribedNote[] = []
  let current: { midi: number; startFrame: number; endFrame: number } | null = null

  for (let i = 0; i < pitches.length; i++) {
    const freq = pitches[i]
    const conf = confidences[i] ?? 0

    // 静音 / 低置信 → 结束当前音符
    if (freq <= 0 || conf < confThreshold) {
      if (current) {
        notes.push({
          midi: current.midi,
          start: current.startFrame * hopTime,
          duration: (current.endFrame - current.startFrame + 1) * hopTime
        })
        current = null
      }
      continue
    }

    const midi = Math.round(69 + 12 * Math.log2(freq / 440))

    if (!current) {
      current = { midi, startFrame: i, endFrame: i }
    } else if (current.midi === midi) {
      current.endFrame = i
    } else {
      notes.push({
        midi: current.midi,
        start: current.startFrame * hopTime,
        duration: (current.endFrame - current.startFrame + 1) * hopTime
      })
      current = { midi, startFrame: i, endFrame: i }
    }
  }

  if (current) {
    notes.push({
      midi: current.midi,
      start: current.startFrame * hopTime,
      duration: (current.endFrame - current.startFrame + 1) * hopTime
    })
  }

  // 过滤过短的（多半是噪声）
  return notes.filter((n) => n.duration >= minDurationSec)
}

// MIDI -> {step, octave, alter}
function midiToPitch(midi: number): { step: string; octave: number; alter: number } {
  const names = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B']
  const alters = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0]
  const idx = ((midi % 12) + 12) % 12
  const octave = Math.floor(midi / 12) - 1
  return { step: names[idx], octave, alter: alters[idx] }
}

// divisions(1/16=1) -> 五线谱类型名
function divisionsToType(divs: number): string {
  if (divs >= 16) return 'whole'
  if (divs >= 8) return 'half'
  if (divs >= 4) return 'quarter'
  if (divs >= 2) return 'eighth'
  return '16th'
}

interface MusicEvent {
  type: 'note' | 'rest'
  midi?: number
  divs: number
}

/**
 * 把识别出的音符序列转 MusicXML 字符串（简单 4/4 拍 + 1/16 量化）
 */
function notesToMusicXml(notes: TranscribedNote[], bpm: number): string {
  const beatsPerSecond = bpm / 60
  // 1 division = 1/16 音符
  const divisionsPerQuarter = 4
  const secondsPerDivision = 1 / (beatsPerSecond * divisionsPerQuarter)
  const divisionsPerMeasure = 16 // 4/4 拍

  // 1. 把 note + 间隙休止 转成连续事件
  const events: MusicEvent[] = []
  let cursor = 0
  for (const n of notes) {
    if (n.start > cursor + secondsPerDivision / 2) {
      const restDivs = Math.max(1, Math.round((n.start - cursor) / secondsPerDivision))
      events.push({ type: 'rest', divs: restDivs })
      cursor += restDivs * secondsPerDivision
    }
    const noteDivs = Math.max(1, Math.round(n.duration / secondsPerDivision))
    events.push({ type: 'note', midi: n.midi, divs: noteDivs })
    cursor += noteDivs * secondsPerDivision
  }

  // 2. 按 16 divisions 切小节，跨小节的事件拆开
  const measures: MusicEvent[][] = [[]]
  let usedDivs = 0
  for (const evt of events) {
    let remaining = evt.divs
    while (remaining > 0) {
      const space = divisionsPerMeasure - usedDivs
      const take = Math.min(remaining, space)
      measures[measures.length - 1].push({ ...evt, divs: take })
      usedDivs += take
      remaining -= take
      if (usedDivs >= divisionsPerMeasure) {
        measures.push([])
        usedDivs = 0
      }
    }
  }

  // 3. 末尾不足一小节用休止符补齐
  if (measures.length > 0) {
    const last = measures[measures.length - 1]
    const lastDivs = last.reduce((s, e) => s + e.divs, 0)
    if (lastDivs === 0) {
      measures.pop()
    } else if (lastDivs < divisionsPerMeasure) {
      last.push({ type: 'rest', divs: divisionsPerMeasure - lastDivs })
    }
  }

  // 4. 没识别出任何音符时，至少给一个空小节，让 OSMD 不会报错
  if (measures.length === 0) {
    measures.push([{ type: 'rest', divs: divisionsPerMeasure }])
  }

  // 5. 拼 XML
  const buildNote = (evt: MusicEvent): string => {
    const t = divisionsToType(evt.divs)
    if (evt.type === 'rest') {
      return `<note><rest/><duration>${evt.divs}</duration><type>${t}</type></note>`
    }
    const p = midiToPitch(evt.midi!)
    const alterTag = p.alter !== 0 ? `<alter>${p.alter}</alter>` : ''
    return `<note><pitch><step>${p.step}</step>${alterTag}<octave>${p.octave}</octave></pitch><duration>${evt.divs}</duration><type>${t}</type></note>`
  }

  let xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list>
    <score-part id="P1"><part-name>Voice</part-name></score-part>
  </part-list>
  <part id="P1">`

  measures.forEach((measure, idx) => {
    xml += `\n    <measure number="${idx + 1}">`
    if (idx === 0) {
      xml += `\n      <attributes>
        <divisions>${divisionsPerQuarter}</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type></direction>`
    }
    for (const evt of measure) {
      xml += '\n      ' + buildNote(evt)
    }
    xml += '\n    </measure>'
  })

  xml += '\n  </part>\n</score-partwise>'
  return xml
}

/**
 * 通过自己控制的「分帧循环」逐帧跑 PitchYinFFT，单声部音高检测。
 *
 * 为什么换掉 PredominantPitchMelodia：
 *   - PredominantPitchMelodia 内部要算 salience + 全局 pitch contour 追踪，
 *     5 分钟的歌实测能跑 1-3 分钟，对单声部转谱是大炮打蚊子。
 *   - PitchYinFFT 每帧 ~1ms，整首歌可以在几秒内跑完。
 *     代价：不能从多乐器混音里抽旋律（这里就是要单声部）。
 *
 * 同时把进度通过 postMessage 实时回传给主线程。
 *
 * @param msgId 任务 ID，进度消息需要带它，前端才能对得上
 */
function computeTranscription(
  payload: TranscribePayload,
  msgId: number
): {
  musicXml: string
  notes: TranscribedNote[]
  bpm: number
  duration: number
} {
  const { channelData, sampleRate, duration } = payload
  const bpm = payload.bpm ?? 120

  // 选参数：frameSize 2048 给较好频率分辨率，hopSize 512 给 ~12ms 时间分辨率
  const frameSize = 2048
  const hopSize = 512
  const numFrames = Math.max(0, Math.floor((channelData.length - frameSize) / hopSize) + 1)

  // 预分配输出（注意：vectorToArray 返回的也是新 Float32Array，但这里我们逐帧累积）
  const pitches = new Float32Array(numFrames)
  const confidences = new Float32Array(numFrames)

  // 进度节流：每个 1% 阶段最多发一次，避免高频消息把主线程刷爆
  let lastProgressStep = -1

  for (let i = 0; i < numFrames; i++) {
    const start = i * hopSize
    // copy 一份避免和原 buffer 共享
    const frameData = new Float32Array(frameSize)
    frameData.set(channelData.subarray(start, start + frameSize))

    const frameVec = essentia.arrayToVector(frameData)
    const windowed = essentia.Windowing(frameVec, false, frameSize, 'hann')
    const spectrum = essentia.Spectrum(windowed.frame, frameSize)

    // PitchYinFFT 参数：minFreq=80(E2)，maxFreq=2000(B6)，tolerance=0.15
    const pitchResult = essentia.PitchYinFFT(
      spectrum.spectrum,
      frameSize,
      true, // interpolate
      2000, // maxFrequency
      80, // minFrequency
      sampleRate,
      0.15 // tolerance（越小越严格）
    )
    pitches[i] = pitchResult.pitch
    confidences[i] = pitchResult.pitchConfidence

    // 释放 wasm 占用
    frameVec.delete?.()
    windowed.frame.delete?.()
    spectrum.spectrum.delete?.()

    // 进度（100 步精度）
    const step = Math.floor((i / numFrames) * 100)
    if (step !== lastProgressStep) {
      lastProgressStep = step
      ;(self as any).postMessage({ id: msgId, progress: step / 100 })
    }
  }

  // 跑完显式给一个 100%
  ;(self as any).postMessage({ id: msgId, progress: 1 })

  const hopTime = hopSize / sampleRate
  const notes = pitchContourToNotes(pitches, confidences, hopTime)
  const musicXml = notesToMusicXml(notes, bpm)

  return { musicXml, notes, bpm, duration }
}

// ---------------------------------------------------------------------
// 消息分发
// ---------------------------------------------------------------------

self.onmessage = async (e: MessageEvent): Promise<void> => {
  const { id, type, payload } = e.data ?? {}
  try {
    if (type === 'init') {
      await init()
      ;(self as any).postMessage({ id, ok: true })
      return
    }

    if (type === 'spectrogram') {
      await init()
      const result = computeSpectrogram(payload as SpectrogramPayload)
      const transferables = result.frames.map((f) => f.buffer)
      ;(self as any).postMessage({ id, ok: true, result }, transferables)
      return
    }

    if (type === 'transcribe') {
      await init()
      // 把任务 id 传进去，里面会用它发进度消息
      const result = computeTranscription(payload as TranscribePayload, id)
      ;(self as any).postMessage({ id, ok: true, result })
      return
    }

    ;(self as any).postMessage({ id, ok: false, error: `未知消息类型: ${type}` })
  } catch (err) {
    ;(self as any).postMessage({
      id,
      ok: false,
      error: (err as Error)?.message ?? String(err)
    })
  }
}
