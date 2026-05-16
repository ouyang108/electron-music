<script setup lang="ts">
import { onMounted, ref } from 'vue'
import ReadFile from './components/ReadFile.vue'
import Spectrum from './components/Spectrum.vue'
import { useMusic } from '@renderer/hooks/useMusic'
import { initEssentia, generateSpectrogram, type SpectrogramResult } from '@renderer/utils/music'

// 提前预热 essentia.js（首次加载 wasm 较慢，提前加载体验更顺滑）
onMounted(async () => {
  await initEssentia()
})

const { setMusicUrl } = useMusic()
const audio = ref<HTMLAudioElement | null>(null)
const isPlaying = ref(false)
const fileName = ref('')

// 频谱数据 + 生成状态
const spectrum = ref<SpectrogramResult | null>(null)
const isGeneratingSpectrum = ref(false)

const handleSelectFile = async (): Promise<void> => {
  // 1. 调用主进程的文件选择对话框，拿到本地绝对路径
  const result = await window.electron.ipcRenderer.invoke('selectFile')
  if (result.canceled || !result.filePaths.length) return

  const filePath = result.filePaths[0] // 例如 "D:\Documents\音乐\许嵩-乌鸦.mp3"

  // 2. 让主进程把这个路径注册到本地 HTTP 服务，返回形如
  //    http://127.0.0.1:<port>/play/<token> 的可播放 URL
  const httpUrl: string = await window.electron.ipcRenderer.invoke('registerAudioFile', filePath)

  // 3. 取文件名用于 UI 展示；把 HTTP URL 交给播放器
  fileName.value = filePath.split(/[\\/]/).pop() ?? ''

  setMusicUrl(httpUrl)

  // // 4. 异步生成频谱（不阻塞播放）
  isGeneratingSpectrum.value = true
  spectrum.value = null
  try {
    spectrum.value = await generateSpectrogram(httpUrl, {
      frameSize: 2048,
      hopSize: 1024
    })
  } catch (err) {
    console.error('频谱生成失败:', err)
  } finally {
    isGeneratingSpectrum.value = false
  }
}
// onMounted(() => {
//   setMusicUrl(
//     'http://m801.music.126.net/20260403173658/21bf24c261ac23a4e6f6cd18552e5f32/jdymusic/obj/wo3DlMOGwrbDjj7DisKw/58863705938/e606/4d0d/0e3b/b855357a04c7bba49a1b2df1b16aea2b.mp3?vuutv=Fk07Q0ontjsZU6znrE/jflDXeq4IymXFWFkWw4EtXFFDNdr0yWOFs/zRxYAdRmhjktyxvYsGWD2QEFMjdTi/HAk49HX1sGARdM8wTdbIVqY='
//   )
// })
const togglePlay = (): void => {
  if (!audio.value) return
  if (isPlaying.value) {
    audio.value.pause()
    isPlaying.value = false
  } else {
    audio.value.play()
    isPlaying.value = true
  }
}
</script>
<template>
  <div class="flex flex-col" style="height: 100%">
    <ReadFile @select-file="handleSelectFile"></ReadFile>
    <div v-if="fileName" class="player">
      <span class="file-name">{{ fileName }}</span>
      <button @click="togglePlay">{{ isPlaying ? '暂停' : '播放' }}</button>
    </div>

    <!-- 频谱区域 -->
    <div v-if="isGeneratingSpectrum" class="spectrum-status">频谱生成中…</div>
    <!-- 占据满剩余空间 -->
    <div class="flex-1" style="height: 100%">
      <Spectrum v-if="spectrum" :data="spectrum" height="100%" class="spectrum" />
    </div>
  </div>
</template>
<style lang="scss" scoped>
.player {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  margin-top: 12px;
  background: #1a1f2e;
  border-radius: 8px;
  color: #fff;

  .file-name {
    flex: 1;
    font-size: 14px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  button {
    padding: 6px 16px;
    background: #5b4ef8;
    border: none;
    border-radius: 6px;
    color: #fff;
    cursor: pointer;
    font-size: 13px;
  }
}

.spectrum-status {
  margin-top: 12px;
  padding: 10px 14px;
  background: #1a1f2e;
  border-radius: 6px;
  color: #aaa;
  font-size: 13px;
}

.spectrum {
  margin-top: 12px;
}
</style>
