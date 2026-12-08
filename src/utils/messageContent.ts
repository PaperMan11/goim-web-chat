// 消息内容解析（纯函数）：图片 / 文件消息的 content 是 JSON 字符串，
// 展示层统一经这里解析，避免直接渲染原始 JSON。
// 协议结构（PictureContent / FileContent）以 @goim/web-sdk 为准，此处只补充
// 前端扩展字段 fileId / objectKey / mime（服务端透传，展示时优先用 fileId 现换 URL）。

import { AtAllTag, parseAtTextContent, type FileContent, type PictureContent } from '@goim/web-sdk';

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

// ———— AtText（106）文本切片：@提及高亮渲染用 ————

export interface AtTextSegment {
  text: string;
  highlight: boolean;
}

// 把 AtText 的 content 切成普通/高亮段：按 atUsers 对应的 @昵称 在文本中定位。
// nicknameOf 查不到（接收方本地无该成员资料）时该段不高亮，降级纯文本——
// 文本本身已含 @昵称，信息不缺失。@所有人（AtAllTag）固定按「所有人」匹配。
export function atTextSegments(
  raw?: string,
  nicknameOf?: (userID: string) => string,
): AtTextSegment[] {
  const parsed = parseAtTextContent(raw);
  const text = parsed?.text ?? '';
  const atUsers = parsed?.atUsers ?? [];
  if (!text || !atUsers.length || !nicknameOf) {
    return text ? [{ text, highlight: false }] : [];
  }

  const ranges: Array<{ start: number; end: number }> = [];
  for (const user of atUsers) {
    if (!user.atUserID) continue;
    const nickname = user.atUserID === AtAllTag ? '所有人' : nicknameOf(user.atUserID);
    if (!nickname) continue;
    const token = `@${nickname}`;
    const idx = text.indexOf(token);
    if (idx < 0) continue;
    ranges.push({ start: idx, end: idx + token.length });
  }
  if (!ranges.length) return [{ text, highlight: false }];

  // 起点排序后合并重叠区间，切出交替的普通/高亮段
  ranges.sort((a, b) => a.start - b.start);
  const segments: AtTextSegment[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start < cursor) continue;
    if (range.start > cursor) {
      segments.push({ text: text.slice(cursor, range.start), highlight: false });
    }
    segments.push({ text: text.slice(range.start, range.end), highlight: true });
    cursor = range.end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), highlight: false });
  }
  return segments;
}
