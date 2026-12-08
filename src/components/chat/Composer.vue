<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { AtAllTag, type AtUser } from '@goim/web-sdk';

import { sendAttachment, sendAtTextMessage, sendQuoteMessage, sendTextMessage, type AttachmentProgress } from '@/services/chat/send';
import { cancelTyping, notifyTyping } from '@/services/chat/typing';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useGroupsStore } from '@/stores/groups';
import { useProfilesStore } from '@/stores/profiles';
import { errorMessage } from '@/utils/error';
import { MAX_TEXT_MESSAGE_LENGTH, messageText } from '@/utils/message';
import { ATTACHMENT_ACCEPT } from '@/utils/file';
import { EMOJI_GROUPS, loadRecentEmojis, saveRecentEmoji } from '@/utils/emoji';
import AtMemberPicker, { type AtMemberItem } from './AtMemberPicker.vue';

const auth = useAuthStore();
const chat = useChatStore();
const groups = useGroupsStore();
const profiles = useProfilesStore();
// 无发送权限（非好友 / 非群成员 / 已拉黑）时禁用整个输入区
const props = defineProps<{ blocked?: boolean }>();
const sending = ref(false);
const error = ref('');

const uploading = ref(false);
const uploadProgress = ref<AttachmentProgress>({ bytes: 0, total: 1 });
const uploadFileName = ref('');
const abortCtrl = ref<AbortController | null>(null);

// 微信风面板：表情面板 / "+"更多面板 展开收起（互斥，点开一个关掉另一个）
const showEmoji = ref(false);
const showPlus = ref(false);
const activeEmojiGroup = ref('smileys');
const recentEmojis = ref<string[]>(loadRecentEmojis());

// textarea ref：表情插入时恢复光标位置
const textareaRef = ref<HTMLTextAreaElement>();

// 隐藏的 file input：图片（image/*）和文件（全量 ATTACHMENT_MIMES）分两个
const imageInput = ref<HTMLInputElement>();
const fileInput = ref<HTMLInputElement>();

const draft = computed({
  get: () => chat.drafts[chat.activeConversationID] ?? '',
  set: (value: string) => chat.setDraft(value),
});

// 输入框随内容增高：最矮 1 行，最高 6 行（132px = 6×20px 行高 + 12px 内边距），超出内部滚动
const MAX_TEXTAREA_HEIGHT = 132;
// 剩余 100 字开始提示计数（对齐 Telegram 的做法）
const showCounter = computed(
  () => draft.value.length >= MAX_TEXT_MESSAGE_LENGTH - 100,
);

function autoResize(): void {
  const ta = textareaRef.value;
  if (!ta) return;
  ta.style.height = 'auto';
  ta.style.height = `${Math.min(ta.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  ta.style.overflowY = ta.scrollHeight > MAX_TEXTAREA_HEIGHT ? 'auto' : 'hidden';
}

// 内容变化（输入、插入表情、切换会话草稿、发送后清空）都重新量高
watch(draft, () => {
  void nextTick(autoResize);
});

// 切换会话：取消上一个会话的待发 typing 信号，重置 @ 状态
// （草稿恢复走程序赋值，不触发 textarea @input，天然不会误发）
watch(
  () => chat.activeConversationID,
  (_id, oldID) => {
    if (oldID) cancelTyping(oldID);
    closeAtPanel();
    atMembers.value.clear();
  },
);

// 用户键入（textarea @input）才视为正在输入：服务内防抖停顿 1s + 3s 节流
function onDraftInput(): void {
  const conv = chat.activeConversation;
  const conversationID = chat.activeConversationID;
  if (props.blocked || !conversationID) return;
  // 清空输入框：取消待发信号、重置 @ 状态（已发出的靠接收方 6s 超时消失）
  if (!draft.value.trim() || !conv) {
    cancelTyping(conversationID);
    if (!draft.value) atMembers.value.clear();
    closeAtPanel();
    return;
  }
  notifyTyping(conv);
  updateAtState();
}
onMounted(autoResize);

const canSend = computed(
  () =>
    !props.blocked &&
    Boolean(chat.activeConversation) &&
    draft.value.trim().length > 0 &&
    !sending.value &&
    !uploading.value,
);

const progressPercent = computed(() => {
  if (uploadProgress.value.total <= 0) return 0;
  return Math.round((uploadProgress.value.bytes / uploadProgress.value.total) * 100);
});

// 引用预览：显示被引用消息的发送者昵称 + 摘要
const quote = computed(() => chat.replyingQuote);const quoteSenderName = computed(() => {
  const msg = quote.value;
  if (!msg) return '';
  if (msg.senderNickname) return msg.senderNickname;
  return profiles.nicknameOf(msg.sendID);
});
const quoteDigest = computed(() => {
  const msg = quote.value;
  if (!msg) return '';
  const text = messageText(msg);
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
});

function clearQuote(): void {
  chat.setReplyingQuote(null);
}

// —— @ 功能（仅群聊）：输入 @ 弹出成员浮层，插入 @昵称 时记录 userID；
// 发送时按 draft 中仍存在的 @昵称 校验，删除文本即自动失效 ——
const isGroupChat = computed(() => Boolean(chat.activeConversation?.groupID));
const showAtPanel = ref(false);
const atQuery = ref(''); // '@' 之后到光标的文本（成员过滤关键词）
const atActiveIndex = ref(0);
// 已 @ 的成员：userID → 昵称（含 AtAllTag）
const atMembers = ref(new Map<string, string>());

// 「所有人」固定首位 + store 成员分页结果；本人不可 @，昵称优先取公开资料缓存
// （与群信息页成员列表同一口径），未命中时回落到成员自带的昵称
const atItems = computed<AtMemberItem[]>(() => [
  { userID: AtAllTag, nickname: '所有人' },
  ...groups.members
    .filter((m) => m.userId && m.userId !== auth.userId)
    .map((m) => ({
      userID: m.userId,
      nickname: profiles.nicknameOf(m.userId, m.nickname) || m.userId,
    })),
]);

// 成员列表变化时按需拉取公开资料，保证 @ 面板显示最新昵称
watch(
  () => groups.members.map((m) => m.userId).join(','),
  async () => {
    const ids = groups.members.map((m) => m.userId).filter(Boolean);
    if (ids.length) await profiles.ensureProfiles(ids);
  },
);

// 关键词防抖后按当前群拉成员（store 内 memberSeq 防竞态，page=1 覆盖）
let atSearchTimer: ReturnType<typeof setTimeout> | null = null;
watch([showAtPanel, atQuery], ([show, query]) => {
  if (atSearchTimer) clearTimeout(atSearchTimer);
  if (!show) return;
  const groupID = chat.activeConversation?.groupID;
  if (!groupID) return;
  atSearchTimer = setTimeout(() => {
    void groups.loadGroupMembers(groupID, 1, query);
  }, 200);
});

function closeAtPanel(): void {
  showAtPanel.value = false;
  atQuery.value = '';
  atActiveIndex.value = 0;
}

// 群聊下：光标前最近的 '@' 且其后到光标无空白 → 进入 @ 选择。
// 用 textarea 当前值而非 draft（v-model 同步时序不可控）
function updateAtState(): void {
  if (!isGroupChat.value) return;
  const ta = textareaRef.value;
  if (!ta) {
    closeAtPanel();
    return;
  }
  const upto = ta.value.slice(0, ta.selectionStart);
  const atIdx = upto.lastIndexOf('@');
  const query = atIdx >= 0 ? upto.slice(atIdx + 1) : '';
  if (atIdx < 0 || /\s/.test(query) || query.length > 20) {
    if (showAtPanel.value) closeAtPanel();
    return;
  }
  atQuery.value = query;
  if (!showAtPanel.value) {
    showAtPanel.value = true;
    atActiveIndex.value = 0;
  }
}

/**
 * 从 @ 面板选中成员的处理：把用户正在键入的 `@关键词` 替换为完整的 `@昵称 `
 * （末尾带空格，方便用户继续打字），同时把 userID→昵称 登记到 atMembers，
 * 供发送时校验草稿里是否真的还存在这段 @ 文本（用户删掉即自动失效）。
 *
 * 边界情况：
 * - textarea 引用丢失 / 光标前找不到 `@`：说明面板不该弹出，直接关闭返回
 * - item.userID 为 AtAllTag 时，nickname 是「所有人」，下游协议会自动追加入
 *
 * 光标恢复在 nextTick 内执行——因为 draft 是响应式 ref，赋值后 textarea 内部
 * 的 value 同步到 DOM 需要等一轮渲染，否则 setSelectionRange 会被接下来的
 * 浏览器默认行为（如中文输入法 composing）覆盖。
 */
function selectAtMember(item: AtMemberItem): void {
  const ta = textareaRef.value;
  if (!ta) {
    closeAtPanel();
    return;
  }
  // 以光标位置为界，从前往后找最近的 `@`——支持用户在中间插入 @ 文本后再选中
  const cursor = ta.selectionStart;
  const before = ta.value.slice(0, cursor);
  const atIdx = before.lastIndexOf('@');
  if (atIdx < 0) {
    closeAtPanel();
    return;
  }
  const replacement = `@${item.nickname} `;
  // 只替换光标之前的 @ 关键词，光标之后的文本（含已选中高亮部分）原样保留
  draft.value = before.slice(0, atIdx) + replacement + ta.value.slice(ta.selectionEnd);
  atMembers.value.set(item.userID, item.nickname);
  closeAtPanel();
  // 等 draft 变更回流到 DOM 后再定位光标，防止浏览器覆盖
  nextTick(() => {
    const pos = atIdx + replacement.length;
    ta.focus();
    ta.setSelectionRange(pos, pos);
  });
}

// 发送前校验：draft 中仍存在的 @昵称 才进入 atUsers（用户删除文本自动失效）
function activeAtUsers(): AtUser[] {
  const users: AtUser[] = [];
  for (const [userID, nickname] of atMembers.value) {
    if (!draft.value.includes(`@${nickname}`)) continue;
    users.push(
      userID === AtAllTag
        ? { atUserID: AtAllTag, subTop: AtAllTag }
        : { atUserID: userID, subTop: userID },
    );
  }
  return users;
}

async function submit(): Promise<void> {
  const conv = chat.activeConversation;
  const content = draft.value.trim();
  if (props.blocked || !conv || !content || sending.value) return;

  // 发送消息即视为停止输入：取消停顿窗口内未发出的 typing 信号
  cancelTyping(chat.activeConversationID);
  // 发送前校验 @（依赖尚未清空的 draft，必须在 setDraft 之前）
  const atUsers = isGroupChat.value ? activeAtUsers() : [];
  sending.value = true;
  error.value = '';
  chat.setDraft('');
  showPlus.value = false;
  showEmoji.value = false;
  const quoted = chat.replyingQuote;
  try {
    if (quoted) {
      await sendQuoteMessage(conv, content, quoted);
      chat.setReplyingQuote(null);
    } else if (atUsers.length) {
      await sendAtTextMessage(conv, content, atUsers);
    } else {
      await sendTextMessage(conv, content);
    }
    atMembers.value.clear();
  } catch (err) {
    error.value = errorMessage(err);
    chat.setDraft(content);
  } finally {
    sending.value = false;
  }
}

function onKeydown(event: KeyboardEvent): void {
  // @ 成员浮层导航：↑↓ 移动 / Enter 选择 / Esc 关闭（优先于发送）
  if (showAtPanel.value && atItems.value.length) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      atActiveIndex.value = Math.min(atActiveIndex.value + 1, atItems.value.length - 1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      atActiveIndex.value = Math.max(atActiveIndex.value - 1, 0);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const item = atItems.value[atActiveIndex.value];
      if (item) selectAtMember(item);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAtPanel();
      return;
    }
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void submit();
  }
}

function togglePlus(): void {
  showPlus.value = !showPlus.value;
  if (showPlus.value) showEmoji.value = false;
}

function toggleEmoji(): void {
  showEmoji.value = !showEmoji.value;
  if (showEmoji.value) {
    showPlus.value = false;
    // 每次打开刷新最近使用
    recentEmojis.value = loadRecentEmojis();
  }
}

function selectEmoji(emoji: string): void {
  // 在 textarea 光标位置插入 emoji
  const ta = textareaRef.value;
  if (!ta) {
    draft.value += emoji;
  } else {
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = draft.value.slice(0, start);
    const after = draft.value.slice(end);
    draft.value = before + emoji + after;
    // 恢复光标到插入位置之后
    nextTick(() => {
      const pos = start + emoji.length;
      ta.focus();
      ta.setSelectionRange(pos, pos);
    });
  }
  // 记录到最近使用
  recentEmojis.value = saveRecentEmoji(emoji);
  // 插入表情也是正在输入：程序赋值不触发 textarea @input，这里显式通知
  if (draft.value.trim() && !props.blocked && chat.activeConversation) {
    notifyTyping(chat.activeConversation);
  }
}

function openImagePicker(): void {
  if (props.blocked || !chat.activeConversation || uploading.value) return;
  showPlus.value = false;
  showEmoji.value = false;
  imageInput.value?.click();
}

function openFilePicker(): void {
  if (props.blocked || !chat.activeConversation || uploading.value) return;
  showPlus.value = false;
  showEmoji.value = false;
  fileInput.value?.click();
}

async function handleFileSelected(file: File | undefined): Promise<void> {
  if (!file || !chat.activeConversation) return;

  error.value = '';
  uploading.value = true;
  uploadProgress.value = { bytes: 0, total: file.size };
  uploadFileName.value = file.name;
  abortCtrl.value = new AbortController();

  try {
    await sendAttachment(chat.activeConversation, file, {
      onProgress: (p) => {
        uploadProgress.value = p;
      },
    });
  } catch (err) {
    if ((err as Error).name !== 'AbortError') {
      error.value = errorMessage(err);
    }
  } finally {
    uploading.value = false;
    uploadProgress.value = { bytes: 0, total: 1 };
    uploadFileName.value = '';
    abortCtrl.value = null;
  }
}

function onImageChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  void handleFileSelected(file);
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  void handleFileSelected(file);
}

function cancelUpload(): void {
  abortCtrl.value?.abort();
}

onBeforeUnmount(() => {
  abortCtrl.value?.abort();
});
</script>

<template>
  <div class="shrink-0 border-t border-slate-200 bg-white">
    <!-- 上传进度行 -->
    <div
      v-if="uploading"
      class="mx-3 mt-2 flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-xs"
    >
      <span class="truncate text-slate-600">{{ uploadFileName }}</span>
      <div class="flex-1 overflow-hidden rounded-full bg-slate-200">
        <div
          class="h-1.5 bg-green-500 transition-all"
          :style="{ width: `${progressPercent}%` }"
        />
      </div>
      <span class="text-slate-500">{{ progressPercent }}%</span>
      <button class="text-slate-400 hover:text-red-500" @click="cancelUpload">取消</button>
    </div>

    <p v-if="error" class="mx-3 mt-1 text-xs text-red-500">{{ error }}</p>

    <!-- 隐藏的 file inputs：图片和文件分开 -->
    <input
      ref="imageInput"
      type="file"
      class="hidden"
      accept="image/*"
      @change="onImageChange"
    />
    <input
      ref="fileInput"
      type="file"
      class="hidden"
      :accept="ATTACHMENT_ACCEPT"
      @change="onFileChange"
    />

    <!-- 表情面板（微信风：分组 tab + 网格 + 最近使用） -->
    <div
      v-if="showEmoji"
      class="border-t border-slate-100 bg-white"
    >
      <!-- 分组 tab 栏 -->
      <div class="flex items-center gap-1 border-b border-slate-100 px-2 py-1.5">
        <button
          v-for="group in EMOJI_GROUPS"
          :key="group.id"
          type="button"
          class="rounded px-2 py-1 text-base hover:bg-slate-100"
          :class="{ 'bg-slate-200': activeEmojiGroup === group.id }"
          :title="group.id"
          @click="activeEmojiGroup = group.id"
        >
          {{ group.label }}
        </button>
        <div class="ml-auto text-[11px] text-slate-400">
          点击插入，Enter 发送
        </div>
      </div>

      <!-- 最近使用 -->
      <div v-if="recentEmojis.length > 0" class="px-3 pt-2 pb-1.5">
        <div class="mb-1 text-[11px] text-slate-400">最近使用</div>
        <div class="grid grid-cols-10 gap-0.5">
          <button
            v-for="(emoji, i) in recentEmojis"
            :key="'recent-' + i + '-' + emoji"
            type="button"
            class="rounded p-1 text-xl leading-none hover:bg-slate-100"
            @click="selectEmoji(emoji)"
          >{{ emoji }}</button>
        </div>
      </div>

      <!-- 当前分组 -->
      <div
        class="max-h-48 overflow-y-auto px-3 pb-3"
        :class="recentEmojis.length > 0 ? 'border-t border-slate-100 pt-2' : 'pt-2'"
      >
        <div class="grid grid-cols-10 gap-0.5">
          <button
            v-for="(emoji, i) in EMOJI_GROUPS.find(g => g.id === activeEmojiGroup)?.emojis ?? []"
            :key="activeEmojiGroup + '-' + i + '-' + emoji"
            type="button"
            class="rounded p-1 text-xl leading-none hover:bg-slate-100"
            :title="emoji"
            @click="selectEmoji(emoji)"
          >{{ emoji }}</button>
        </div>
      </div>
    </div>

    <!-- + 更多面板（微信风圆角网格，展开时插入在工具栏上方） -->
    <div
      v-if="showPlus"
      class="border-t border-slate-100 bg-slate-50 px-4 py-3"
    >
      <div class="grid grid-cols-4 gap-3">
        <!-- 图片 -->
        <button
          type="button"
          :disabled="!chat.activeConversation || uploading || blocked"
          class="flex flex-col items-center gap-1.5 rounded-lg py-2 text-slate-600 hover:bg-white disabled:opacity-40"
          @click="openImagePicker"
        >
          <span class="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-green-600 ring-1 ring-slate-200">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
          </span>
          <span class="text-xs">图片</span>
        </button>

        <!-- 文件 -->
        <button
          type="button"
          :disabled="!chat.activeConversation || uploading || blocked"
          class="flex flex-col items-center gap-1.5 rounded-lg py-2 text-slate-600 hover:bg-white disabled:opacity-40"
          @click="openFilePicker"
        >
          <span class="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-amber-600 ring-1 ring-slate-200">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>
          </span>
          <span class="text-xs">文件</span>
        </button>

        <!-- 拍摄（后续实现） -->
        <button
          type="button"
          disabled
          class="flex flex-col items-center gap-1.5 rounded-lg py-2 text-slate-400 disabled:opacity-50"
        >
          <span class="flex h-12 w-12 items-center justify-center rounded-xl bg-white ring-1 ring-slate-200">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>
          </span>
          <span class="text-xs">拍摄</span>
        </button>

        <!-- 位置（后续实现） -->
        <button
          type="button"
          disabled
          class="flex flex-col items-center gap-1.5 rounded-lg py-2 text-slate-400 disabled:opacity-50"
        >
          <span class="flex h-12 w-12 items-center justify-center rounded-xl bg-white ring-1 ring-slate-200">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
          </span>
          <span class="text-xs">位置</span>
        </button>
      </div>
    </div>

    <!-- 输入区 + 工具栏 -->
    <div class="flex items-end gap-2 px-3 py-2">
      <!-- 工具栏按钮组（左）：表情 + 语音占位 + + -->
      <div class="flex items-center gap-1">
        <!-- 表情按钮 -->
        <button
          type="button"
          title="表情"
          :disabled="!chat.activeConversation || blocked"
          class="rounded-lg px-2 py-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
          :class="{ 'bg-slate-200': showEmoji }"
          @click="toggleEmoji"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>
        </button>

        <!-- 语音按钮（后续实现按住说话） -->
        <button
          type="button"
          title="语音"
          :disabled="!chat.activeConversation"
          class="rounded-lg px-2 py-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>
        </button>

        <!-- + 更多 -->
        <button
          type="button"
          title="更多"
          :disabled="!chat.activeConversation || uploading || blocked"
          class="rounded-lg px-2 py-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
          :class="{ 'bg-slate-200': showPlus }"
          @click="togglePlus"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      </div>

      <!-- textarea + 引用预览 + @ 成员浮层（浮层在输入框上方，点击 × 可清除引用） -->
      <div class="relative min-w-0 flex-1">
        <!-- @ 成员浮层：输入 @ 后展示，键盘 ↑↓/Enter/Esc 或点击选择 -->
        <AtMemberPicker
          v-if="showAtPanel && isGroupChat && atItems.length"
          :items="atItems"
          :active-index="atActiveIndex"
          @select="selectAtMember"
        />
        <!-- 引用回复预览 chip -->
        <div
          v-if="quote"
          class="mb-1 flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="shrink-0 text-blue-500"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V21z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3z"/></svg>
          <span class="shrink-0 font-medium text-slate-700">{{ quoteSenderName }}</span>
          <span class="min-w-0 flex-1 truncate opacity-80">{{ quoteDigest }}</span>
          <button
            type="button"
            class="shrink-0 rounded px-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            title="取消引用"
            @click="clearQuote"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        <textarea
          ref="textareaRef"
          v-model="draft"
          rows="1"
          :maxlength="MAX_TEXT_MESSAGE_LENGTH"
          :disabled="blocked"
          :placeholder="blocked ? '无法发送消息' : '输入消息'"
          class="block min-h-[34px] w-full resize-none rounded-lg bg-slate-100 px-3 py-1.5 text-sm leading-5 outline-none focus:bg-white focus:ring-1 focus:ring-green-400 disabled:cursor-not-allowed disabled:opacity-60"
          @input="onDraftInput"
          @blur="closeAtPanel"
          @keydown="onKeydown"
        />
        <div
          v-if="showCounter"
          class="mt-0.5 text-right text-[11px]"
          :class="draft.length >= MAX_TEXT_MESSAGE_LENGTH ? 'text-red-500' : 'text-slate-400'"
        >
          {{ draft.length }}/{{ MAX_TEXT_MESSAGE_LENGTH }}
        </div>
      </div>

      <!-- 发送按钮：在工具栏最右 -->
      <button
        class="shrink-0 rounded-lg px-4 py-1.5 text-sm transition-colors"
        :class="canSend
          ? 'bg-green-500 text-white hover:bg-green-400'
          : 'bg-slate-200 text-slate-400 cursor-not-allowed'"
        :disabled="!canSend"
        @click="submit"
      >
        发送
      </button>
    </div>
  </div>
</template>