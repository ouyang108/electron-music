<script setup lang="ts">
const emit = defineEmits<{
  selectFile: []
  record: []
  aiGenerate: []
}>()
</script>

<template>
  <div class="read-file-container">
    <button class="ai-generate-btn" @click="emit('aiGenerate')">AI 生成</button>

    <div class="content">
      <h1 class="title">音乐转乐谱 · 智能识别</h1>
      <p class="subtitle">音频 / 哼唱一键生成简谱、五线谱、和弦谱</p>

      <div class="actions">
        <button class="btn btn-primary" @click="emit('selectFile')">选择音频文件</button>
        <button class="btn btn-outline" @click="emit('record')">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M12 15c1.66 0 3-1.34 3-3V6c0-1.66-1.34-3-3-3S9 4.34 9 6v6c0 1.66 1.34 3 3 3zm-1-9c0-.55.45-1 1-1s1 .45 1 1v6c0 .55-.45 1-1 1s-1-.45-1-1V6z"
            />
            <path
              d="M17 12c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-2.08c3.39-.49 6-3.39 6-6.92h-2z"
            />
          </svg>
          录音转谱
        </button>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.read-file-container {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  min-height: 220px;
  background: #1a1f2e;
  border-radius: 12px;
  padding: 40px 24px;
  box-sizing: border-box;
}

.ai-generate-btn {
  position: absolute;
  top: 16px;
  right: 16px;
  padding: 6px 14px;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.3);
  border-radius: 6px;
  color: rgba(255, 255, 255, 0.7);
  font-size: 13px;
  cursor: pointer;
  transition:
    border-color 0.2s,
    color 0.2s;

  &:hover {
    border-color: rgba(255, 255, 255, 0.6);
    color: #fff;
  }
}

.content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  color: #fff;
  letter-spacing: 0.02em;
}

.subtitle {
  margin: 0;
  font-size: 14px;
  color: rgba(255, 255, 255, 0.5);
}

.actions {
  display: flex;
  gap: 12px;
  margin-top: 8px;
}

.btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 24px;
  border-radius: 8px;
  font-size: 15px;
  font-weight: 500;
  cursor: pointer;
  transition:
    opacity 0.2s,
    background 0.2s;

  &:hover {
    opacity: 0.85;
  }
}

.btn-primary {
  background: #5b4ef8;
  border: none;
  color: #fff;
}

.btn-outline {
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.3);
  color: rgba(255, 255, 255, 0.8);

  &:hover {
    border-color: rgba(255, 255, 255, 0.6);
    color: #fff;
    opacity: 1;
  }
}
</style>
