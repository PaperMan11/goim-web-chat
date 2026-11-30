<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import Avatar from '@/components/common/Avatar.vue';
import EmptyState from '@/components/common/EmptyState.vue';
import { useContactsStore } from '@/stores/contacts';
import { errorMessage } from '@/utils/error';
import { formatDateTime } from '@/utils/time';

const contacts = useContactsStore();
const router = useRouter();
const tab = ref<'received' | 'sent'>('received');
const message = ref('');
const error = ref('');
const notice = ref('');

type ApplyItem = (typeof contacts.receivedApplies)[number];

const items = computed(() =>
  tab.value === 'received' ? contacts.receivedApplies : contacts.sentApplies,
);

function peerId(item: ApplyItem): string {
  return tab.value === 'received' ? item.fromUserId : item.toUserId;
}

function peerName(item: ApplyItem): string {
  return tab.value === 'received'
    ? item.fromNickname || item.fromUserId
    : item.toNickname || item.toUserId;
}

function peerAvatar(item: ApplyItem): string {
  return tab.value === 'received' ? item.fromAvatarUrl : item.toAvatarUrl;
}

function resultLabel(result: number): string {
  if (result === 1) return '已同意';
  if (result === -1) return '已拒绝';
  return '待处理';
}

async function respond(item: ApplyItem, agree: boolean): Promise<void> {
  if (contacts.mutatingID) return;
  error.value = '';
  notice.value = '';
  try {
    await contacts.respondApply(item.fromUserId, agree, message.value);
    notice.value = agree ? '已同意好友申请' : '已拒绝好友申请';
    message.value = '';
  } catch (err) {
    error.value = errorMessage(err);
  }
}

function openProfile(userId: string): void {
  void router.push({ name: 'user-profile', params: { userId } });
}

onMounted(() => {
  void contacts.refreshApplications();
});
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-white ring-1 ring-slate-200">
    <header class="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
      <div class="flex items-center gap-3">
        <RouterLink to="/contacts" class="text-xs text-slate-400 hover:text-slate-600">
          返回联系人
        </RouterLink>
        <h2 class="text-sm font-semibold text-slate-800">好友申请</h2>
      </div>
      <button
        type="button"
        class="text-xs text-slate-500 hover:text-slate-800 disabled:opacity-50"
        :disabled="contacts.applicationsLoading"
        @click="contacts.refreshApplications"
      >
        刷新
      </button>
    </header>

    <main class="min-h-0 flex-1 overflow-y-auto p-4">
      <div class="mb-3 flex gap-2 border-b border-slate-100">
        <button
          type="button"
          class="border-b-2 px-3 py-2 text-xs"
          :class="tab === 'received' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500'"
          @click="tab = 'received'"
        >
          收到的申请（{{ contacts.receivedApplies.length }}）
        </button>
        <button
          type="button"
          class="border-b-2 px-3 py-2 text-xs"
          :class="tab === 'sent' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500'"
          @click="tab = 'sent'"
        >
          发出的申请（{{ contacts.sentApplies.length }}）
        </button>
      </div>

      <input
        v-if="tab === 'received'"
        v-model="message"
        maxlength="255"
        placeholder="处理备注（可选，同意或拒绝时携带）"
        class="mb-3 w-full rounded border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-400"
      />
      <p v-if="notice" class="mb-3 text-xs text-green-600">{{ notice }}</p>
      <p v-if="error || contacts.applicationError" class="mb-3 text-xs text-red-500">
        {{ error || contacts.applicationError }}
      </p>

      <EmptyState
        v-if="contacts.applicationsLoading && !items.length"
        title="加载中…"
      />
      <EmptyState
        v-else-if="!items.length"
        :title="tab === 'received' ? '暂无收到的申请' : '暂无发出的申请'"
      />
      <ul v-else class="divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
        <li
          v-for="item in items"
          :key="`${item.fromUserId}-${item.toUserId}-${item.createdAt}`"
          class="px-3 py-3"
        >
          <div class="flex items-start gap-3">
            <Avatar
              size="sm"
              :src="peerAvatar(item)"
              :name="peerName(item)"
              class="cursor-pointer"
              @click="openProfile(peerId(item))"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2">
                <button
                  type="button"
                  class="truncate text-sm text-slate-800 hover:text-blue-600"
                  @click="openProfile(peerId(item))"
                >
                  {{ peerName(item) }}
                </button>
                <span
                  class="shrink-0 text-xs"
                  :class="item.handleResult === 0 ? 'text-amber-600' : 'text-slate-400'"
                >
                  {{ resultLabel(item.handleResult) }}
                </span>
              </div>
              <p class="mt-0.5 truncate text-xs text-slate-400">{{ peerId(item) }}</p>
              <p v-if="item.reqMsg" class="mt-2 break-words text-xs text-slate-600">
                验证信息：{{ item.reqMsg }}
              </p>
              <p v-if="item.handleMsg" class="mt-1 break-words text-xs text-slate-500">
                处理备注：{{ item.handleMsg }}
              </p>
              <p class="mt-1 text-xs text-slate-400">
                申请于 {{ formatDateTime(item.createdAt) }}
                <template v-if="item.handledAt"> · 处理于 {{ formatDateTime(item.handledAt) }}</template>
              </p>
            </div>
          </div>
          <div
            v-if="tab === 'received' && item.handleResult === 0"
            class="mt-3 flex justify-end gap-2"
          >
            <button
              type="button"
              class="rounded border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              :disabled="Boolean(contacts.mutatingID)"
              @click="respond(item, false)"
            >
              拒绝
            </button>
            <button
              type="button"
              class="rounded bg-blue-600 px-3 py-1 text-xs text-white hover:bg-blue-500 disabled:opacity-50"
              :disabled="Boolean(contacts.mutatingID)"
              @click="respond(item, true)"
            >
              {{ contacts.mutatingID === item.fromUserId ? '处理中…' : '同意' }}
            </button>
          </div>
        </li>
      </ul>
    </main>
  </div>
</template>
