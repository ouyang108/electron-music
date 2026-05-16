<script setup lang="ts">
// =====================================================================
// 五线谱页面
// ---------------------------------------------------------------------
// 流程：
//   1. 从 useMusic() 拿当前播放的音频 URL（本地服务地址或线上地址）
//   2. 点击「生成乐谱」→ transcribeAudio() 走 Web Worker：
//        Worker 跑 essentia 的 PredominantPitchMelodia → 量化成 MusicXML
//   3. 拿到 MusicXML 后用 OpenSheetMusicDisplay 在主线程渲染到 SVG
//
// 注：OSMD 直接操作 DOM/SVG，必须在主线程；重计算放在 Worker 里就行。
// =====================================================================
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
import { OpenSheetMusicDisplay } from 'opensheetmusicdisplay'
import { useMusic } from '@renderer/hooks/useMusic'
import { transcribeAudio, type TranscribeResult } from '@renderer/utils/music'

const { musciUrl } = useMusic()

// OSMD 渲染容器 ref
const osmdContainer = ref<HTMLDivElement | null>(null)
// OSMD 实例（懒加载创建）
let osmd: OpenSheetMusicDisplay | null = null

// 转谱状态
const isTranscribing = ref(false)
const errorMsg = ref('')
const transcribeResult = ref<TranscribeResult | null>(null)
// 进度 0~1（worker 实时上报）
const progress = ref(0)

// BPM 输入，量化精度的关键（影响节奏读出来准不准）
const bpm = ref(120)

/**
 * 初始化 OSMD 实例（仅一次）
 */
function ensureOsmd(): OpenSheetMusicDisplay | null {
  if (osmd) return osmd
  if (!osmdContainer.value) return null
  osmd = new OpenSheetMusicDisplay(osmdContainer.value, {
    autoResize: true,
    backend: 'svg',
    drawTitle: false,
    drawComposer: false,
    drawCredits: false,
    drawPartNames: false,
    pageBackgroundColor: '#ffffff'
  })
  return osmd
}

/**
 * 用 OSMD 把 MusicXML 渲染到 div
 */
async function renderMusicXml(xml: string): Promise<void> {
  const instance = ensureOsmd()
  if (!instance) return
  await instance.load(xml)
  instance.render()
}

/**
 * 点击「生成乐谱」入口：当前歌曲 → MusicXML → 渲染
 */
async function handleGenerate(): Promise<void> {
  errorMsg.value = ''
  if (!musciUrl.value) {
    errorMsg.value = '请先在首页选择一首音乐'
    return
  }

  isTranscribing.value = true
  transcribeResult.value = null
  progress.value = 0
  try {
    const result = await transcribeAudio(musciUrl.value, {
      bpm: bpm.value,
      // worker 实时上报 0~1 的进度
      onProgress: (p) => {
        progress.value = p
      }
    })
    transcribeResult.value = result
    await renderMusicXml(result.musicXml)
  } catch (err) {
    console.error('[transcribe] 失败:', err)
    errorMsg.value = (err as Error)?.message ?? '生成乐谱失败'
  } finally {
    isTranscribing.value = false
  }
}

/**
 * BPM 变更时如果已经有结果，按新 BPM 重新生成（重新走 worker 量化）
 * 注意：这里偷懒重新整段做。若想更轻量，可以把 notes 缓存，BPM 改了
 * 只重新跑 notesToMusicXml 那一步——但那部分目前在 Worker 里。
 */
watch(bpm, () => {
  if (transcribeResult.value && !isTranscribing.value) {
    handleGenerate()
  }
})

onMounted(() => {
  // 进入页面就把 OSMD 实例建出来，第一次渲染更快
  ensureOsmd()
})

onBeforeUnmount(() => {
  // OSMD 没有显式 destroy，清空容器即可
  if (osmdContainer.value) osmdContainer.value.innerHTML = ''
  osmd = null
})
</script>

<template>
  <div class="sheet-page">
    <!-- 顶部操作栏 -->
    <div class="toolbar">
      <button class="btn-primary" :disabled="isTranscribing || !musciUrl" @click="handleGenerate">
        {{ isTranscribing ? '生成中…' : '生成乐谱' }}
      </button>

      <label class="bpm-label">
        BPM:
        <input v-model.number="bpm" type="number" min="40" max="240" class="bpm-input" />
      </label>

      <span v-if="musciUrl" class="hint">当前歌曲：{{ musciUrl.split('/').pop() }}</span>
      <span v-else class="hint">未选择音频，请先去「首页」选一首</span>
    </div>

    <!-- 错误信息 -->
    <div v-if="errorMsg" class="error">{{ errorMsg }}</div>

    <!-- 转谱进度 -->
    <div v-if="isTranscribing" class="status">
      <div class="status-row">
        <span>正在分析音频并生成乐谱…</span>
        <span class="status-percent">{{ Math.round(progress * 100) }}%</span>
      </div>
      <div class="progress-bar">
        <div class="progress-fill" :style="{ width: `${progress * 100}%` }"></div>
      </div>
    </div>

    <!-- OSMD 渲染容器 -->
    <div ref="osmdContainer" class="osmd-container"></div>

    <!-- 调试信息 -->
    <div v-if="transcribeResult" class="meta">
      共 {{ transcribeResult.notes.length }} 个音符 · 时长
      {{ transcribeResult.duration.toFixed(2) }}s · BPM {{ transcribeResult.bpm }}
    </div>
  </div>
</template>

<style lang="scss" scoped>
.sheet-page {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  color: #ddd;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 16px;
  background: #1a1f2e;
  border-radius: 8px;
}

.btn-primary {
  padding: 8px 18px;
  background: #5b4ef8;
  border: none;
  border-radius: 6px;
  color: #fff;
  cursor: pointer;
  font-size: 14px;

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.bpm-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #aaa;
}

.bpm-input {
  width: 64px;
  padding: 4px 8px;
  background: #0e1018;
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 4px;
  color: #fff;
  font-size: 13px;
}

.hint {
  font-size: 12px;
  color: #888;
  margin-left: auto;
  max-width: 50%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.error {
  padding: 10px 14px;
  background: #3a1f1f;
  border: 1px solid #6b3a3a;
  border-radius: 6px;
  color: #ff8a8a;
  font-size: 13px;
}

.status {
  padding: 10px 14px;
  background: #1a1f2e;
  border-radius: 6px;
  color: #aaa;
  font-size: 13px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.status-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.status-percent {
  font-variant-numeric: tabular-nums;
  color: #6495ed;
  font-weight: 600;
}

.progress-bar {
  width: 100%;
  height: 6px;
  background: rgba(255, 255, 255, 0.08);
  border-radius: 3px;
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  background: linear-gradient(90deg, #6495ed, #a78bfa);
  border-radius: 3px;
  transition: width 120ms linear;
}

// OSMD 渲染白底，便于阅读
.osmd-container {
  flex: 1;
  min-height: 360px;
  background: #fff;
  border-radius: 8px;
  padding: 16px;
  overflow: auto;
}

.meta {
  font-size: 12px;
  color: #888;
  padding: 0 4px;
}
</style>
