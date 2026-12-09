// 群文件编排：列表 / 详情 / 删除走 biz 群文件接口；
// 上传走对象存储直传（签名由 biz 下发，PUT 不过业务 envelope）。
//
// 上传分流与后端一致：≤8MB 单文件 PUT（/files/presign + /files/complete），
// >8MB 走分片（/files/multipart/presign + /files/multipart/complete）。

import axios from 'axios';

import {
  abortGroupFileMultipart,
  completeGroupFile,
  completeGroupFileMultipart,
  deleteGroupFile as bizDeleteGroupFile,
  getGroupFile as bizGetGroupFile,
  listGroupFiles as bizListGroupFiles,
  presignGroupFile,
  presignGroupFileMultipart,
  type GroupFileMultipartCompletedPart,
  type GroupFileMultipartPresignResp,
  type GroupFileView,
} from '@/api/group/group';
import { MULTIPART_THRESHOLD_BYTES } from '@/utils/file';

export interface GroupFilePage {
  page: number;
  pageSize: number;
  total: number;
  items: GroupFileView[];
}

export async function listGroupFilePage(
  groupID: string,
  page = 1,
  pageSize = 20,
  keyword = '',
): Promise<GroupFilePage> {
  const resp = await bizListGroupFiles(groupID, page, pageSize, keyword.trim() || undefined);
  return {
    page: resp.page,
    pageSize: resp.pageSize,
    total: resp.total,
    // 后端 items 为指针切片，空列表可能是 null
    items: resp.items ?? [],
  };
}

export async function removeGroupFile(groupID: string, fileID: string): Promise<void> {
  await bizDeleteGroupFile(groupID, fileID);
}

// 下载：先换 15 分钟预签名地址，再取 Blob 交给视图触发保存
export async function downloadGroupFile(
  groupID: string,
  fileID: string,
): Promise<{ blob: Blob; fileName: string }> {
  const detail = await bizGetGroupFile(groupID, fileID);
  if (!detail.downloadUrl) throw new Error('下载地址暂不可用，请稍后重试');
  const resp = await fetch(detail.downloadUrl);
  if (!resp.ok) throw new Error('文件下载失败');
  return { blob: await resp.blob(), fileName: detail.fileName };
}

export interface GroupFileUploadOptions {
  onProgress?: (bytes: number, total: number) => void;
  signal?: AbortSignal;
}

const CONCURRENCY = 3;

// 单个分片 PUT：返回 { partNumber, etag }（etag 去掉引号，后端只接受原值）
async function putPart(
  chunk: Blob,
  part: { partNumber: number; url: string },
  signal: AbortSignal | undefined,
  onLoaded: (loaded: number) => void,
): Promise<GroupFileMultipartCompletedPart> {
  const resp = await axios.put(part.url, chunk, {
    signal,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onUploadProgress: (e: any) => {
      if (typeof e?.loaded === 'number') onLoaded(e.loaded);
    },
  });
  const etag = String(resp.headers.etag ?? '').replace(/^"|"$/g, '');
  return { partNumber: part.partNumber, etag };
}

// 上传群文件：≤8MB 单文件 PUT，>8MB 分片并发（失败时 abort 清理未完成分片）
export async function uploadGroupFile(
  groupID: string,
  file: File,
  options: GroupFileUploadOptions = {},
): Promise<GroupFileView> {
  const mime = file.type || 'application/octet-stream';
  if (file.size <= MULTIPART_THRESHOLD_BYTES) {
    return uploadSingleGroupFile(groupID, file, mime, options);
  }
  return uploadMultipartGroupFile(groupID, file, mime, options);
}

// 单文件直传：presign → PUT → complete
async function uploadSingleGroupFile(
  groupID: string,
  file: File,
  mime: string,
  options: GroupFileUploadOptions,
): Promise<GroupFileView> {
  const presign = await presignGroupFile(groupID, {
    fileName: file.name,
    mime,
    size: file.size,
  });

  await axios.put(presign.uploadUrl, file, {
    headers: presign.headers,
    signal: options.signal,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onUploadProgress: (e: any) => {
      if (typeof e?.loaded === 'number') {
        options.onProgress?.(Math.min(e.loaded, file.size), file.size);
      }
    },
  });

  return completeGroupFile(groupID, { fileId: presign.fileId, fileName: file.name });
}

// 分片上传：multipart presign → 并发 PUT → multipart complete
async function uploadMultipartGroupFile(
  groupID: string,
  file: File,
  mime: string,
  options: GroupFileUploadOptions,
): Promise<GroupFileView> {
  const presign: GroupFileMultipartPresignResp = await presignGroupFileMultipart(groupID, {
    fileName: file.name,
    mime,
    size: file.size,
  });

  const total = file.size;
  const partSize = presign.partSize;
  const completed: GroupFileMultipartCompletedPart[] = [];
  const progressByPart = new Map<number, number>();
  let bytesUploaded = 0;

  // 单个分片完成/进度变化时汇总，避免并发分片互相覆盖进度
  const emitProgress = (partNumber: number, loaded: number): void => {
    const prev = progressByPart.get(partNumber) ?? 0;
    bytesUploaded += Math.max(0, loaded - prev);
    progressByPart.set(partNumber, loaded);
    options.onProgress?.(Math.min(bytesUploaded, total), total);
  };

  let nextIndex = 0;
  const dispatch = async (): Promise<void> => {
    while (nextIndex < presign.parts.length) {
      const part = presign.parts[nextIndex++];
      if (options.signal?.aborted) throw new DOMException('上传已取消', 'AbortError');
      const start = (part.partNumber - 1) * partSize;
      const chunk = file.slice(start, Math.min(start + partSize, total));
      const result = await putPart(chunk, part, options.signal, (loaded) =>
        emitProgress(part.partNumber, loaded),
      );
      completed.push(result);
    }
  };

  try {
    await Promise.all(Array.from({ length: CONCURRENCY }, () => dispatch()));
    const parts = [...completed].sort((a, b) => a.partNumber - b.partNumber);
    return await completeGroupFileMultipart(groupID, {
      fileId: presign.fileId,
      fileName: file.name,
      parts,
    });
  } catch (err) {
    // 合并前失败：清理远端未完成分片，避免对象存储残留
    void abortGroupFileMultipart(groupID, presign.fileId).catch(() => undefined);
    throw err;
  }
}
