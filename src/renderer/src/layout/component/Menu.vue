<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
const router = useRouter()
interface MenuItem {
  id: number
  name: string
  icon: string
  path?: string
}

interface MenuGroup {
  id: number
  name: string
  icon: string
  path?: string
  expanded?: boolean
  children?: MenuItem[]
}

const menuGroups = ref<MenuGroup[]>([
  {
    id: 1,
    name: '首页',
    icon: '🎵',
    expanded: true,
    path: '/home'
    // children: [
    //   { id: 11, name: '本地音乐', icon: '💿', path: '/local' },
    //   { id: 12, name: '最近播放', icon: '🕐', path: '/recent' },
    //   { id: 13, name: '下载管理', icon: '⬇️', path: '/download' }
    // ]
  },
  {
    id: 2,
    name: '乐谱库',
    icon: '🔍',
    expanded: false,
    path: '/sheet'
    // children: [
    //   { id: 21, name: '个性推荐', icon: '✨', path: '/recommend' },
    //   { id: 22, name: '排行榜', icon: '🏆', path: '/rank' },
    //   { id: 23, name: '歌单广场', icon: '🎶', path: '/plaza' },
    //   { id: 24, name: '电台', icon: '📻', path: '/radio' }
    // ]
  },
  {
    id: 3,
    name: '处理中',
    icon: '❤️',
    expanded: false
    // children: [
    //   { id: 31, name: '我喜欢的音乐', icon: '💖', path: '/liked' },
    //   { id: 32, name: '收藏的歌单', icon: '📁', path: '/playlists' },
    //   { id: 33, name: '收藏的专辑', icon: '📀', path: '/albums' },
    //   { id: 34, name: '关注的歌手', icon: '🎤', path: '/artists' }
    // ]
  },
  { id: 5, name: '每日推荐', icon: '🌟', path: '/daily' },
  { id: 6, name: '播放历史', icon: '📋', path: '/history' },
  {
    id: 4,
    name: '设置',
    icon: '⚙️',
    expanded: false
    // children: [
    //   { id: 41, name: '音质设置', icon: '🎚️', path: '/quality' },
    //   { id: 42, name: '主题外观', icon: '🎨', path: '/theme' },
    //   { id: 43, name: '版本信息', icon: 'ℹ️', path: '/version' }
    // ]
  }
])

const activeId = ref<number>(11)
const menuOpen = ref<boolean>(true)

function toggleMenu(): void {
  menuOpen.value = !menuOpen.value
}

function toggleGroup(group: MenuGroup): void {
  if (group.children?.length) {
    group.expanded = !group.expanded
  }
}

function selectGroup(group: MenuGroup): void {
  if (!group.children?.length) {
    activeId.value = group.id
    if (group.path) router.push(group.path)
  }
}

function selectItem(item: MenuItem): void {
  activeId.value = item.id
}
</script>

<template>
  <div class="menu" :class="{ collapsed: !menuOpen }">
    <div class="menu-header">
      <span class="menu-logo">🎧</span>
      <span class="menu-title">音乐播放器</span>
      <button class="menu-toggle" @click="toggleMenu">
        <span class="toggle-arrow" :class="{ collapsed: !menuOpen }">‹</span>
      </button>
    </div>

    <nav class="menu-nav">
      <div v-for="group in menuGroups" :key="group.id" class="menu-group">
        <!-- 无 children：直接可点击的叶子节点 -->
        <div
          v-if="!group.children?.length"
          class="group-header"
          :class="{ active: activeId === group.id }"
          :title="menuOpen ? '' : group.name"
          @click="selectGroup(group)"
        >
          <span class="group-icon">{{ group.icon }}</span>
          <span class="group-name">{{ group.name }}</span>
        </div>

        <!-- 有 children：可展开的分组 -->
        <template v-else>
          <div class="group-header" :title="menuOpen ? '' : group.name" @click="toggleGroup(group)">
            <span class="group-icon">{{ group.icon }}</span>
            <span class="group-name">{{ group.name }}</span>
            <span class="group-arrow" :class="{ expanded: group.expanded }">›</span>
          </div>

          <transition name="collapse">
            <ul v-show="group.expanded && menuOpen" class="menu-children">
              <li
                v-for="item in group.children"
                :key="item.id"
                class="menu-item"
                :class="{ active: activeId === item.id }"
                @click="selectItem(item)"
              >
                <span class="item-icon">{{ item.icon }}</span>
                <span class="item-name">{{ item.name }}</span>
              </li>
            </ul>
          </transition>
        </template>
      </div>
    </nav>
  </div>
</template>

<style lang="scss" scoped>
.menu {
  width: 220px;
  height: 100vh;
  background: #1a1a2e;
  color: #e0e0e0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  user-select: none;
  transition: width 0.3s ease;

  &.collapsed {
    width: 52px;

    .menu-header {
      padding: 16px 6px;
      justify-content: center;
      gap: 0;

      .menu-logo,
      .menu-title {
        display: none;
      }
    }

    .group-name,
    .group-arrow,
    .item-name {
      opacity: 0;
      width: 0;
      overflow: hidden;
    }
  }
}

.menu-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 20px 16px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);

  .menu-logo {
    font-size: 22px;
    flex-shrink: 0;
  }

  .menu-title {
    flex: 1;
    font-size: 15px;
    font-weight: 600;
    color: #fff;
    letter-spacing: 0.5px;
    white-space: nowrap;
    transition:
      opacity 0.2s ease,
      width 0.3s ease;
  }
}

.menu-toggle {
  flex-shrink: 0;
  background: none;
  border: none;
  cursor: pointer;
  padding: 2px 4px;
  border-radius: 4px;
  line-height: 1;

  &:hover {
    background: rgba(255, 255, 255, 0.1);
  }

  .toggle-arrow {
    font-size: 18px;
    color: #888;
    display: inline-block;
    transition: transform 0.3s ease;

    &.collapsed {
      transform: rotate(180deg);
    }
  }
}

.menu-nav {
  flex: 1;
  overflow-y: auto;
  padding: 8px 0;

  &::-webkit-scrollbar {
    width: 4px;
  }
  &::-webkit-scrollbar-thumb {
    background: rgba(255, 255, 255, 0.15);
    border-radius: 2px;
  }
}

.menu-group {
  margin-bottom: 2px;
}

.group-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 16px;
  cursor: pointer;
  transition: background 0.2s;
  border-radius: 6px;
  margin: 0 6px;

  &:hover {
    background: rgba(255, 255, 255, 0.06);
  }

  &.active {
    background: rgba(100, 149, 237, 0.2);
    color: #6495ed;
  }

  .group-icon {
    font-size: 15px;
    width: 20px;
    text-align: center;
  }

  .group-name {
    flex: 1;
    font-size: 13px;
    font-weight: 500;
    color: #aaa;
    letter-spacing: 0.3px;
    white-space: nowrap;
    transition:
      opacity 0.2s ease,
      width 0.3s ease;
  }

  .group-arrow {
    font-size: 16px;
    color: #666;
    transition: transform 0.25s ease;
    display: inline-block;
    line-height: 1;

    &.expanded {
      transform: rotate(90deg);
    }
  }
}

.menu-children {
  list-style: none;
  margin: 0;
  padding: 2px 0 4px;
  overflow: hidden;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 16px 8px 40px;
  cursor: pointer;
  border-radius: 6px;
  margin: 1px 6px;
  transition:
    background 0.15s,
    color 0.15s;

  &:hover {
    background: rgba(255, 255, 255, 0.06);
    color: #fff;
  }

  &.active {
    background: rgba(100, 149, 237, 0.2);
    color: #6495ed;

    .item-icon {
      filter: none;
    }
  }

  .item-icon {
    font-size: 13px;
    width: 18px;
    text-align: center;
  }

  .item-name {
    font-size: 13px;
    white-space: nowrap;
    transition:
      opacity 0.2s ease,
      width 0.3s ease;
  }
}

// 展开收缩动画
.collapse-enter-active,
.collapse-leave-active {
  transition:
    max-height 0.28s ease,
    opacity 0.2s ease;
  max-height: 300px;
  opacity: 1;
}

.collapse-enter-from,
.collapse-leave-to {
  max-height: 0;
  opacity: 0;
}
</style>
