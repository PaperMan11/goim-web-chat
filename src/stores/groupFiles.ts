// 群文件 store：按当前群维护分页列表、上传进度与操作中的条目状态。
// 与 groups store 分开：群文件是独立业务域（biz 群文件接口 + 对象存储直传），
// 不参与 IM 本地投影。

import { computed, ref } from 'vue';
import { defineStore } from 'pinia';

import type { GroupFileView } from '@/api/group/group';
import {
  downloadGroupFile,
  listGroupFilePage,
  removeGroupFile,
  uploadGroupFile,
} from '@/services/chat/groupFiles';
import { errorMessage } from '@/utils/error';
import { validateAttachment } from '@/utils/file';

const PAGE_SIZE = 20;

export const useGroupFilesStore = defineStore('groupFiles', () => {
  // 当前群：切换群时整体重置，避免上一个群的文件混入
  const groupID = ref('');
  const items = ref<GroupFileView[]>([]);
  const total = ref(0);
  const page = ref(1);
  const keyword = ref('');
  const loading = ref(false);
  const loadingMore = ref(false);
  const error = ref('');

  // 上传态：同一时间只允许一个文件
  const uploading = ref(false);
  const uploadingName = ref('');
  const uploadBytes = ref(0);
  const uploadTotal = ref(0);
  const uploadPercent = computed(() =>
    uploadTotal.value > 0
      ? Math.min(100, Math.round((uploadBytes.value / uploadTotal.value) * 100))
      : 0,
  );

  // 操作中的条目：删除 / 下载按钮防重复点击
  const deletingID = ref('');
  const downloadingID = ref('');

  // 请求序号：只接受最后一次 load 的结果，避免切群时旧响应覆盖
  let loadSeq = 0;

  function reset(): void {
    groupID.value = '';
    items.value = [];
    total.value = 0;
    page.value = 1;
    keyword.value = '';
    loading.value = false;
    loadingMore.value = false;
    error.value = '';
  }

  async function load(gid: string): Promise<void> {
    if (!gid) return;
    // 切群时先清空，避免新群加载期间短暂显示上一个群的文件
    if (gid !== groupID.value) {
      items.value = [];
      total.value = 0;
      page.value = 1;
    }
    groupID.value = gid;
    const seq = ++loadSeq;
    loading.value = true;
    error.value = '';
    try {
      const result = await listGroupFilePage(gid, 1, PAGE_SIZE, keyword.value);
      if (seq !== loadSeq) return;
      items.value = result.items;
      total.value = result.total;
      page.value = result.page;
    } catch (err) {
      if (seq === loadSeq) error.value = errorMessage(err);
    } finally {
      if (seq === loadSeq) loading.value = false;
    }
  }

  async function loadMore(): Promise<void> {
    if (!groupID.value || loading.value || loadingMore.value) return;
    if (items.value.length >= total.value) return;
    const seq = loadSeq;
    loadingMore.value = true;
    error.value = '';
    try {
      const result = await listGroupFilePage(groupID.value, page.value + 1, PAGE_SIZE, keyword.value);
      if (seq !== loadSeq) return;
      // 去重：上传后插入的文件可能已出现在下一页窗口里
      const seen = new Set(items.value.map((item) => item.fileId));
      items.value = [...items.value, ...result.items.filter((item) => !seen.has(item.fileId))];
      total.value = result.total;
      page.value = result.page;
    } catch (err) {
      if (seq === loadSeq) error.value = errorMessage(err);
    } finally {
      if (seq === loadSeq) loadingMore.value = false;
    }
  }

  // 关键字搜索：回到第一页重新加载
  async function search(kw: string): Promise<void> {
    keyword.value = kw;
    await load(groupID.value);
  }

  // 上传：校验（与后端群文件同白名单：chat_file 的 MIME + 200MB）→ 分片直传 → 头部插入
  async function upload(file: File): Promise<void> {
    if (!groupID.value || uploading.value) return;
    const invalid = validateAttachment('chat_file', {
      mime: file.type || 'application/octet-stream',
      size: file.size,
    });
    if (invalid) {
      error.value = invalid;
      return;
    }

    uploading.value = true;
    uploadingName.value = file.name;
    uploadBytes.value = 0;
    uploadTotal.value = file.size;
    error.value = '';
    try {
      const view = await uploadGroupFile(groupID.value, file, {
        onProgress: (bytes, totalBytes) => {
          uploadBytes.value = bytes;
          uploadTotal.value = totalBytes;
        },
      });
      // 列表按创建时间倒序，新文件插到最前，避免整页重拉
      items.value = [view, ...items.value];
      total.value += 1;
    } catch (err) {
      error.value = errorMessage(err);
    } finally {
      uploading.value = false;
      uploadingName.value = '';
    }
  }

  async function remove(fileID: string): Promise<boolean> {
    if (!groupID.value || deletingID.value) return false;
    deletingID.value = fileID;
    error.value = '';
    try {
      await removeGroupFile(groupID.value, fileID);
      items.value = items.value.filter((item) => item.fileId !== fileID);
      total.value = Math.max(0, total.value - 1);
      return true;
    } catch (err) {
      error.value = errorMessage(err);
      return false;
    } finally {
      deletingID.value = '';
    }
  }

  // 下载：返回 Blob + 文件名，由视图创建 <a download> 触发保存
  async function download(file: GroupFileView): Promise<{ blob: Blob; fileName: string } | null> {
    if (!groupID.value || downloadingID.value) return null;
    downloadingID.value = file.fileId;
    error.value = '';
    try {
      return await downloadGroupFile(groupID.value, file.fileId);
    } catch (err) {
      error.value = errorMessage(err);
      return null;
    } finally {
      downloadingID.value = '';
    }
  }

  return {
    groupID,
    items,
    total,
    page,
    keyword,
    loading,
    loadingMore,
    error,
    uploading,
    uploadingName,
    uploadBytes,
    uploadTotal,
    uploadPercent,
    deletingID,
    downloadingID,
    reset,
    load,
    loadMore,
    search,
    upload,
    remove,
    download,
  };
});
