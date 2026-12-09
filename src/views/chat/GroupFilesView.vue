<script setup lang="ts">
// 群文件页：分页浏览 / 文件名搜索 / 上传（分片直传）/ 下载 / 删除。

import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import type { GroupFileView } from '@/api/group/group';
import EmptyState from '@/components/common/EmptyState.vue';
import { useAuthStore } from '@/stores/auth';
import { useGroupFilesStore } from '@/stores/groupFiles';
import { useGroupsStore } from '@/stores/groups';
import { ATTACHMENT_ACCEPT, formatBytes } from '@/utils/file';
import { formatDateTime } from '@/utils/time';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const groups = useGroupsStore();
const files = useGroupFilesStore();

const groupID = computed(() => String(route.params.groupId ?? ''));
const isMember = computed(() => groups.isJoinedGroup(groupID.value));

// 删除权限与后端一致：上传者本人 / 群主 / 管理员（后端会再次校验，这里只控制入口）
const canManage = computed(
  () =>
    groups.detail?.ownerUserID === auth.userId ||
    (groups.members.find((member) => member.userId === auth.userId)?.roleLevel ?? 0) >= 60,
);
function canDelete(file: GroupFileView): boolean {
  return file.uploaderId === auth.userId || canManage.value;
}

const searchText = ref('');
const confirmDeleteID = ref('');
const fileInput = ref<HTMLInputElement>();

function backToInfo(): void {
  void router.push({ name: 'group-info', params: { groupId: groupID.value } });
}

function pickFile(): void {
  if (files.uploading) return;
  fileInput.value?.click();
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // 清空 value，允许连续选择同一个文件
  input.value = '';
  if (!file) return;
  await files.upload(file);
}

function submitSearch(): void {
  void files.search(searchText.value.trim());
}

function clearSearch(): void {
  searchText.value = '';
  void files.search('');
}

async function onDownload(file: GroupFileView): Promise<void> {
  const result = await files.download(file);
  if (!result) return;
  const url = URL.createObjectURL(result.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = result.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function onDelete(file: GroupFileView): Promise<void> {
  const ok = await files.remove(file.fileId);
  if (ok) confirmDeleteID.value = '';
}

function fileExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1, idx + 4).toUpperCase() : 'FILE';
}

// 用 watch 而非 onMounted：路由复用同一组件切换到另一个群时也要重新加载
watch(
  groupID,
  (id) => {
    if (!id) return;
    confirmDeleteID.value = '';
    // 群资料 / 首屏成员用于判定群主与管理员；成员未加载时仅本人上传的文件可删
    void groups.loadGroupDetail(id);
    void groups.loadGroupMembers(id, 1);
    void files.load(id);
  },
  { immediate: true },
);
</script>

<template>
  <div
    class="relative flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-white ring-1 ring-slate-200"
  >
    <header class="flex items-center gap-3 border-b border-slate-200 px-4 py-2.5">
      <button type="button" class="text-xs text-slate-400 hover:text-slate-700" @click="backToInfo">
        返回
      </button>
      <h2 class="text-sm font-semibold text-slate-800">群文件</h2>
      <button
        v-if="isMember"
        type="button"
        class="ml-auto rounded border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="files.uploading"
        @click="pickFile"
      >
        {{ files.uploading ? '上传中…' : '上传文件' }}
      </button>
      <input
        ref="fileInput"
        type="file"
        class="hidden"
        :accept="ATTACHMENT_ACCEPT"
        @change="onFileChange"
      />
    </header>

    <main class="min-h-0 flex-1 overflow-y-auto p-4">
      <p v-if="files.error" class="mb-3 text-xs text-red-500">{{ files.error }}</p>

      <!-- 上传进度 -->
      <section
        v-if="files.uploading"
        class="mb-4 rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-slate-600"
      >
        <div class="mb-1 flex items-center justify-between gap-3">
          <span class="min-w-0 truncate">{{ files.uploadingName }}</span>
          <span class="shrink-0 tabular-nums">{{ files.uploadPercent }}%</span>
        </div>
        <div class="h-1.5 overflow-hidden rounded bg-slate-200">
          <div
            class="h-full rounded bg-blue-600 transition-[width]"
            :style="{ width: `${files.uploadPercent}%` }"
          />
        </div>
        <p class="mt-1 text-[11px] text-slate-400">
          {{ formatBytes(files.uploadBytes) }} / {{ formatBytes(files.uploadTotal) }}
        </p>
      </section>

      <!-- 搜索 -->
      <div class="mb-4 flex items-center gap-2">
        <input
          v-model="searchText"
          type="text"
          placeholder="搜索文件名，回车确认"
          class="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-blue-400"
          @keyup.enter="submitSearch"
        />
        <button
          type="button"
          class="h-9 shrink-0 rounded-lg bg-blue-600 px-3 text-xs text-white hover:bg-blue-500"
          @click="submitSearch"
        >
          搜索
        </button>
        <button
          v-if="files.keyword"
          type="button"
          class="h-9 shrink-0 rounded-lg border border-slate-200 px-3 text-xs text-slate-600 hover:bg-slate-50"
          @click="clearSearch"
        >
          清除
        </button>
      </div>

      <!-- 文件列表 -->
      <ul v-if="files.items.length" class="space-y-2">
        <li
          v-for="file in files.items"
          :key="file.fileId"
          class="flex items-center gap-3 rounded-lg bg-slate-50 px-3 py-2.5"
        >
          <div
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white text-[10px] font-bold text-slate-500 ring-1 ring-slate-200"
          >
            {{ fileExt(file.fileName) }}
          </div>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm text-slate-700" :title="file.fileName">
              {{ file.fileName }}
            </p>
            <p class="mt-0.5 truncate text-[11px] text-slate-400">
              {{ formatBytes(file.size) }}
              · {{ file.uploader?.nickname || file.uploaderId }}
              · {{ formatDateTime(file.createdAt) }}
            </p>
          </div>

          <!-- 删除二次确认 -->
          <template v-if="confirmDeleteID === file.fileId">
            <button
              type="button"
              class="shrink-0 rounded px-2 py-0.5 text-xs text-red-600 hover:bg-red-50 disabled:opacity-50"
              :disabled="files.deletingID === file.fileId"
              @click="onDelete(file)"
            >
              {{ files.deletingID === file.fileId ? '删除中…' : '确认删除' }}
            </button>
            <button
              type="button"
              class="shrink-0 rounded px-2 py-0.5 text-xs text-slate-500 hover:bg-slate-200"
              @click="confirmDeleteID = ''"
            >
              取消
            </button>
          </template>
          <template v-else>
            <button
              type="button"
              class="shrink-0 rounded px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-200 disabled:opacity-50"
              :disabled="files.downloadingID === file.fileId"
              @click="onDownload(file)"
            >
              {{ files.downloadingID === file.fileId ? '下载中…' : '下载' }}
            </button>
            <button
              v-if="canDelete(file)"
              type="button"
              class="shrink-0 rounded px-2 py-0.5 text-xs text-slate-400 hover:bg-red-50 hover:text-red-500"
              @click="confirmDeleteID = file.fileId"
            >
              删除
            </button>
          </template>
        </li>
      </ul>

      <EmptyState
        v-else
        :title="files.loading ? '读取中…' : '暂无群文件'"
        desc="群成员上传的文件会显示在这里"
      />

      <div v-if="files.items.length < files.total" class="mt-3 flex justify-center">
        <button
          type="button"
          class="rounded border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          :disabled="files.loadingMore"
          @click="files.loadMore"
        >
          {{ files.loadingMore ? '加载中…' : `加载更多（${files.items.length}/${files.total}）` }}
        </button>
      </div>
    </main>
  </div>
</template>
