<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import Avatar from '@/components/common/Avatar.vue';
import EmptyState from '@/components/common/EmptyState.vue';
import { useAuthStore } from '@/stores/auth';
import { useContactsStore } from '@/stores/contacts';
import { errorMessage } from '@/utils/error';

const auth = useAuthStore();
const contacts = useContactsStore();
const router = useRouter();
const keyword = ref('');
const message = ref('');
const searched = ref(false);
const appliedIDs = ref<string[]>([]);
const error = ref('');

type SearchItem = (typeof contacts.searchResults)[number];

function isDisabled(userId: string): boolean {
  return (
    userId === auth.userId ||
    appliedIDs.value.includes(userId) ||
    contacts.friends.some((friend) => friend.userId === userId) ||
    contacts.blacks.some((black) => black.userId === userId) ||
    Boolean(contacts.mutatingID)
  );
}

function actionLabel(userId: string): string {
  if (userId === auth.userId) return '本人';
  if (contacts.friends.some((friend) => friend.userId === userId)) return '已是好友';
  if (contacts.blacks.some((black) => black.userId === userId)) return '已拉黑';
  if (appliedIDs.value.includes(userId)) return '已申请';
  return contacts.mutatingID === userId ? '申请中…' : '添加好友';
}

async function search(): Promise<void> {
  searched.value = true;
  error.value = '';
  await contacts.searchUsers(keyword.value);
}

async function apply(user: SearchItem): Promise<void> {
  if (isDisabled(user.userId)) return;
  error.value = '';
  try {
    await contacts.sendFriendApply(user.userId, message.value);
    appliedIDs.value = [...appliedIDs.value, user.userId];
  } catch (err) {
    error.value = errorMessage(err);
  }
}

function openProfile(userId: string): void {
  void router.push({ name: 'user-profile', params: { userId } });
}

onMounted(() => {
  void contacts.refreshRelations();
});
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-white ring-1 ring-slate-200">
    <header class="flex items-center gap-3 border-b border-slate-200 px-4 py-2.5">
      <RouterLink to="/contacts" class="text-xs text-slate-400 hover:text-slate-600">
        返回联系人
      </RouterLink>
      <h2 class="text-sm font-semibold text-slate-800">搜索用户</h2>
    </header>

    <main class="min-h-0 flex-1 overflow-y-auto p-4">
      <form class="flex gap-2" @submit.prevent="search">
        <input
          v-model="keyword"
          type="search"
          required
          placeholder="输入用户 ID 或昵称"
          class="min-w-0 flex-1 rounded border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-400"
        />
        <button
          type="submit"
          class="rounded bg-blue-600 px-4 py-2 text-xs text-white hover:bg-blue-500 disabled:opacity-50"
          :disabled="contacts.searchLoading"
        >
          {{ contacts.searchLoading ? '搜索中…' : '搜索' }}
        </button>
      </form>
      <input
        v-model="message"
        maxlength="255"
        placeholder="好友验证信息（可选）"
        class="mt-2 w-full rounded border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-400"
      />

      <p v-if="searched && !contacts.searchLoading" class="mt-4 text-xs text-slate-400">
        共找到 {{ contacts.searchTotal }} 个用户
      </p>
      <p v-if="error || contacts.searchError" class="mt-3 text-xs text-red-500">
        {{ error || contacts.searchError }}
      </p>
      <EmptyState
        v-if="searched && !contacts.searchLoading && !contacts.searchError && !contacts.searchResults.length"
        title="未找到用户"
        desc="请尝试其他用户 ID 或昵称"
      />
      <ul v-if="contacts.searchResults.length" class="mt-3 divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
        <li
          v-for="user in contacts.searchResults"
          :key="user.userId"
          class="flex items-center gap-3 px-3 py-2.5"
        >
          <Avatar
            size="sm"
            :src="user.avatarUrl"
            :name="user.nickname || user.userId"
            class="cursor-pointer"
            @click="openProfile(user.userId)"
          />
          <div class="min-w-0 flex-1">
            <button
              type="button"
              class="block max-w-full truncate text-sm text-slate-800 hover:text-blue-600"
              @click="openProfile(user.userId)"
            >
              {{ user.nickname || user.userId }}
            </button>
            <p class="truncate text-xs text-slate-400">{{ user.userId }}</p>
          </div>
          <button
            type="button"
            class="shrink-0 rounded border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            :disabled="isDisabled(user.userId)"
            @click="apply(user)"
          >
            {{ actionLabel(user.userId) }}
          </button>
        </li>
      </ul>
    </main>
  </div>
</template>
