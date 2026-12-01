// 文件工具：mime 白名单、大小格式化、文件名从路径提取、断点任务持久化。
// MIME 白名单与大小上限是纯常量，定义在这里，api/file/file.ts 从这里复用，
// 保证组件只需依赖 utils 即可拿到 accept 列表与校验规则。

// 文件用途：avatar 头像 / chat_image 聊天图片 / chat_file 聊天文件 / attachment 私有附件
export type FilePurpose = 'avatar' | 'chat_image' | 'chat_file' | 'attachment';

// avatar 允许的 MIME（后端 PurposeAvatar）
export const AVATAR_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;

// chat_image 允许的 MIME（后端 PurposeChatImage 严格白名单）
export const CHAT_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

// chat_file 允许的 MIME（后端 PurposeChatFile，全量附件白名单）
export const CHAT_FILE_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'audio/mpeg',
  'audio/wav',
  'audio/amr',
  'audio/mp4',
  'audio/aac',
  'application/pdf',
  'application/zip',
  'text/plain',
  'video/mp4',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
] as const;

// attachment 允许的 MIME（purpose 保留给非 IM 场景）
export const ATTACHMENT_MIMES = [...CHAT_FILE_MIMES] as const;

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
export const MAX_CHAT_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_FILE_BYTES = 200 * 1024 * 1024;
export const MULTIPART_THRESHOLD_BYTES = 8 * 1024 * 1024;
export const PART_SIZE_BYTES = 8 * 1024 * 1024;
export const MAX_PART_COUNT = 100;

// 头像选择的 accept 属性（与后端 avatar 白名单同源）
export const AVATAR_ACCEPT = AVATAR_MIMES.join(',');

// 附件选择框的 accept 属性
export const ATTACHMENT_ACCEPT = ATTACHMENT_MIMES.join(',');

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function fileNameOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export function isImageMime(mime: string): boolean {
  return mime.startsWith('image/');
}

// 校验附件；purpose 决定允许的 MIME 与大小上限。
export function validateAttachment(
  purpose: FilePurpose,
  file: { mime: string; size: number; name?: string },
): string | null {
  const mime = file.mime || 'application/octet-stream';

  // MIME 白名单按 purpose 取
  let allowed: readonly string[];
  let maxBytes: number;
  switch (purpose) {
    case 'avatar':
      allowed = AVATAR_MIMES;
      maxBytes = MAX_AVATAR_BYTES;
      break;
    case 'chat_image':
      allowed = CHAT_IMAGE_MIMES;
      maxBytes = MAX_CHAT_IMAGE_BYTES;
      break;
    case 'chat_file':
      allowed = CHAT_FILE_MIMES;
      maxBytes = MAX_FILE_BYTES;
      break;
    default:
      allowed = CHAT_FILE_MIMES;
      maxBytes = MAX_FILE_BYTES;
  }

  if (!allowed.includes(mime as (typeof allowed)[number])) {
    return `不支持的文件类型：${mime}`;
  }
  if (file.size <= 0) return '文件为空';
  if (file.size > maxBytes) {
    return `文件超过 ${formatBytes(maxBytes)} 上限`;
  }
  return null;
}

// 是否走分片（chat_image 永远 false，后端不支持聊天图片分片）
export function shouldMultipart(purpose: FilePurpose, size: number): boolean {
  if (purpose === 'chat_image' || purpose === 'avatar') return false;
  return size > MULTIPART_THRESHOLD_BYTES;
}

export interface MultipartConfig {
  partSize: number;
  partCount: number;
}

export function multipartConfig(size: number): MultipartConfig {
  const partSize = PART_SIZE_BYTES;
  const partCount = Math.min(Math.ceil(size / partSize), 100);
  return { partSize, partCount };
}

// ———— 断点持久化（multipart 用）——
// key 格式：goim_upload_<uploadId>，存 fileId / objectKey / uploadId / partCount / completedParts[] / expiresAt

const UPLOAD_PREFIX = 'goim_upload_';

export interface UploadTask {
  fileId: string;
  objectKey: string;
  uploadId: string;
  purpose: FilePurpose;
  conversationId?: string;
  mime: string;
  fileName?: string;
  size: number;
  partSize: number;
  partCount: number;
  completedParts: number[]; // 已完成的 partNumber（1-based）
  expiresAt: number;
  updatedAt: number;
}

export function saveUploadTask(task: UploadTask): void {
  try {
    localStorage.setItem(UPLOAD_PREFIX + task.uploadId, JSON.stringify(task));
  } catch {
    // quota 或隐私模式，忽略
  }
}

export function loadUploadTask(uploadId: string): UploadTask | null {
  try {
    const raw = localStorage.getItem(UPLOAD_PREFIX + uploadId);
    if (!raw) return null;
    return JSON.parse(raw) as UploadTask;
  } catch {
    return null;
  }
}

export function removeUploadTask(uploadId: string): void {
  try {
    localStorage.removeItem(UPLOAD_PREFIX + uploadId);
  } catch {
    // ignore
  }
}

export function listUploadTasks(): UploadTask[] {
  const out: UploadTask[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(UPLOAD_PREFIX)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        out.push(JSON.parse(raw));
      } catch {
        // skip
      }
    }
  } catch {
    // ignore
  }
  return out;
}
