<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';

import Avatar from '@/components/common/Avatar.vue';
import EmptyState from '@/components/common/EmptyState.vue';
import { useChatStore } from '@/stores/chat';
import { useContactsStore } from '@/stores/contacts';
import { useGroupsStore } from '@/stores/groups';
import { useProfilesStore } from '@/stores/profiles';
import { errorMessage } from '@/utils/error';

const chat = useChatStore();
const contacts = useContactsStore();
const groupsStore = useGroupsStore();
const profiles = useProfilesStore();
const router = useRouter();
const error = ref('');
const notice = ref('');

type FriendItem = (typeof contacts.friends)[number];

const groups = () => chat.conversations.filter((conv) => Boolean(conv.groupID));

function displayName(friend: FriendItem): string {
  return friend.remark || profiles.nicknameOf(friend.userId, friend.nickname);
}

function avatarUrl(friend: FriendItem): string {
  return profiles.avatarOf(friend.userId) || friend.avatarUrl;
}

function openChat(userId: string): void {
  if (!userId) return;
  void router.push({
    name: 'chat-conversation',
    params: { conversationID: contacts.conversationIDFor(userId) },
  });
}

function openConversation(conversationID?: string): void {
  if (!conversationID) return;
  void router.push({ name: 'chat-conversation', params: { conversationID } });
}

function openProfile(userId: string): void {
  void router.push({ name: 'user-profile', params: { userId } });
}

async function removeFriend(friend: FriendItem): Promise<void> {
  if (contacts.mutatingID || !window.confirm(`确认删除好友 ${displayName(friend)}？`)) return;
  error.value = '';
  notice.value = '';
  try {
    await contacts.deleteFriend(friend.userId);
    notice.value = '删除成功';
  } catch (err) {
    error.value = errorMessage(err);
  }
}

async function addBlack(friend: FriendItem): Promise<void> {
  if (contacts.mutatingID || !window.confirm(`确认拉黑 ${displayName(friend)}？`)) return;
  error.value = '';
  notice.value = '';
  try {
    await contacts.addBlack(friend.userId);
    notice.value = '已加入黑名单';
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
  // 群名称/头像以群投影为准，进入联系人页时校准一次
  void groupsStore.refreshJoinedGroups();
});
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-white ring-1 ring-slate-200">
    <header class="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-2.5">
      <h2 class="shrink-0 text-sm font-semibold text-slate-800">联系人</h2>
      <nav class="flex items-center gap-3 text-xs">
        <RouterLink to="/contacts/search" class="text-blue-600 hover:text-blue-500">
          添加好友
        </RouterLink>
        <RouterLink to="/contacts/applies" class="text-slate-500 hover:text-slate-800">
          好友申请
          <span
            v-if="contacts.pendingApplyCount"
            class="ml-0.5 rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] leading-none text-white"
          >
            {{ contacts.pendingApplyCount > 99 ? '99+' : contacts.pendingApplyCount }}
          </span>
        </RouterLink>
        <RouterLink to="/contacts/blacklist" class="text-slate-500 hover:text-slate-800">
          黑名单
        </RouterLink>
      </nav>
    </header>

    <main class="min-h-0 flex-1 overflow-y-auto p-4">
      <p v-if="notice" class="mb-3 text-xs text-green-600">{{ notice }}</p>
      <p v-if="error || contacts.relationError" class="mb-3 text-xs text-red-500">
        {{ error || contacts.relationError }}
      </p>

      <section class="mb-5">
        <div class="mb-2 flex items-center justify-between">
          <h2 class="text-xs font-medium text-slate-500">好友（{{ contacts.friends.length }}）</h2>
          <button
            type="button"
            class="text-xs text-slate-400 hover:text-slate-600 disabled:opacity-50"
            :disabled="contacts.friendsLoading"
            @click="contacts.refreshFriends"
          >
            {{ contacts.friendsLoading ? '读取中…' : '刷新本地' }}
          </button>
        </div>
        <EmptyState
          v-if="!contacts.friends.length"
          :title="contacts.friendsLoading ? '读取中…' : '暂无好友'"
          desc="可通过“添加好友”搜索用户"
        />
        <ul v-else class="divide-y divide-slate-100 overflow-hidden rounded-lg bg-white ring-1 ring-slate-200">
          <li
            v-for="friend in contacts.friends"
            :key="friend.userId"
            class="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-slate-50"
            @click="openChat(friend.userId)"
          >
            <Avatar
              size="sm"
              :src="avatarUrl(friend)"
              :name="displayName(friend)"
              class="cursor-pointer"
              @click.stop="openProfile(friend.userId)"
            />
            <div class="min-w-0 flex-1">
              <button
                type="button"
                class="block max-w-full truncate text-sm text-slate-800 hover:text-blue-600"
                @click.stop="openProfile(friend.userId)"
              >
                {{ displayName(friend) }}
              </button>
              <p class="truncate text-xs text-slate-400">{{ friend.userId }}</p>
            </div>
            <div class="flex shrink-0 items-center gap-2 text-xs">
              <button
                type="button"
                class="text-blue-600 hover:text-blue-500"
                @click.stop="openChat(friend.userId)"
              >
                聊天
              </button>
              <button
                type="button"
                class="text-slate-400 hover:text-slate-700 disabled:opacity-50"
                :disabled="Boolean(contacts.mutatingID)"
                @click.stop="addBlack(friend)"
              >
                拉黑
              </button>
              <button
                type="button"
                class="text-red-500 hover:text-red-400 disabled:opacity-50"
                :disabled="Boolean(contacts.mutatingID)"
                @click.stop="removeFriend(friend)"
              >
                {{ contacts.mutatingID === friend.userId ? '处理中…' : '删除' }}
              </button>
            </div>
          </li>
        </ul>
      </section>

      <section>
        <div class="mb-2 flex items-center justify-between">
          <h2 class="text-xs font-medium text-slate-500">群聊</h2>
          <RouterLink
            to="/contacts/create-group"
            class="text-xs text-blue-600 hover:text-blue-500"
          >
            创建群聊
          </RouterLink>
        </div>
        <EmptyState v-if="!groups().length" title="暂无群聊" desc="加入群聊后会出现在这里" />
        <ul v-else class="divide-y divide-slate-100 overflow-hidden rounded-lg bg-white ring-1 ring-slate-200">
          <li
            v-for="conv in groups()"
            :key="conv.conversationID"
            class="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-slate-50"
            @click="openConversation(conv.conversationID)"
          >
            <Avatar
              :src="groupsStore.groupFaceOf(conv.groupID) || conv.msgInfo?.groupFaceURL"
              :name="
                groupsStore.groupNameOf(conv.groupID) ||
                conv.msgInfo?.groupName ||
                conv.groupID
              "
            />
            <div class="min-w-0">
              <p class="truncate text-sm text-slate-800">
                {{
                  groupsStore.groupNameOf(conv.groupID) ||
                  conv.msgInfo?.groupName ||
                  conv.groupID
                }}
              </p>
              <p class="truncate text-xs text-slate-400">{{ conv.groupID }}</p>
            </div>
          </li>
        </ul>
      </section>
    </main>
  </div>
</template>
