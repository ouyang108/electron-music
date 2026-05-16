<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import { useMusic } from '@renderer/hooks/useMusic'
// import { EssentiaWASM } from 'essentia.js'
const { musciUrl } = useMusic()
const metaMap = new Map<string, any>()
// audio element ref
const audio = ref<HTMLAudioElement | null>(null)

const isPlaying = ref(false)
const currentTime = ref(0)
const duration = ref(0)
const volume = ref(70)
const isDragging = ref(false)
const isMuted = ref(false)
const prevVolume = ref(70)

const songInfo = ref({
  title: '未知歌曲',
  artist: '未知歌手',
  cover: ''
})

const progressPercent = computed(() =>
  duration.value ? (currentTime.value / duration.value) * 100 : 0
)

function formatTime(s: number): string {
  if (!s || isNaN(s)) return '0:00'
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  return `${m}:${sec.toString().padStart(2, '0')}`
}

// ---- 音频事件 ----
function onTimeUpdate(): void {
  if (!isDragging.value && audio.value) {
    currentTime.value = audio.value.currentTime
  }
}

function onLoadedMetadata(): void {
  if (audio.value) {
    duration.value = audio.value.duration
    audio.value.volume = volume.value / 100
  }
}

function onEnded(): void {
  isPlaying.value = false
  currentTime.value = 0
}

// ---- 播放 / 暂停 ----
// 注意：audio.play() 返回 Promise，期间如果被 load()/src 变更等打断会
// reject 出 AbortError。必须 catch，否则会变成 Vue 的「未处理事件错误」
async function togglePlay(): Promise<void> {
  if (!audio.value || !musciUrl.value) return
  if (isPlaying.value) {
    audio.value.pause()
    isPlaying.value = false
  } else {
    try {
      await audio.value.play()
      isPlaying.value = true
    } catch (err) {
      // AbortError（被新的 load 打断）/ NotAllowedError（浏览器自动播放策略）等
      // 不抛到上层，保持 UI 状态一致
      isPlaying.value = false
      console.warn('[audio] play 被中断:', err)
    }
  }
}

// ---- 进度条拖拽 ----
function seekTo(ratio: number): void {
  currentTime.value = ratio * duration.value
  if (audio.value) audio.value.currentTime = currentTime.value
}

function onProgressMouseDown(e: MouseEvent): void {
  isDragging.value = true
  const bar = e.currentTarget as HTMLElement
  const rect = bar.getBoundingClientRect()
  seekTo(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)))

  const onMove = (ev: MouseEvent): void => {
    seekTo(Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)))
  }
  const onUp = (): void => {
    isDragging.value = false
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

// ---- 音量 ----
function onVolumeClick(e: MouseEvent): void {
  const bar = e.currentTarget as HTMLElement
  const rect = bar.getBoundingClientRect()
  const v = Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * 100)
  setVolume(v)
}

function onVolumeDragDown(e: MouseEvent): void {
  const bar = e.currentTarget as HTMLElement
  const rect = bar.getBoundingClientRect()
  setVolume(Math.round(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * 100))

  const onMove = (ev: MouseEvent): void => {
    setVolume(Math.round(Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)) * 100))
  }
  const onUp = (): void => {
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
}

function setVolume(v: number): void {
  volume.value = v
  isMuted.value = v === 0
  if (audio.value) audio.value.volume = v / 100
}

function toggleMute(): void {
  if (!audio.value) return
  if (isMuted.value) {
    setVolume(prevVolume.value || 70)
    isMuted.value = false
  } else {
    prevVolume.value = volume.value
    setVolume(0)
    isMuted.value = true
  }
}

const setSongInfo = (meta: any): void => {
  songInfo.value.title = meta.title || '未知歌曲'
  songInfo.value.artist = meta.artist || '未知歌手'
  songInfo.value.cover = meta.cover || ''
}
// 解析meta
const parseMeta = async (url: string): Promise<any> => {
  if (metaMap.has(url)) {
    setSongInfo(metaMap.get(url))
    return
  }
  const meta = await window.electron.ipcRenderer.invoke('parseAudioMetadata', url)
  if (meta) {
    metaMap.set(url, meta)
    setSongInfo(meta)
    return
  }
  // TODO:应该重置数据，这里不做处理了
}

// ---- url 变化时自动加载并播放 ----
// 切歌防抖：保留当前一次加载的「标识」，旧加载发生在后续切换时直接放弃，
// 避免上一首的 canplay 回调晚到时去 play 新一首
let loadToken = 0

watch(musciUrl, async (url) => {
  if (!audio.value || !url) return

  const myToken = ++loadToken

  // 先暂停当前正在播放/加载的内容，避免 play() 被后续 load 打断
  try {
    audio.value.pause()
  } catch {
    /* 忽略 */
  }

  isPlaying.value = false
  currentTime.value = 0
  duration.value = 0
  audio.value.load()

  // 元信息可以并行解析
  parseMeta(url).catch((err) => console.warn('[meta] 解析失败:', err))

  audio.value.addEventListener(
    'canplay',
    () => {
      // 如果已经又切歌了，丢弃这次回调
      if (myToken !== loadToken || !audio.value) return
      audio.value
        .play()
        .then(() => {
          if (myToken === loadToken) isPlaying.value = true
        })
        .catch((err) => {
          // 被新一次 load 打断 → AbortError，正常忽略
          console.warn('[audio] 自动播放失败/被中断:', err)
        })
    },
    { once: true }
  )
})

onMounted(() => {
  if (audio.value) audio.value.volume = volume.value / 100
})
</script>

<template>
  <div
    class="fixed bottom-0 left-0 w-full h-17.5 bg-[#12122a] border-t border-white/[0.08] flex items-center px-6 gap-6 box-border z-1000 select-none"
  >
    <!-- 歌曲信息 -->
    <div class="flex items-center gap-3 min-w-[200px]">
      <div
        class="w-11 h-11 rounded-md bg-[#2a2a4a] flex items-center justify-center text-xl shrink-0 overflow-hidden"
      >
        <span v-if="!songInfo.cover">🎵</span>
        <img v-else :src="songInfo.cover" alt="cover" class="w-full h-full object-cover" />
      </div>
      <div class="flex flex-col gap-0.75 overflow-hidden">
        <span class="text-[13px] font-medium text-[#e0e0e0] truncate">{{ songInfo.title }}</span>
        <span class="text-[11px] text-[#888] truncate">{{ songInfo.artist }}</span>
      </div>
    </div>

    <!-- 播放控制 + 进度条 -->
    <div class="flex-1 flex flex-col items-center gap-1.5">
      <div class="flex items-center gap-2">
        <button
          class="bg-transparent border-0 cursor-pointer text-base text-[#aaa] py-1 px-2 rounded leading-none transition-[color,background] duration-150 hover:text-white hover:bg-white/[0.08]"
          title="上一首"
        >
          ⏮
        </button>
        <button
          class="bg-transparent border-0 cursor-pointer text-xl text-[#6495ed] py-[6px] px-3 rounded leading-none transition-[color,background] duration-150 hover:text-[#88aaff] hover:bg-white/[0.08]"
          :title="isPlaying ? '暂停' : '播放'"
          @click="togglePlay"
        >
          {{ isPlaying ? '⏸' : '▶' }}
        </button>
        <button
          class="bg-transparent border-0 cursor-pointer text-base text-[#aaa] py-1 px-2 rounded leading-none transition-[color,background] duration-150 hover:text-white hover:bg-white/[0.08]"
          title="下一首"
        >
          ⏭
        </button>
      </div>

      <div class="w-full flex items-center gap-2">
        <span class="text-[11px] text-[#666] min-w-[32px] text-center">{{
          formatTime(currentTime)
        }}</span>
        <div
          class="group flex-1 h-4 flex items-center cursor-pointer"
          @mousedown="onProgressMouseDown"
          @click.stop
        >
          <div class="w-full h-[4px] bg-white/[0.12] rounded-sm overflow-visible relative">
            <div
              class="h-full bg-linear-to-r from-[#6495ed] to-[#a78bfa] rounded-sm relative transition-[width] duration-100 ease-linear"
              :style="{ width: progressPercent + '%' }"
            >
              <div
                class="absolute -right-[5px] top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-white shadow-[0_0_4px_rgba(100,149,237,0.6)] opacity-0 scale-0 group-hover:opacity-100 group-hover:scale-100 transition-[opacity,transform] duration-150"
                :class="{ 'opacity-100 scale-100': isDragging }"
              ></div>
            </div>
          </div>
        </div>
        <span class="text-[11px] text-[#666] min-w-[32px] text-center">{{
          formatTime(duration)
        }}</span>
      </div>
    </div>

    <!-- 音量 -->
    <div class="flex items-center gap-2 min-w-[140px] justify-end">
      <span class="text-[14px] cursor-pointer" @click="toggleMute">{{
        isMuted || volume === 0 ? '🔇' : volume < 50 ? '🔉' : '🔊'
      }}</span>
      <div
        class="w-20 h-4 flex items-center cursor-pointer"
        @mousedown="onVolumeDragDown"
        @click="onVolumeClick"
      >
        <div class="w-full h-[3px] bg-white/[0.12] rounded-sm">
          <div
            class="h-full bg-[#6495ed] rounded-sm transition-[width] duration-50"
            :style="{ width: volume + '%' }"
          ></div>
        </div>
      </div>
      <span class="text-[11px] text-[#666] min-w-[24px] text-right">{{ volume }}</span>
    </div>
    <!-- class="hidden" -->
    <audio
      ref="audio"
      :src="musciUrl"
      class="hidden"
      @timeupdate="onTimeUpdate"
      @loadedmetadata="onLoadedMetadata"
      @ended="onEnded"
    ></audio>
  </div>
</template>
