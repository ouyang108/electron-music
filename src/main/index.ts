import { app, shell, BrowserWindow, ipcMain, dialog } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { startLocalServer, registerFile, getServerPort } from './local-audio-server'
import { parseAudioMetadata } from './audio-metadata'

function createWindow(): void {
  // 创建主窗口
  const mainWindow = new BrowserWindow({
    width: 900,
    height: 670,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // 开发模式走 vite 的 dev server，生产模式加载打包后的 html
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// 应用就绪后启动本地音频服务，并注册 IPC 接口
app.whenReady().then(async () => {
  // 先把本地音频服务跑起来，拿到端口后再继续后续初始化
  try {
    const port = await startLocalServer()
    console.log(`[local-audio-server] 已启动: http://127.0.0.1:${port}`)
  } catch (err) {
    console.error('[local-audio-server] 启动失败:', err)
  }

  // 设置应用 ID（Windows 任务栏归类用）
  electronApp.setAppUserModelId('com.electron')

  // 开发模式下注册快捷键工具
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // 简易 IPC 测试通道
  ipcMain.on('ping', () => console.log('pong'))

  // 弹出文件选择框，仅允许常见音频格式
  ipcMain.handle('selectFile', async () => {
    return dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Audio', extensions: ['mp3', 'flac', 'wav', 'ogg', 'aac', 'm4a'] }]
    })
  })

  // 把渲染进程传过来的本地路径注册到 HTTP 服务上，返回可播放的 URL
  ipcMain.handle('registerAudioFile', (_event, filePath: string) => {
    return registerFile(filePath)
  })

  // 暴露端口号，方便前端做调试/状态展示
  ipcMain.handle('getAudioServerPort', () => getServerPort())

  // 解析音频元信息（标题/歌手/专辑/封面 等），统一通过 HTTP 读取，
  // 既支持本地音频服务的 URL，也支持任意线上音频地址
  ipcMain.handle('parseAudioMetadata', async (_event, url: string) => {
    return parseAudioMetadata(url)
  })

  createWindow()

  app.on('activate', function () {
    // macOS 上点击 dock 图标且没有窗口时重新创建窗口
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// 关闭所有窗口时退出应用（macOS 除外）
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// 此处可继续追加其它主进程逻辑
