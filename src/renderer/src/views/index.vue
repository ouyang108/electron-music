<script setup lang="ts">
import Layout from '@renderer/layout/index.vue'
</script>
<template>
  <div class="flex">
    <Layout></Layout>
    <div class="px-4 py-6 flex-1">
      <div style="height: calc(100% - 70px)"><router-view></router-view></div>
    </div>
  </div>
</template>
<style lang="scss" scoped></style>
