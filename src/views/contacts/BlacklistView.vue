<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import Avatar from '@/components/common/Avatar.vue';
import EmptyState from '@/components/common/EmptyState.vue';
import { useContactsStore } from '@/stores/contacts';
import { errorMessage } from '@/utils/error';

const contacts = useContactsStore();
const router = useRouter();
const error = ref('');
const notice = ref('');

type BlackItem = (typeof contacts.blacks)[number];

async function remove(item: BlackItem): Promise<void> {
  if (contacts.mutatingID) return;
  if (!window.confirm(`确认将 ${item.nickname || item.userId} 移出黑名单？`)) return;
  error.value = '';
  notice.value = '';
  try {
    await contacts.removeBlack(item.userId);
    notice.value = '已移出黑名单';
  } catch (err) {
    error.value = errorMessage(err);
  }
}

function openProfile(userId: string): void {
  void router.push({ name: 'user-profile', params: { userId } });
}

onMounted(() => {
  void contacts.refreshBlacks();
});
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-white ring-1 ring-slate-200">
    <header class="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
      <div class="flex items-center gap-3">
        <RouterLink to="/contacts" class="text-xs text-slate-400 hover:text-slate-600">
          返回联系人
        </RouterLink>
        <h2 class="text-sm font-semibold text-slate-800">黑名单</h2>
      </div>
      <button
        type="button"
        class="text-xs text-slate-500 hover:text-slate-800 disabled:opacity-50"
        :disabled="contacts.blacksLoading"
        @click="contacts.refreshBlacks"
      >
        刷新本地
      </button>
    </header>

    <main class="min-h-0 flex-1 overflow-y-auto p-4">
      <p class="mb-3 text-xs text-slate-400">黑名单来自 SDK 本地同步，解除后由同步事件自动更新列表。</p>
      <p v-if="notice" class="mb-3 text-xs text-green-600">{{ notice }}</p>
      <p v-if="error || contacts.relationError" class="mb-3 text-xs text-red-500">
        {{ error || contacts.relationError }}
      </p>
      <EmptyState v-if="contacts.blacksLoading && !contacts.blacks.length" title="读取中…" />
      <EmptyState v-else-if="!contacts.blacks.length" title="黑名单为空" />
      <ul v-else class="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
        <li
          v-for="item in contacts.blacks"
          :key="item.userId"
          class="flex items-center gap-3 px-3 py-2.5"
        >
          <Avatar
            size="sm"
            :src="item.avatarUrl"
            :name="item.nickname || item.userId"
            class="cursor-pointer"
            @click="openProfile(item.userId)"
          />
          <div class="min-w-0 flex-1">
            <button
              type="button"
              class="block max-w-full truncate text-sm text-slate-800 hover:text-blue-600"
              @click="openProfile(item.userId)"
            >
              {{ item.nickname || item.userId }}
            </button>
            <p class="truncate text-xs text-slate-400">{{ item.userId }}</p>
          </div>
          <button
            type="button"
            class="shrink-0 rounded border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            :disabled="Boolean(contacts.mutatingID)"
            @click="remove(item)"
          >
            {{ contacts.mutatingID === item.userId ? '处理中…' : '移出黑名单' }}
          </button>
        </li>
      </ul>
    </main>
  </div>
</template>
