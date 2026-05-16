import { createRouter, createWebHashHistory } from 'vue-router'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/',
      component: () => import('@renderer/views/index.vue'),
      redirect: '/home',

      children: [
        {
          path: '/home',
          component: () => import('@renderer/views/Home/index.vue')
        },
        {
          //
          path: '/sheet',
          component: () => import('@renderer/views/SheetMusicDisplay/index.vue')
        }
      ]
    }
  ]
})

export default router
