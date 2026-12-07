<script setup lang="ts">
import { computed, ref } from 'vue';

import { useContactsStore } from '@/stores/contacts';
import { useGroupsStore } from '@/stores/groups';
import { useSendPermission } from '@/composables/useSendPermission';
import { errorMessage } from '@/utils/error';

const permission = useSendPermission();
const contacts = useContactsStore();
const groups = useGroupsStore();

const verifyMsg = ref('');
const reqMsg = ref('');
const error = ref('');
// 已提交入群申请但尚未成为成员的群（需审批场景），本地记忆展示"申请已发送"
const appliedGroups = ref<Set<string>>(new Set());

const notFriend = computed(() =>
  !permission.value.allowed && permission.value.kind === 'not-friend'
    ? permission.value
    : null,
);
const notGroup = computed(() =>
  !permission.value.allowed && permission.value.kind === 'not-group-member'
    ? permission.value
    : null,
);
const blacked = computed(() =>
  !permission.value.allowed && permission.value.kind === 'blacked'
    ? permission.value
    : null,
);
const groupMuted = computed(() =>
  !permission.value.allowed && permission.value.kind === 'group-muted'
    ? permission.value
    : null,
);
const memberMuted = computed(() =>
  !permission.value.allowed && permission.value.kind === 'member-muted'
    ? permission.value
    : null,
);

async function applyFriend(): Promise<void> {
  const p = notFriend.value;
  if (!p || contacts.mutatingID) return;
  error.value = '';
  try {
    await contacts.sendFriendApply(p.peerId, verifyMsg.value);
    verifyMsg.value = '';
  } catch (err) {
    error.value = errorMessage(err);
  }
}

async function joinGroup(): Promise<void> {
  const p = notGroup.value;
  if (!p || groups.joiningID) return;
  error.value = '';
  try {
    await groups.joinGroup(p.groupId, reqMsg.value);
    // 申请已提交：若群需审批，暂未成为成员，本地标记为已申请
    appliedGroups.value.add(p.groupId);
    appliedGroups.value = new Set(appliedGroups.value);
    reqMsg.value = '';
  } catch (err) {
    error.value = errorMessage(err);
  }
}
</script>

<template>
  <div
    v-if="!permission.allowed"
    class="shrink-0 border-t border-slate-100 bg-amber-50 px-4 py-2.5"
  >
    <!-- 非好友 -->
    <div v-if="notFriend" class="flex flex-wrap items-center gap-2">
      <span class="text-xs text-slate-600">
        你还不是对方好友，添加后才能发送消息
      </span>
      <template v-if="notFriend.applied">
        <span class="rounded bg-slate-200 px-2 py-0.5 text-xs text-slate-500">
          好友申请已发送，等待对方通过
        </span>
      </template>
      <template v-else>
        <input
          v-model="verifyMsg"
          maxlength="255"
          placeholder="验证信息（可选）"
          class="h-7 min-w-0 flex-1 rounded border border-slate-200 px-2 text-xs outline-none focus:border-blue-400 sm:flex-none sm:w-48"
        />
        <button
          type="button"
          class="rounded bg-blue-600 px-3 py-1 text-xs text-white hover:bg-blue-500 disabled:opacity-50"
          :disabled="Boolean(contacts.mutatingID)"
          @click="applyFriend"
        >
          {{ contacts.mutatingID === notFriend.peerId ? '申请中…' : '发送好友申请' }}
        </button>
      </template>
    </div>

    <!-- 非群成员 -->
    <div v-else-if="notGroup" class="flex flex-wrap items-center gap-2">
      <span class="text-xs text-slate-600">
        你还不是群成员，加入后才能发送消息
      </span>
      <template v-if="appliedGroups.has(notGroup.groupId)">
        <span class="rounded bg-slate-200 px-2 py-0.5 text-xs text-slate-500">
          入群申请已发送，等待管理员通过
        </span>
      </template>
      <template v-else>
        <input
          v-model="reqMsg"
          maxlength="255"
          placeholder="申请信息（可选）"
          class="h-7 min-w-0 flex-1 rounded border border-slate-200 px-2 text-xs outline-none focus:border-green-400 sm:flex-none sm:w-48"
        />
        <button
          type="button"
          class="rounded bg-green-600 px-3 py-1 text-xs text-white hover:bg-green-500 disabled:opacity-50"
          :disabled="Boolean(groups.joiningID)"
          @click="joinGroup"
        >
          {{ groups.joiningID === notGroup.groupId ? '申请中…' : '加入群聊' }}
        </button>
      </template>
    </div>

    <!-- 已拉黑 -->
    <div v-else-if="blacked" class="flex items-center gap-2">
      <span class="text-xs text-slate-500">
        你已将对方加入黑名单，无法发送消息
      </span>
    </div>

    <!-- 群全员禁言 -->
    <div v-else-if="groupMuted" class="flex items-center gap-2">
      <span class="text-xs text-red-600">
        该群已开启全员禁言，暂时无法发送消息
      </span>
    </div>

    <!-- 当前用户被单人禁言 -->
    <div v-else-if="memberMuted" class="flex items-center gap-2">
      <span class="text-xs text-red-600">
        你已被管理员禁言，暂时无法发送消息
      </span>
    </div>

    <p v-if="error" class="mt-1 text-xs text-red-500">{{ error }}</p>
  </div>
</template>
