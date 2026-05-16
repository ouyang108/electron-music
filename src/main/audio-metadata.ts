// =====================================================================
// 音频元信息解析（统一走 HTTP）
// ---------------------------------------------------------------------
// 使用 music-metadata 解析音频元信息（标题、歌手、专辑、时长、封面
// 等）。读取方式统一通过 HTTP，这样无论是本地音频服务（
// http://127.0.0.1:xxxx/play/<token>）还是任意线上音频地址都能复用
// 同一套逻辑。封面图会被转成 data URL，渲染进程可以直接
// <img :src="..."> 显示，无需再发一次请求。
//
// 之所以放在主进程：
//   1. Electron 的 net.fetch 不受 CORS 限制，可访问任意线上资源；
//   2. 解析过程中只读取必要字节，metadata 拿到后即可 cancel 流，
//      避免把整个音频文件下完才出结果。
// =====================================================================

import { net } from 'electron'
import { parseWebStream } from 'music-metadata'
import { basename, extname } from 'path'

// 对外统一的元信息结构，所有字段都给默认值，前端不用再判空
export interface AudioMetadata {
  /** 歌曲标题（缺失时回退为 URL 中的文件名） */
  title: string
  /** 歌手（多歌手会用 / 连接） */
  artist: string
  /** 专辑 */
  album: string
  /** 时长（秒） */
  duration: number
  /** 比特率（bps） */
  bitrate: number
  /** 采样率（Hz） */
  sampleRate: number
  /** 声道数 */
  numberOfChannels: number
  /** 封面图片的 data URL，没有就是空字符串 */
  cover: string
  /** 流派列表 */
  genre: string[]
  /** 年份，没有就是 null */
  year: number | null
  /** 容器格式（mp3 / flac / ogg ...），不一定有 */
  container: string
}

/**
 * 从 URL 的 pathname 中推断文件名（去扩展名），用于标题兜底
 */
function getFallbackTitle(url: string): string {
  try {
    const filename = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '')
    return basename(filename, extname(filename)) || '未知歌曲'
  } catch {
    return '未知歌曲'
  }
}

/**
 * 解析音频的元信息（走 HTTP）
 *
 * @param url 任意可访问的音频 URL（本地服务 URL / 线上 URL 均可）
 * @returns 统一格式的元信息对象
 * @throws URL 为空、请求失败或解析失败时抛出
 */
export async function parseAudioMetadata(url: string): Promise<AudioMetadata> {
  if (!url) {
    throw new Error('音频 URL 不能为空')
  }

  // 用 Electron 的 net.fetch：自动处理代理 / 重定向，不受 CORS 限制
  const response = await net.fetch(url)
  if (!response.ok) {
    throw new Error(`获取音频失败: ${response.status} ${response.statusText}`)
  }
  if (!response.body) {
    throw new Error('音频响应体为空')
  }

  // 把 Content-Type 透传给解析器，帮助它更快定位格式（部分容器需要）
  const contentType = response.headers.get('content-type') ?? undefined

  try {
    const metadata = await parseWebStream(
      response.body,
      contentType ? { mimeType: contentType } : undefined
    )
    const { common, format } = metadata

    // 取第一张封面，转 data URL；多张封面（front/back）一般用第一张
    let cover = ''
    if (common.picture && common.picture.length > 0) {
      const pic = common.picture[0]
      const base64 = Buffer.from(pic.data).toString('base64')
      cover = `data:${pic.format};base64,${base64}`
    }

    // 歌手字段：优先用 artists 数组拼接，回退到 artist / albumartist
    const artist =
      (common.artists && common.artists.length > 0 ? common.artists.join(' / ') : common.artist) ||
      common.albumartist ||
      '未知歌手'

    return {
      title: common.title || getFallbackTitle(url),
      artist,
      album: common.album || '未知专辑',
      duration: format.duration ?? 0,
      bitrate: format.bitrate ?? 0,
      sampleRate: format.sampleRate ?? 0,
      numberOfChannels: format.numberOfChannels ?? 0,
      cover,
      genre: common.genre ?? [],
      year: common.year ?? null,
      container: format.container ?? ''
    }
  } finally {
    // 解析完立即取消下载，避免大文件把整个 body 拉完
    try {
      await response.body.cancel()
    } catch {
      /* 流可能已被消费完，cancel 抛错不影响结果，忽略 */
    }
  }
}
