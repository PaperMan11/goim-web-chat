<script setup lang="ts">
// 创建群聊：填写群名称、选择好友成员，提交 biz 建群后跳转到群会话。

import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';

import Avatar from '@/components/common/Avatar.vue';
import EmptyState from '@/components/common/EmptyState.vue';
import { useContactsStore } from '@/stores/contacts';
import { useGroupsStore } from '@/stores/groups';
import { useProfilesStore } from '@/stores/profiles';
import { errorMessage } from '@/utils/error';

const contacts = useContactsStore();
const groups = useGroupsStore();
const profiles = useProfilesStore();
const router = useRouter();

const groupName = ref('');
const introduction = ref('');
const keyword = ref('');
const selected = ref<string[]>([]);
const error = ref('');

type FriendItem = (typeof contacts.friends)[number];

const filteredFriends = computed(() => {
  const key = keyword.value.trim().toLowerCase();
  if (!key) return contacts.friends;
  return contacts.friends.filter(
    (friend) =>
      displayName(friend).toLowerCase().includes(key) ||
      friend.userId.toLowerCase().includes(key),
  );
});

const canSubmit = computed(
  () => groupName.value.trim().length > 0 && selected.value.length > 0 && !groups.creating,
);

function displayName(friend: FriendItem): string {
  return friend.remark || profiles.nicknameOf(friend.userId, friend.nickname);
}

function avatarUrl(friend: FriendItem): string {
  return profiles.avatarOf(friend.userId) || friend.avatarUrl;
}

function isSelected(userId: string): boolean {
  return selected.value.includes(userId);
}

function toggle(friend: FriendItem): void {
  const id = friend.userId;
  selected.value = isSelected(id)
    ? selected.value.filter((item) => item !== id)
    : [...selected.value, id];
}

async function submit(): Promise<void> {
  if (!canSubmit.value) return;
  error.value = '';
  try {
    const groupID = await groups.createGroup({
      groupName: groupName.value,
      memberUserIDs: selected.value,
      introduction: introduction.value,
    });
    await router.push({
      name: 'chat-conversation',
      params: { conversationID: groups.groupConversationIDFor(groupID) },
    });
  } catch (err) {
    error.value = errorMessage(err);
  }
}

watch(
  () => contacts.friends.map((friend) => friend.userId),
  (ids) => {
    if (ids.length) void profiles.ensureProfiles(ids);
  },
  { immediate: true },
);

onMounted(() => {
  void contacts.refreshFriends();
});
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-white ring-1 ring-slate-200">
    <header class="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-2.5">
      <div class="flex items-center gap-3">
        <RouterLink to="/contacts" class="text-xs text-slate-400 hover:text-slate-700">
          返回
        </RouterLink>
        <h2 class="text-sm font-semibold text-slate-800">创建群聊</h2>
      </div>
      <span class="text-xs text-slate-400">已选 {{ selected.length }} 人</span>
    </header>

    <main class="min-h-0 flex-1 overflow-y-auto p-4">
      <p v-if="error || groups.error" class="mb-3 text-xs text-red-500">
        {{ error || groups.error }}
      </p>

      <section class="mb-5 space-y-3">
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">群名称</span>
          <input
            v-model="groupName"
            maxlength="64"
            placeholder="请输入群名称"
            class="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-blue-400"
          />
        </label>
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">群简介（可选）</span>
          <input
            v-model="introduction"
            maxlength="255"
            placeholder="简单介绍一下这个群"
            class="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-blue-400"
          />
        </label>
      </section>

      <section>
        <div class="mb-2 flex items-center justify-between">
          <h3 class="text-xs font-medium text-slate-500">选择好友（{{ contacts.friends.length }}）</h3>
          <input
            v-model="keyword"
            placeholder="搜索好友"
            class="h-7 w-40 rounded border border-slate-200 px-2 text-xs outline-none focus:border-blue-400"
          />
        </div>
        <EmptyState
          v-if="!contacts.friends.length"
          :title="contacts.friendsLoading ? '读取中…' : '暂无好友'"
          desc="先添加好友后才能拉群"
        />
        <EmptyState
          v-else-if="!filteredFriends.length"
          title="无匹配好友"
          desc="换个关键词试试"
        />
        <ul v-else class="divide-y divide-slate-100 overflow-hidden rounded-lg bg-white ring-1 ring-slate-200">
          <li
            v-for="friend in filteredFriends"
            :key="friend.userId"
            class="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-slate-50"
            @click="toggle(friend)"
          >
            <input
              type="checkbox"
              class="h-4 w-4 shrink-0 accent-blue-600"
              :checked="isSelected(friend.userId)"
              @click.stop
              @change="toggle(friend)"
            />
            <Avatar size="sm" :src="avatarUrl(friend)" :name="displayName(friend)" />
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm text-slate-800">{{ displayName(friend) }}</p>
              <p class="truncate text-xs text-slate-400">{{ friend.userId }}</p>
            </div>
          </li>
        </ul>
      </section>
    </main>

    <footer class="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-2.5">
      <p class="text-xs text-slate-400">群名称与至少 1 位好友为必填</p>
      <button
        type="button"
        class="rounded bg-blue-600 px-4 py-1.5 text-sm text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="!canSubmit"
        @click="submit"
      >
        {{ groups.creating ? '创建中…' : '创建群聊' }}
      </button>
    </footer>
  </div>
</template>
