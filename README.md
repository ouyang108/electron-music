# electron-music

基于 Electron + Vue 3 + TypeScript 的本地音乐播放与音频分析桌面应用。

支持：本地音频播放（HTTP 流 + Range 支持）、元信息解析、频谱图可视化、以及把音频转成五线谱（OpenSheetMusicDisplay 渲染）。重计算放在 Web Worker 中，主线程不卡顿。

---

## 目录

- [功能特性](#功能特性)
- [技术栈](#技术栈)
- [架构概览](#架构概览)
- [快速开始](#快速开始)
- [项目结构](#项目结构)
- [核心模块说明](#核心模块说明)
- [关键设计点](#关键设计点)
- [已知限制 / 后续优化](#已知限制--后续优化)

---

## 功能特性

| 模块 | 说明 |
|---|---|
| 本地音频播放 | 选择本地音频文件，通过主进程内建的 HTTP 服务流式播放（支持拖动进度） |
| 元信息解析 | 解析标题 / 歌手 / 专辑 / 时长 / 封面图，统一走 HTTP，本地或线上音频都支持 |
| 频谱图 | 用 essentia.js 在 Web Worker 中计算频谱，主线程 canvas 渲染热力图 |
| 五线谱 | 用 PitchYinFFT 单声部音高检测 → MusicXML → OpenSheetMusicDisplay 渲染 |
| 进度反馈 | Worker 实时上报进度，UI 显示百分比进度条 |

---

## 技术栈

- **Electron** + **electron-vite** — 桌面应用框架
- **Vue 3** + **TypeScript** + **Vue Router** — 前端
- **Tailwind CSS v4** + **SCSS** — 样式
- **essentia.js** — 音频信号处理（FFT / 音高检测，WASM 实现）
- **music-metadata** — 音频元信息解析
- **opensheetmusicdisplay (OSMD)** — MusicXML → SVG 五线谱渲染
- **Web Worker** — 隔离 essentia 重计算，避免阻塞 UI

---

## 架构概览

```
┌─────────────────── 主进程（Node / Electron）────────────────────┐
│  local-audio-server.ts   本地 HTTP 服务 (127.0.0.1:随机端口)    │
│    └─ /play/<token>      Range 流式读文件                       │
│  audio-metadata.ts       net.fetch + music-metadata 解析元信息  │
│  index.ts                窗口创建 + IPC 编排                    │
└────────────────────────────────┬────────────────────────────────┘
                                 │ IPC (registerAudioFile / parseAudioMetadata / ...)
                                 ▼
┌─────────────────── 渲染进程（Chromium）────────────────────────┐
│  views/Home              文件选择 + 当前歌曲 + 频谱图           │
│  views/SheetMusicDisplay 五线谱生成 + 渲染                     │
│  layout/Footer           全局播放器（进度条/音量/暂停）          │
│                                                                  │
│  utils/music.ts          主线程 API：spectrogram / transcribe   │
│       └─→ Web Worker (spectrogram.worker.ts)                    │
│              essentia.js：Spectrum / PitchYinFFT / ...           │
└─────────────────────────────────────────────────────────────────┘
```

---

## 快速开始

### 环境

- Node.js 18+
- pnpm 8+

### 安装

```bash
pnpm install
```

### 开发模式

```bash
pnpm dev
```

### 打包

```bash
pnpm build:win    # Windows
pnpm build:mac    # macOS
pnpm build:linux  # Linux
```

### 代码检查 / 格式化

```bash
pnpm lint
pnpm format
pnpm typecheck
```

---

## 项目结构

```
electron-music/
├── electron.vite.config.ts           electron-vite 配置
├── src/
│   ├── main/                         主进程
│   │   ├── index.ts                  应用入口（创建窗口、注册 IPC）
│   │   ├── local-audio-server.ts     本地 HTTP 音频服务（Range + token）
│   │   └── audio-metadata.ts         音频元信息解析（统一 HTTP）
│   ├── preload/
│   │   └── index.ts                  preload 暴露 electronAPI
│   └── renderer/
│       ├── index.html                CSP / 入口
│       └── src/
│           ├── main.ts               Vue 入口
│           ├── App.vue
│           ├── router/               vue-router 配置
│           ├── hooks/
│           │   └── useMusic.ts       全局当前播放 URL
│           ├── utils/
│           │   ├── music.ts          频谱 + 转谱 主线程 API
│           │   ├── spectrogram.worker.ts   Web Worker（essentia 计算）
│           │   └── tailwind.ts
│           ├── layout/
│           │   ├── index.vue
│           │   └── component/
│           │       ├── Menu.vue
│           │       └── Footer.vue    全局播放器（含 metadata 解析）
│           └── views/
│               ├── index.vue
│               ├── Home/             首页：选歌 + 频谱
│               │   ├── index.vue
│               │   └── components/
│               │       ├── ReadFile.vue
│               │       └── Spectrum.vue   canvas 频谱热力图
│               └── SheetMusicDisplay/
│                   └── index.vue     五线谱生成页（含进度条 + OSMD）
└── package.json
```

---

## 核心模块说明

### 1. 本地 HTTP 音频服务 — [src/main/local-audio-server.ts](src/main/local-audio-server.ts)

启动一个仅监听 `127.0.0.1` 的 HTTP 服务，用于让渲染进程通过普通 `http://` URL 播放本地文件。

- **为什么不直接用 `file://` 或自定义协议**：自定义协议在某些 Chromium 安全策略下被拦，对第三方库也不友好。HTTP 是最通用方案，浏览器原生 Range 请求 + `<audio>` 拖动进度都开箱即用。
- **Range 请求支持**：解析 `Range: bytes=start-end`，用 `createReadStream(path, { start, end })` 流式回 `206 Partial Content`，浏览器播放器拖进度条会自动发 Range，服务端按字节切片回。
- **Token 机制**：通过 IPC `registerAudioFile(path)` 注册一个本地路径，返回 `http://127.0.0.1:<port>/play/<token>`。本地路径不会出现在 URL 中。

**IPC 接口**：

| 方法 | 描述 |
|---|---|
| `selectFile` | 弹出系统文件选择框，只允许音频文件 |
| `registerAudioFile(path)` | 注册本地路径 → 返回可播放 HTTP URL |
| `parseAudioMetadata(url)` | 解析音频元信息（标题/歌手/封面） |
| `getAudioServerPort` | 获取当前 HTTP 服务端口 |

### 2. 音频元信息解析 — [src/main/audio-metadata.ts](src/main/audio-metadata.ts)

用 `electron.net.fetch` 拉音频流 → `music-metadata.parseWebStream` 解析，元数据拿到后立即 `body.cancel()` 关流，避免大文件被整段下完。

- 同时支持**本地服务 URL** 和**任意线上 URL**（net.fetch 不受 CORS 限制）。
- 封面图转 data URL，前端 `<img :src="cover">` 直接显示。

### 3. 频谱 / 转谱（Worker）— [src/renderer/src/utils/spectrogram.worker.ts](src/renderer/src/utils/spectrogram.worker.ts)

一个 Worker 内部加载 essentia.js，处理两类任务：

#### `spectrogram` — 生成频谱图
- 切帧（默认 frameSize=2048 / hopSize=1024）→ Hann 加窗 → FFT
- 返回 `frames: Float32Array[]`（每帧幅度谱）
- 主线程 canvas 渲染为热力图（[Spectrum.vue](src/renderer/src/views/Home/components/Spectrum.vue)）

#### `transcribe` — 音频转 MusicXML（单声部）
- 用 **PitchYinFFT** 逐帧检测音高（不是 PredominantPitchMelodia，那个慢 50 倍）
- pitch contour → 合并连续同 MIDI 帧成音符 → 过滤短噪声
- 按 BPM 量化到 1/16 分音符 → 按 4/4 拍切小节 → 拼 MusicXML
- **进度上报**：每 1% 通过 `postMessage({ id, progress })` 上报

### 4. 主线程 Worker 调度 — [src/renderer/src/utils/music.ts](src/renderer/src/utils/music.ts)

- Worker 单例 + 请求 ID 调度（一个 Worker 多路复用）
- `callWorker(type, payload, transfer, onProgress)`：通过 Transferable 零拷贝传 PCM，进度回调实时调用

**对外 API**：

```ts
// 预热 essentia（建议页面 onMounted 调一次）
initEssentia(): Promise<void>

// 生成频谱图
generateSpectrogram(url, { frameSize, hopSize, windowType }): Promise<SpectrogramResult>

// 单声部转 MusicXML（带进度）
transcribeAudio(url, { bpm, onProgress }): Promise<TranscribeResult>
```

### 5. 五线谱页 — [src/renderer/src/views/SheetMusicDisplay/index.vue](src/renderer/src/views/SheetMusicDisplay/index.vue)

- 复用 `useMusic()` 取当前播放 URL
- 点击「生成乐谱」→ `transcribeAudio()` → 进度条实时更新
- 拿到 MusicXML 后 `OpenSheetMusicDisplay.load(xml).render()` 出 SVG
- BPM 改变会自动重新量化重绘

---

## 关键设计点

### CSP（内容安全策略）

`src/renderer/index.html` 的 meta CSP 需要放行：
- `media-src ... http: https:` — 让 `<audio>` 能加载 HTTP 流
- `connect-src 'self' http://127.0.0.1:* https:` — 让 `fetch()` 能访问本地服务和线上 URL
- `script-src ... 'wasm-unsafe-eval'` — 让 essentia.js 的 WASM 跑起来

### Web Worker 通信

```
主线程                              Worker
  │                                   │
  ├── postMessage({type, payload}, [transfer])
  │                                   ├── 加载 essentia (init 时一次)
  │                                   ├── 计算...
  │ ◄── postMessage({id, progress}) ──┤  (多次)
  │   (handler.onProgress(p))         ├── 计算...
  │                                   │
  │ ◄── postMessage({id, ok, result}, [transfer])
  │   (handler.resolve(result))       │
```

- **Transferable**：PCM Float32Array 的 `ArrayBuffer` 用 transfer 移交，主线程之后不再持有，零拷贝。
- **多路复用**：同一个 Worker 处理 `init` / `spectrogram` / `transcribe`，wasm 只加载一次。

### 播放器：`play() 被打断`

`HTMLAudioElement.play()` 是 Promise，被 `load()` 打断时会 reject `AbortError`。
[Footer.vue](src/renderer/src/layout/component/Footer.vue) 中：
- 切歌时**先 pause 再 load**
- 用递增的 `loadToken` 防抖，丢弃晚到的 canplay 回调
- 所有 `play()` 都带 `.catch()`，避免 Vue 报「未处理事件错误」

---

## 已知限制 / 后续优化

| 限制 | 说明 | 可能的优化 |
|---|---|---|
| 转谱仅单声部 | PitchYinFFT 是 monophonic，无法从多乐器混音抽旋律 | 接 [basic-pitch](https://github.com/spotify/basic-pitch)（ONNX 模型，复音转谱） |
| BPM 需手动给 | 默认 120，错了会影响量化结果 | essentia `RhythmExtractor2013` 自动估计 |
| 量化硬截到 1/16 | 自由节奏会损失 | 节拍格点对齐 + 自适应量化 |
| OSMD 无暗色主题 | `.osmd-container` 直接给白底 | OSMD 支持自定义颜色，可深度配置 |
| 频谱大文件卡顿 | 长曲子（>10min）传 PCM 到 Worker 时仍有一定开销 | 分块流式处理 |

---

## 许可证

MIT
