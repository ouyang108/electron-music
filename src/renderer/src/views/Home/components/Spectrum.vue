<script setup lang="ts">
// =====================================================================
// 频谱图渲染组件
// ---------------------------------------------------------------------
// 接收 generateSpectrogram() 的输出，以 canvas 像素方式绘制：
//   - 横轴：时间（帧）
//   - 纵轴：频率（低频在底，高频在顶）
//   - 颜色：能量强度（黑 -> 紫红 -> 橙 -> 黄 -> 白 的简易热力色）
// 为了画面更清晰，幅度做了对数压缩 + 对各帧做了全局归一化。
// =====================================================================
import { ref, watch, onMounted } from 'vue'
import type { SpectrogramResult } from '@renderer/utils/music'

const props = defineProps<{
  /** 频谱数据，传 null 时不绘制 */
  data: SpectrogramResult | null
  /** 画布高度，默认 200 像素 */
  height?: number | string
}>()

// canvas 元素引用
const canvasRef = ref<HTMLCanvasElement | null>(null)

/**
 * 简单热力色映射：把 0~1 的强度映射到 RGB
 *   0   → 黑
 *   1/3 → 红
 *   2/3 → 黄
 *   1   → 白
 */
function heatmapColor(t: number): [number, number, number] {
  const v = Math.max(0, Math.min(1, t))
  const r = Math.floor(255 * Math.min(1, v * 3))
  const g = Math.floor(255 * Math.max(0, Math.min(1, v * 3 - 1)))
  const b = Math.floor(255 * Math.max(0, Math.min(1, v * 3 - 2)))
  return [r, g, b]
}

/**
 * 把频谱数据绘制到 canvas
 */
function render(): void {
  const canvas = canvasRef.value
  if (!canvas || !props.data) return
  const { frames, numFrames, numBins } = props.data
  if (!numFrames || !numBins) return

  // 画布尺寸：宽 = 帧数（1帧 1像素），高 = 自定义
  const W = numFrames
  const H = typeof props.height === 'string' ? parseInt(props.height) : (props.height ?? 200)
  canvas.width = W
  canvas.height = H

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // 求全局最大幅度，做归一化（避免不同曲子绘制差异过大）
  let max = 0
  for (const frame of frames) {
    for (let i = 0; i < frame.length; i++) {
      if (frame[i] > max) max = frame[i]
    }
  }
  if (max === 0) max = 1

  const imageData = ctx.createImageData(W, H)
  const pixels = imageData.data

  for (let x = 0; x < numFrames; x++) {
    const frame = frames[x]
    for (let y = 0; y < H; y++) {
      // 翻转 y 轴：底部对应低频，顶部对应高频
      const binIdx = Math.floor(((H - 1 - y) / H) * numBins)
      const magnitude = frame[binIdx] / max
      // 对数压缩动态范围，让弱信号也能看清
      const intensity = Math.log10(magnitude * 9 + 1)
      const [r, g, b] = heatmapColor(intensity)
      const idx = (y * W + x) * 4
      pixels[idx] = r
      pixels[idx + 1] = g
      pixels[idx + 2] = b
      pixels[idx + 3] = 255
    }
  }

  ctx.putImageData(imageData, 0, 0)
}

// 数据变化时重新绘制
watch(() => props.data, render, { immediate: false })
onMounted(render)
</script>

<template>
  <canvas ref="canvasRef" class="spectrum-canvas" />
</template>

<style scoped>
.spectrum-canvas {
  width: 100%;
  display: block;
  background: #000;
  border-radius: 6px;
  /* canvas 实际像素宽=帧数，CSS 拉伸时用平滑像素显示更顺眼 */
  image-rendering: auto;
  height: 100%;
}
</style>
