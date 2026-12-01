// 消息内容解析（纯函数）：图片 / 文件消息的 content 是 JSON 字符串，
// 展示层统一经这里解析，避免直接渲染原始 JSON。
// 归入 utils 是为了让 components 不直接依赖 im/api 层。

// 图片消息 content（JSON 字符串写入 MsgData.content）
// 协议 PictureContent 结构：{ origPictureElem: { url, width, height, fileSize, type } }
// 扩展字段 fileId / objectKey 由前端自行加，服务端透传；展示时优先用 fileId 现换 URL
export interface ImageMessageContent {
  fileId: string;
  objectKey: string;
  origPictureElem: {
    url?: string;
    width?: number;
    height?: number;
    fileSize?: number;
    type?: string;
  };
}

// 文件消息 content（ContentType.File 105）
// 协议 FileContent：{ filePath, fileName, fileSize, baseInfo }
// 同样额外带 fileId / objectKey（服务端透传，展示时现换 URL）
export interface FileMessageContent {
  fileId: string;
  objectKey: string;
  filePath?: string;
  fileName?: string;
  fileSize?: number;
  mime?: string;
  baseInfo?: {
    description?: string;
  };
}

// 解析图片消息 content（兼容新老结构，老结构里 fileId/objectKey 在顶层）
export function parseImageContent(raw?: string): ImageMessageContent | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    // 新结构
    if (typeof parsed.fileId === 'string') {
      return parsed as unknown as ImageMessageContent;
    }
    // 老结构（顶层 mime/size/width/height，无 origPictureElem）
    return {
      fileId: (parsed.fileId as string) ?? '',
      objectKey: (parsed.objectKey as string) ?? '',
      origPictureElem: {
        fileSize: parsed.size as number | undefined,
        type: parsed.mime as string | undefined,
        width: parsed.width as number | undefined,
        height: parsed.height as number | undefined,
      },
    };
  } catch {
    return undefined;
  }
}

// 解析文件消息 content（FileContent 协议）
export function parseFileContent(raw?: string): FileMessageContent | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as FileMessageContent;
  } catch {
    return undefined;
  }
}
