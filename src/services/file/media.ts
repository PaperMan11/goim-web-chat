// 媒体资源编排：聊天图片/文件的访问地址由 biz 现签（15 分钟有效），
// 展示层不直接调 api，统一经这里拿最新 URL。

import { getFileURL } from '@/api/file/file';

// 换取文件访问地址（图片/文件气泡、下载前刷新签名都走这里）
export async function resolveFileURL(fileId: string): Promise<string> {
  const resp = await getFileURL(fileId);
  return resp.url;
}
