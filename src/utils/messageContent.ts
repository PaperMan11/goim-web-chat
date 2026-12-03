// 消息内容解析（纯函数）：图片 / 文件消息的 content 是 JSON 字符串，
// 展示层统一经这里解析，避免直接渲染原始 JSON。
// 协议结构（PictureContent / FileContent）以 @goim/web-sdk 为准，此处只补充
// 前端扩展字段 fileId / objectKey / mime（服务端透传，展示时优先用 fileId 现换 URL）。

import type { FileContent, PictureContent } from '@goim/web-sdk';

// 图片消息 content（ContentType.Picture 102）：协议 PictureContent + 前端扩展字段
export interface ImageMessageContent extends PictureContent {
  fileId: string;
  objectKey: string;
}

// 文件消息 content（ContentType.File 105）：协议 FileContent + 前端扩展字段
export interface FileMessageContent extends FileContent {
  fileId: string;
  objectKey: string;
  mime?: string;
}

// 解析图片消息 content
export function parseImageContent(raw?: string): ImageMessageContent | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as ImageMessageContent;
  } catch {
    return undefined;
  }
}

// 解析文件消息 content
export function parseFileContent(raw?: string): FileMessageContent | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as FileMessageContent;
  } catch {
    return undefined;
  }
}
