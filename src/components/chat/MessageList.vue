<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { SessionType, type MsgData } from '@goim/web-sdk';

import { retryMessage } from '@/services/chat/send';
import { revokeChatMessage } from '@/services/chat/revoke';
import { deleteChatMessage } from '@/services/chat/delete';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useContactsStore } from '@/stores/contacts';
import { useGroupsStore } from '@/stores/groups';
import { useProfilesStore } from '@/stores/profiles';
import { errorMessage } from '@/utils/error';
import { isQuoteMessage, isRevokedMessage, quotePreview } from '@/utils/message';
import EmptyState from '@/components/common/EmptyState.vue';
import MessageBubble from './MessageBubble.vue';
import TypingDots from './TypingDots.vue';

// blocked：未建立关系（非好友 / 非群成员 / 已拉黑）时禁用消息的变更操作
const props = defineProps<{ blocked?: boolean }>();

const chat = useChatStore();
const auth = useAuthStore();
const contacts = useContactsStore();
const groups = useGroupsStore();
const profiles = useProfilesStore();
const router = useRouter();

const container = ref<HTMLDivElement>();
const error = ref('');
// 错误横幅自动消失定时器：所有失败提示都走 showError(msg, 3000)，到时自动清除
// 切会话或再次操作时 showError 内部会重置定时器，保证新错误覆盖旧错误
let errorTimer: ReturnType<typeof setTimeout> | null = null;

function showError(msg: string, ms = 3000): void {
  if (errorTimer) clearTimeout(errorTimer);
  error.value = msg;
  if (!msg) return;
  errorTimer = setTimeout(() => {
    error.value = '';
    errorTimer = null;
  }, ms);
}

// 上滑加载历史时维持锚点：prepend 历史消息后用户看到的那条不能跳
const isPrependingHistory = ref(false);
const anchorScrollTop = ref(0);
const anchorScrollHeight = ref(0);
// 首次滚到底完成前，handleScroll 不触发——初始 scrollTop=0 会被误判为"滑到顶"
const initialScrollDone = ref(false);

function restoreAnchor(): void {
  void nextTick(() => {
    const el = container.value;
    if (!el) return;
    const delta = el.scrollHeight - anchorScrollHeight.value;
    el.scrollTop = anchorScrollTop.value + delta;
  });
}

// ———— 核心：强制滚到底部（rAF 循环覆盖所有异步干扰）————
// 刷新时可能有 N 种异步因素让容器尺寸在"看似稳定"之后继续变化：
//   - Composer 用新布局（表情面板占位、上传进度条预留空间）高度变化
//   - IM 连接状态 banner 出现/消失，整个 ChatLayout 重新分配空间
//   - 图片气泡从 h-32 占位 → 真实尺寸（异步：getFileURL → 换签 → <img> 加载完）
//   - 浏览器 scroll restoration（刷新后恢复上次 scrollTop）
//   - 字体 / CSS transition 异步生效
//
// 单次 scrollTop = scrollHeight 只能搞定当下时刻，之后任何变化都会把位置顶上去。
// 解决方案：requestAnimationFrame 循环，每帧强制 scrollTop = scrollHeight，
// 持续 DURATION_MS 毫秒，覆盖所有上述异步场景。
let bottomForceRafId: number | null = null;

function forceBottom(durationMs = 1500): void {
  if (bottomForceRafId !== null) {
    cancelAnimationFrame(bottomForceRafId);
    bottomForceRafId = null;
  }
  const start = performance.now();
  const frame = (now: number) => {
    const el = container.value;
    if (el && !isPrependingHistory.value) {
      el.scrollTop = el.scrollHeight;
    }
    if (now - start < durationMs) {
      bottomForceRafId = requestAnimationFrame(frame);
    } else {
      bottomForceRafId = null;
      initialScrollDone.value = true;
    }
  };
  bottomForceRafId = requestAnimationFrame(frame);
}

function isMine(msg: MsgData): boolean {
  return msg.sendID === auth.userId;
}

function nicknameOf(msg: MsgData): string {
  if (isMine(msg)) return '';
  return profiles.nicknameOf(msg.sendID, msg.senderNickname);
}

// 引用体里的被引用消息是否已撤回：服务端改写过的直接看引用体类型，
// 否则按 seq 回查当前窗口内那条消息的实时状态（撤回通知只更新消息本体，不改引用体）
function isQuotedRevoked(msg: MsgData): boolean {
  if (!isQuoteMessage(msg)) return false;
  const preview = quotePreview(msg);
  if (!preview) return false;
  if (preview.revoked) return true;
  if (!preview.seq) return false;
  const target = chat.activeMessages.find((m) => m.seq === preview.seq);
  return Boolean(target && isRevokedMessage(target));
}

// 头像：自己的用登录资料，他人的走资料缓存（MessageList 渲染前已批量 ensureProfiles）
function avatarOf(msg: MsgData): string {
  return isMine(msg) ? auth.avatarUrl : profiles.avatarOf(msg.sendID);
}

async function onRetry(msg: MsgData): Promise<void> {
  if (props.blocked) return;
  showError('');
  try {
    await retryMessage(msg);
  } catch (err) {
    showError(errorMessage(err));
  }
}

async function onRevoke(msg: MsgData): Promise<void> {
  if (props.blocked) return;
  showError('');
  try {
    await revokeChatMessage(msg);
  } catch (err) {
    showError(errorMessage(err));
  }
}

async function onDelete(msg: MsgData): Promise<void> {
  if (props.blocked) return;
  showError('');
  try {
    await deleteChatMessage(msg);
  } catch (err) {
    showError(errorMessage(err));
  }
}

// 群聊点发送者昵称 → 用户资料详情
function openProfile(userID: string): void {
  if (!userID) return;
  void router.push({ name: 'user-profile', params: { userId: userID } });
}

// 点气泡功能箱的「引用」按钮 → 存入当前会话的引用态
function onQuote(msg: MsgData): void {
  const id = chat.activeConversationID;
  if (id) chat.setReplyingQuote(id, msg);
}

// 上滑到顶部附近触发历史加载；prepend 历史后维持滚动锚点
function handleScroll(): void {
  const el = container.value;
  if (!el) return;
  if (!initialScrollDone.value) return;
  if (el.scrollTop > 40) return;
  if (chat.historyLoading[chat.activeConversationID]) return;
  if (chat.noMoreHistory[chat.activeConversationID]) return;

  anchorScrollTop.value = el.scrollTop;
  anchorScrollHeight.value = el.scrollHeight;

  isPrependingHistory.value = true;
  chat.loadMoreHistory().finally(() => {
    setTimeout(() => {
      isPrependingHistory.value = false;
    }, 50);
  });
}

watch(
  [
    () => chat.activeConversationID,
    () => chat.activeMessages.length,
    () => chat.scrollToLatestTick,
  ],
  ([id, len, tick], [prevId, prevLen, prevTick]) => {
    if (id !== prevId) {
      showError('');
      initialScrollDone.value = false;
      isPrependingHistory.value = false;
      forceBottom();
      return;
    }
    if (tick !== prevTick) {
      forceBottom();
      return;
    }
    if (len === prevLen) return;

    if (isPrependingHistory.value) {
      restoreAnchor();
    } else {
      forceBottom();
    }
  },
  { flush: 'post', immediate: true },
);

onMounted(() => {
  // 禁用浏览器 scroll restoration，避免刷新时恢复页面级/容器级 scrollTop
  if ('scrollRestoration' in history) {
    history.scrollRestoration = 'manual';
  }
});

onBeforeUnmount(() => {
  isPrependingHistory.value = false;
  if (bottomForceRafId !== null) {
    cancelAnimationFrame(bottomForceRafId);
    bottomForceRafId = null;
  }
  if (errorTimer) {
    clearTimeout(errorTimer);
    errorTimer = null;
  }
});

const conversationTitle = computed((): string => {
  const conv = chat.activeConversation;
  if (!conv) return '';
  if (conv.conversationType === SessionType.Group) {
    return (
      groups.groupNameOf(conv.groupID) ||
      conv.msgInfo?.groupName ||
      conv.groupID ||
      '(未知群)'
    );
  }
  return profiles.nicknameOf(conv.userID, conv.msgInfo?.senderName) || '(未知会话)';
});

// 群聊时标题可点进群信息页；单聊返回空串
const groupID = computed((): string => {
  const conv = chat.activeConversation;
  return conv?.conversationType === SessionType.Group ? conv.groupID ?? '' : '';
});

// 群聊时显示群成员数，单聊返回 0
const groupMemberCount = computed((): number => {
  if (!groupID.value) return 0;
  return groups.groupMemberCountOf(groupID.value);
});

function openGroupInfo(): void {
  if (!groupID.value) return;
  void router.push({ name: 'group-info', params: { groupId: groupID.value } });
}

const showHistoryLoading = computed(
  () => chat.historyLoading[chat.activeConversationID] && chat.activeMessages.length > 0,
);
const showNoMore = computed(
  () => chat.noMoreHistory[chat.activeConversationID] && chat.activeMessages.length > 0,
);

// 正在输入指示：仅单聊展示（群聊不展示成员级 typing）
const typingLabel = computed(() => {
  const conv = chat.activeConversation;
  if (!conv || conv.conversationType !== SessionType.C2C) return '';
  return chat.activeTypingUsers.length ? '对方正在输入' : '';
});
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <div class="border-b border-slate-200 px-4 py-2">
      <button
        v-if="groupID"
        type="button"
        class="flex max-w-full items-center gap-1 text-sm font-semibold text-slate-700 hover:text-blue-600"
        title="查看群信息"
        @click="openGroupInfo"
      >
        <span class="min-w-0 flex-shrink truncate">{{ conversationTitle }}</span>
        <span v-if="groupMemberCount" class="flex-shrink-0 text-xs text-slate-500">({{ groupMemberCount }})</span>
        <span class="flex-shrink-0 text-xs text-slate-400">›</span>
      </button>
      <span v-else class="text-sm font-semibold text-slate-700">{{ conversationTitle }}</span>
      <div
        v-if="typingLabel"
        class="mt-0.5 flex items-center gap-1.5 text-xs text-green-500"
      >
        <span>{{ typingLabel }}</span>
        <TypingDots />
      </div>
    </div>

    <div
      ref="container"
      @scroll.passive="handleScroll"
      class="flex-1 space-y-3 overflow-y-auto bg-slate-50 px-4 py-3"
    >
      <div
        v-if="showHistoryLoading"
        class="flex justify-center text-xs text-slate-400 py-1"
      >
        加载更多…
      </div>
      <div
        v-else-if="showNoMore"
        class="flex justify-center text-xs text-slate-400 py-1"
      >
        — 没有更早的消息 —
      </div>

      <EmptyState
        v-if="!chat.activeMessages.length"
        title="暂无消息"
        desc="发送第一条消息开始聊天"
      />
      <MessageBubble
        v-for="(msg, index) in chat.activeMessages"
        :key="msg.serverMsgID || msg.clientMsgID || index"
        :msg="msg"
        :mine="isMine(msg)"
        :is-group="chat.activeConversation?.conversationType === SessionType.Group"
        :nickname="nicknameOf(msg)"
        :avatar="avatarOf(msg)"
        :quoted-revoked="isQuotedRevoked(msg)"
        :blocked="blocked"
        @retry="onRetry"
        @revoke="onRevoke"
        @delete="onDelete"
        @profile="openProfile"
        @quote="onQuote"
      />
    </div>

    <p v-if="error" class="border-t border-slate-200 px-4 py-1 text-xs text-red-500">
      {{ error }}
    </p>
  </div>
</template>

