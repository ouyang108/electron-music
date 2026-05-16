// =====================================================================
// 音频频谱工具（主线程入口，重计算放在 Web Worker）
// ---------------------------------------------------------------------
// 流程：
//   1. 主线程：HTTP 拉音频 → decodeAudioData 解成 PCM
//      （AudioContext 只能在主线程用，无法放进 Worker）
//   2. Worker：拿到 PCM 后做加窗 + FFT，返回 spectrogram
//      （重计算不阻塞主线程）
//   3. PCM 和返回的每帧幅度谱 buffer 都通过 Transferable 移交，零拷贝
// =====================================================================

// 频谱生成参数
export interface SpectrogramOptions {
  /** FFT 帧长度，常用 1024 / 2048 / 4096，默认 2048 */
  frameSize?: number
  /** 帧步长，决定时间分辨率，默认 frameSize / 2 */
  hopSize?: number
  /** 加窗类型 */
  windowType?: 'hann' | 'hamming' | 'blackmanharris62' | 'square'
}

// 频谱生成结果
export interface SpectrogramResult {
  /** 每一帧的幅度谱（长度均为 frameSize/2 + 1） */
  frames: Float32Array[]
  /** 帧数（时间维度） */
  numFrames: number
  /** 每帧频点数（频率维度） */
  numBins: number
  /** 采样率（Hz） */
  sampleRate: number
  /** 帧长 */
  frameSize: number
  /** 帧步长 */
  hopSize: number
  /** 音频总时长（秒） */
  duration: number
  /** 相邻两帧的时间差（秒），= hopSize / sampleRate */
  hopDuration: number
}

// ---------------------------------------------------------------------
// Worker 单例 + 请求 ID 调度
// ---------------------------------------------------------------------

let worker: Worker | null = null
let nextRequestId = 0
// 待响应的请求表：id -> { resolve, reject, onProgress? }
//   - resolve/reject：最终完成
//   - onProgress：worker 中间发的进度消息（不会触发 resolve）
const pendingRequests = new Map<
  number,
  {
    resolve: (v: unknown) => void
    reject: (err: Error) => void
    onProgress?: (progress: number) => void
  }
>()

/**
 * 懒加载 Worker：第一次调用时才创建，后续复用
 */
function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./spectrogram.worker.ts', import.meta.url), {
    type: 'module'
  })
  // 统一的消息派发：根据 id 找到对应 handler；progress 消息单独走，不结束 Promise
  worker.onmessage = (e: MessageEvent): void => {
    const { id, ok, result, error, progress } = e.data ?? {}
    const handler = pendingRequests.get(id)
    if (!handler) return

    // 进度消息：调用回调后不移除 handler，等最终结果
    if (typeof progress === 'number') {
      handler.onProgress?.(progress)
      return
    }

    pendingRequests.delete(id)
    if (ok) handler.resolve(result)
    else handler.reject(new Error(error ?? 'worker 返回错误'))
  }
  // worker 整个挂掉时把所有 pending 全部 reject，避免悬挂的 Promise
  worker.onerror = (err): void => {
    for (const [id, handler] of pendingRequests) {
      handler.reject(new Error(`worker 异常: ${err.message}`))
      pendingRequests.delete(id)
    }
  }
  return worker
}

/**
 * 向 Worker 发一个请求，等待对应 id 的响应
 *
 * @param onProgress 可选：Worker 会在中间发 `{ id, progress: 0~1 }` 消息时回调
 */
function callWorker<T>(
  type: string,
  payload?: unknown,
  transfer?: Transferable[],
  onProgress?: (progress: number) => void
): Promise<T> {
  const w = getWorker()
  const id = nextRequestId++
  return new Promise<T>((resolve, reject) => {
    pendingRequests.set(id, {
      resolve: resolve as (v: unknown) => void,
      reject,
      onProgress
    })
    w.postMessage({ id, type, payload }, transfer ?? [])
  })
}

// ---------------------------------------------------------------------
// 对外 API
// ---------------------------------------------------------------------

/**
 * 预热 essentia.js（在 Worker 内一次性加载 wasm）
 * 进入页面时调用一次，能让后续 generateSpectrogram 第一次也很快
 */
async function initEssentia(): Promise<void> {
  await callWorker<void>('init')
}

/**
 * 用 Web Worker 生成完整音频的频谱图
 *
 * @param url     音频 URL（本地服务 / 线上均可）
 * @param options 帧参数
 */
async function generateSpectrogram(
  url: string,
  options: SpectrogramOptions = {}
): Promise<SpectrogramResult> {
  const frameSize = options.frameSize ?? 2048
  const hopSize = options.hopSize ?? frameSize / 2
  const windowType = options.windowType ?? 'hann'

  // 1. 主线程 fetch + 解码（AudioContext 只能在主线程）
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`获取音频失败: ${response.status} ${response.statusText}`)
  }
  const arrayBuffer = await response.arrayBuffer()

  const audioCtx = new AudioContext()
  let audioBuffer: AudioBuffer
  try {
    audioBuffer = await audioCtx.decodeAudioData(arrayBuffer)
  } finally {
    audioCtx.close()
  }

  // 取左声道做单声道分析；getChannelData 返回的是 AudioBuffer 内部内存的视图，
  // close 之后可能失效，必须 copy 一份再传给 Worker
  const pcm = new Float32Array(audioBuffer.getChannelData(0))
  const sampleRate = audioBuffer.sampleRate
  const duration = audioBuffer.duration

  // 2. 把 PCM 用 Transferable 形式扔给 Worker（零拷贝）
  //    传走后 pcm 在主线程会变成 0 长度，但我们也不再用了
  const result = await callWorker<SpectrogramResult>(
    'spectrogram',
    {
      channelData: pcm,
      sampleRate,
      duration,
      frameSize,
      hopSize,
      windowType
    },
    [pcm.buffer]
  )

  return result
}

// ---------------------------------------------------------------------
// 单声部转谱（音频 → MusicXML）
// ---------------------------------------------------------------------

/** 转谱后的单个音符（MVP：仅 pitch + time，时长以秒为单位） */
export interface TranscribedNote {
  midi: number
  start: number
  duration: number
}

/** 转谱返回结果 */
export interface TranscribeResult {
  /** OSMD 可直接渲染的 MusicXML 字符串 */
  musicXml: string
  /** 识别出的音符序列（如果你想做高亮 / 跟随播放可以用） */
  notes: TranscribedNote[]
  /** 用于量化的 BPM */
  bpm: number
  /** 音频总时长（秒） */
  duration: number
}

export interface TranscribeOptions {
  /** 量化用的 BPM，默认 120 */
  bpm?: number
  /** 进度回调，参数为 0~1 之间的进度 */
  onProgress?: (progress: number) => void
}

/**
 * 把音频 URL 转成 MusicXML（单声部，基于 essentia 的 PredominantPitchMelodia）
 *
 * 流程：主线程 fetch + decodeAudioData → PCM 通过 Transferable 给 Worker →
 *      essentia 抽 pitch contour → 量化成音符 → 生成 MusicXML 字符串。
 */
async function transcribeAudio(
  url: string,
  options: TranscribeOptions = {}
): Promise<TranscribeResult> {
  const bpm = options.bpm ?? 120

  // 1. 主线程拉音频并解码（AudioContext 只能在主线程）
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`获取音频失败: ${response.status} ${response.statusText}`)
  }
  const arrayBuffer = await response.arrayBuffer()

  const audioCtx = new AudioContext()
  let audioBuffer: AudioBuffer
  try {
    audioBuffer = await audioCtx.decodeAudioData(arrayBuffer)
  } finally {
    audioCtx.close()
  }

  // 取左声道；getChannelData 是内部内存视图，必须 copy
  const pcm = new Float32Array(audioBuffer.getChannelData(0))
  const sampleRate = audioBuffer.sampleRate
  const duration = audioBuffer.duration

  // 2. 用 Transferable 把 PCM 移交给 Worker（零拷贝）
  //    onProgress 在 worker 处理过程中会被多次调用
  const result = await callWorker<TranscribeResult>(
    'transcribe',
    {
      channelData: pcm,
      sampleRate,
      duration,
      bpm
    },
    [pcm.buffer],
    options.onProgress
  )

  return result
}

export { initEssentia, generateSpectrogram, transcribeAudio }
