<script setup lang="ts">
import Menu from './component/Menu.vue'
import Footer from './component/Footer.vue'
</script>
<template>
  <div class="layout">
    <Menu />

    <Footer />
  </div>
</template>
<style lang="scss" scoped>
.layout {
  display: flex;
  height: 100vh;
  overflow: hidden;
}

.content {
  flex: 1;
  overflow-y: auto;
  padding-bottom: 70px; // 留出 Footer 高度
}
</style>
