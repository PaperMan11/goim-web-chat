<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ContentType, isAtAll, MsgStatus, parseAtTextContent, type MsgData } from '@goim/web-sdk';

import { resolveFileURL } from '@/services/file/media';
import Avatar from '@/components/common/Avatar.vue';
import MessageToolbar, { type ToolbarAction } from './MessageToolbar.vue';
import { useProfilesStore } from '@/stores/profiles';
import { parseFileContent, parseImageContent, atTextSegments } from '@/utils/messageContent';
import { withinRevokeWindow } from '@/services/chat/revoke';
import { formatBytes } from '@/utils/file';
import { messageKind, messageText, noticeText, quotePreview, isQuoteMessage, revokeHintText } from '@/utils/message';

const props = withDefaults(
  defineProps<{
    msg: MsgData;
    mine: boolean;
    isGroup?: boolean;
    nickname?: string;
    avatar?: string;
    // 未建立关系时禁用气泡的变更操作（撤回 / 删除 / 失败重试）
    blocked?: boolean;
    // 引用体里的被引用消息是否已撤回：为 true 时引用预览固定显示「已撤回」
    quotedRevoked?: boolean;
  }>(),
  { isGroup: false, nickname: '', avatar: '', blocked: false, quotedRevoked: false },
);

const emit = defineEmits<{
  retry: [msg: MsgData];
  revoke: [msg: MsgData];
  delete: [msg: MsgData];
  profile: [userID: string];
  quote: [msg: MsgData];
}>();

const statusText = computed(() => {
  switch (props.msg.status) {
    case MsgStatus.Sending:
      return '发送中…';
    case MsgStatus.SendFailed:
      return '发送失败，点击重试';
    default:
      return '';
  }
});

// 消息呈现形态（撤回 / 系统提示 / 图片 / 文件 / 文本）统一由 @/utils/message 判定，
// 组件内不再各自判断 contentType，避免规则分散、维护遗漏。
const kind = computed(() => messageKind(props.msg));
const isRevoked = computed(() => kind.value === 'revoke');
// 撤回提示：群聊显示撤回者昵称（管理员代撤显示管理员），单聊保持"你/对方"
const revokedText = computed(() =>
  revokeHintText(props.msg, {
    isGroup: props.isGroup,
    mine: props.mine,
    senderNickname: props.nickname,
  }),
);
const isNoticeMsg = computed(() => kind.value === 'notice');
const notice = computed(() => noticeText(props.msg));
// 只有本人已发送成功、且仍在 2 分钟窗口内的消息可以撤回（管理员代撤由服务端豁免）
// 窗口按渲染时刻计算，超时后点击会被 revokeChatMessage 再次拦截
const canRevoke = computed(
  () =>
    props.mine &&
    !isRevoked.value &&
    props.msg.status === MsgStatus.SendSuccess &&
    withinRevokeWindow(props.msg),
);
// 删除仅自己不可见（协议允许删除任意人的消息），撤回之外的消息都可删
const canDelete = computed(
  () => !isRevoked.value && props.msg.status === MsgStatus.SendSuccess,
);
const hasActions = computed(
  () =>
    !props.blocked && (canRevoke.value || canDelete.value || (!isRevoked.value && props.msg.status === MsgStatus.SendSuccess)),
);

// —— 可见操作集合与点击分发留在气泡内（业务逻辑），
// 渲染、「更多」收纳与菜单开关交给 MessageToolbar ——
const toolbarRef = ref<InstanceType<typeof MessageToolbar>>();

const visibleActions = computed<ToolbarAction[]>(() =>
  [
    { key: 'quote', label: '引用', show: !props.blocked && !isRevoked.value && props.msg.status === MsgStatus.SendSuccess },
    { key: 'revoke', label: '撤回', show: canRevoke.value },
    { key: 'delete', label: '删除', danger: true, show: canDelete.value },
  ].filter((action) => action.show),
);

function runAction(key: string): void {
  if (key === 'quote') emit('quote', props.msg);
  else if (key === 'revoke') emit('revoke', props.msg);
  else if (key === 'delete') emit('delete', props.msg);
}

// 引用消息（contentType=114）：被引用消息的预览信息
const isQuote = computed(() => isQuoteMessage(props.msg));
const quoted = computed(() => quotePreview(props.msg));
const quoteSender = computed(() => {
  if (!quoted.value) return '';
  if (quoted.value.senderNickname) return quoted.value.senderNickname;
  return props.mine ? '对方' : '我';
});

const isPicture = computed(() => kind.value === 'picture');
const isFile = computed(() => kind.value === 'file');
const plainText = computed(() => messageText(props.msg));

// —— AtText（106）：@提及 分段高亮 + @所有人 淡黄底 ——
const profiles = useProfilesStore();
const isAtText = computed(
  () => kind.value === 'text' && props.msg.contentType === ContentType.AtText,
);
// 昵称解析走 profiles 缓存（消息 senderNickname 热更新）；查不到的段降级纯文本
const atSegments = computed(() =>
  isAtText.value
    ? atTextSegments(props.msg.content, (userID) => profiles.nicknameOf(userID))
    : [],
);
const isAtAllMsg = computed(
  () => isAtText.value && isAtAll(parseAtTextContent(props.msg.content)?.atUsers),
);
// 文本气泡底色：@所有人 淡黄底提示，其余保持蓝/白
const bubbleTextClass = computed(() => {
  if (props.mine) return 'bg-blue-600 text-white';
  return isAtAllMsg.value
    ? 'bg-amber-50 text-slate-800 ring-1 ring-amber-200'
    : 'bg-white text-slate-800 ring-1 ring-slate-200';
});

// ———— 懒加载 URL（Picture / File 都需要）——
const mediaUrl = ref<string>();
const mediaLoading = ref(false);
const mediaError = ref(false);
let urlFetchedFor: string | null = null; // 防止重复调

async function fetchMediaUrl(): Promise<void> {
  mediaError.value = false;
  const content = parseImageContent(props.msg.content) ?? parseFileContent(props.msg.content);
  const fileId = content?.fileId;
  if (!fileId) {
    // 没有 fileId，看看协议 content 里是不是有 url 字段直接可以用
    const anyContent = content as Record<string, unknown> | undefined;
    const url = (anyContent?.origPictureElem as Record<string, unknown> | undefined)?.url as string | undefined
      ?? anyContent?.filePath as string | undefined;
    if (url) mediaUrl.value = url;
    return;
  }
  if (urlFetchedFor === fileId) return;
  urlFetchedFor = fileId;
  mediaLoading.value = true;
  try {
    mediaUrl.value = await resolveFileURL(fileId);
  } catch {
    mediaError.value = true;
  } finally {
    mediaLoading.value = false;
  }
}

onMounted(() => {
  if (isPicture.value || isFile.value) void fetchMediaUrl();
});

// 切换到下一条消息时重置
watch(
  () => props.msg.clientMsgID,
  () => {
    mediaUrl.value = undefined;
    urlFetchedFor = null;
    if (isPicture.value || isFile.value) void fetchMediaUrl();
  },
);

// 图片展示
const imageContent = computed(() => parseImageContent(props.msg.content));

// 文件展示
const fileContent = computed(() => parseFileContent(props.msg.content));

function onBodyClick(): void {
  if (props.blocked) return;
  if (props.msg.status === MsgStatus.SendFailed) emit('retry', props.msg);
}

function onImageError(): void {
  // URL 可能过期，清理后下次 watcher 或用户刷新时会重新换
  mediaUrl.value = undefined;
  urlFetchedFor = null;
  mediaError.value = true;
}

// 下载按钮点击：先换最新 URL（避免 15 分钟过期），再 fetch → Blob → 强制下载
async function asyncDownload(): Promise<void> {
  const content = fileContent.value;
  if (!content?.fileId || !content.fileName) return;

  // 无论 mediaUrl 有没有，都重新换一次（点击时 URL 可能已过期）
  mediaLoading.value = true;
  mediaError.value = false;
  try {
    const url = await resolveFileURL(content.fileId);
    const blob = await fetch(url).then((r) => r.blob());
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = content.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(objectUrl);
    mediaUrl.value = url;
  } catch {
    mediaError.value = true;
  } finally {
    mediaLoading.value = false;
  }
}

// 图片自然尺寸
const imageStyle = computed(() => {
  const c = imageContent.value;
  const w = c?.origPictureElem?.width;
  const h = c?.origPictureElem?.height;
  if (w && h) {
    // 缩放到最大 220px 边
    const max = 220;
    const scale = Math.min(max / w, max / h, 1);
    return `width: ${Math.round(w * scale)}px; height: ${Math.round(h * scale)}px;`;
  }
  return 'max-width: 220px; max-height: 220px;';
});
</script>

<template>
  <!-- 已撤回：居中灰字提示，不再展示原气泡内容 -->
  <div v-if="isRevoked" class="flex justify-center py-1">
    <span class="text-[11px] text-slate-400">
      {{ revokedText }}
    </span>
  </div>

  <!-- 系统提示：好友/黑名单变更、群相关通知，居中灰字 -->
  <div v-else-if="isNoticeMsg" class="flex justify-center py-1">
    <span class="rounded bg-slate-200/80 px-2 py-0.5 text-center text-[11px] text-slate-500">
      {{ notice }}
    </span>
  </div>

  <!-- 外层纵向：群聊昵称行（缩进 40px = 头像 32 + 间距 8，与气泡列对齐） + 头像气泡行 -->
  <div v-else class="flex flex-col" :class="mine ? 'items-end' : 'items-start'">
    <!-- 群聊才显示昵称；点昵称查看用户资料 -->
    <button
      v-if="!mine && isGroup && nickname"
      type="button"
      class="mb-0.5 pl-10 pr-1 text-[11px] text-slate-400 hover:text-blue-600"
      @click.stop="emit('profile', msg.sendID ?? '')"
    >
      {{ nickname }}
    </button>

    <!-- 头像 + 气泡横向排列；mine 时用 flex-row-reverse 把头像放右侧 -->
    <div class="flex items-start gap-2" :class="mine ? 'flex-row-reverse' : ''">
      <!-- 头像：他人头像可点击查看资料；自己头像仅展示 -->
      <button
        v-if="!mine"
        type="button"
        class="shrink-0 rounded-full"
        title="查看资料"
        @click.stop="emit('profile', msg.sendID ?? '')"
      >
        <Avatar size="sm" :src="avatar" :name="nickname || (msg.sendID ?? '')" />
      </button>
      <Avatar v-else size="sm" :src="avatar" :name="nickname" />

      <!-- group 只包住气泡与状态行：hover 气泡时在外侧弹出功能箱（参考钉钉）；
           宽度上限 = 列宽 70%，并在宽屏（md+）收紧到 32rem，超长文本按此换行 -->
      <div
        class="group relative flex min-w-0 max-w-[70%] flex-col md:max-w-[32rem]"
        :class="mine ? 'items-end' : 'items-start'"
        @mouseleave="toolbarRef?.close()"
      >
        <!-- 悬浮功能箱：渲染与「更多」菜单在 MessageToolbar；mine 在气泡左侧、否则右侧 -->
        <MessageToolbar
          v-if="hasActions"
          ref="toolbarRef"
          :actions="visibleActions"
          :placement="mine ? 'left' : 'right'"
          @action="runAction"
        />

        <!-- 图片消息 -->
        <div
          v-if="isPicture"
          class="overflow-hidden rounded-xl"
          :class="mine ? 'bg-blue-600 ring-1 ring-blue-500' : 'bg-slate-100 ring-1 ring-slate-200'"
          @click="onBodyClick"
        >
          <div v-if="mediaLoading" class="h-32 w-32 bg-slate-100" />
          <img
            v-else-if="mediaUrl"
            :src="mediaUrl"
            :style="imageStyle"
            class="block rounded-xl object-cover"
            @error="onImageError"
          />
          <div v-else class="h-32 w-32 rounded-xl bg-slate-100 flex items-center justify-center text-xs text-slate-400">
            图片加载失败
          </div>
        </div>

        <!-- 文件消息 -->
        <div
          v-else-if="isFile"
          class="rounded-xl px-3 py-2 text-sm"
          :class="mine ? 'bg-blue-600 text-white' : 'bg-white text-slate-800 ring-1 ring-slate-200'"
          @click="onBodyClick"
        >
          <div class="flex items-center gap-2">
            <!-- 文件图标（按 mime 简化） -->
            <div
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-bold"
              :class="mine ? 'bg-blue-500' : 'bg-slate-100'"
            >
              {{ (fileContent?.fileName ?? '?').split('.').pop()?.slice(0, 3).toUpperCase() }}
            </div>
            <div class="min-w-0 flex-1">
              <div class="truncate">{{ fileContent?.fileName ?? '[文件]' }}</div>
              <div class="text-[11px]" :class="mine ? 'text-blue-100' : 'text-slate-400'">
                {{ fileContent?.fileSize ? formatBytes(fileContent.fileSize) : '' }}
              </div>
            </div>
            <!-- 下载按钮：始终可见，三态（加载中 / 下载 / 重试），点击时现换 URL + fetch→Blob 强制下载 -->
            <button
              type="button"
              class="shrink-0 rounded px-2 py-0.5 text-xs disabled:opacity-50"
              :class="mine ? 'bg-blue-500 hover:bg-blue-400' : 'bg-slate-100 hover:bg-slate-200'"
              :disabled="mediaLoading"
              @click.stop="asyncDownload"
            >
              <span v-if="mediaLoading">加载中…</span>
              <span v-else-if="mediaError">重试</span>
              <span v-else>下载</span>
            </button>
          </div>
        </div>

        <!-- 文本 / @ / 引用 / 占位消息：overflow-wrap:anywhere 才能压缩 min-content，
            否则超长无空格串（如粘贴的 JSON）会把气泡顶出 max-width 限制 -->
        <div
          v-else
          class="rounded-xl px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]"
          :class="bubbleTextClass"
          @click="onBodyClick"
        >
          <!-- 引用消息预览：左侧竖条 + 发送者 + 摘要文本 -->
          <div
            v-if="isQuote && quoted"
            class="mb-1.5 rounded-md px-2 py-1 text-[12px] leading-tight"
            :class="mine ? 'bg-blue-500/40 text-blue-50' : 'bg-slate-100 text-slate-600'"
          >
            <div class="mb-0.5 truncate font-medium">
              {{ quoteSender }}
            </div>
            <div class="truncate text-[11px] opacity-80">
              {{ quotedRevoked || quoted.revoked ? '[已撤回]' : quoted.text || '[空消息]' }}
            </div>
          </div>
          <!-- @消息：@提及 分段高亮（v-for 节点间无模板空白，不破坏 pre-wrap） -->
          <template v-if="isAtText && atSegments.length">
            <span
              v-for="(seg, i) in atSegments"
              :key="i"
              :class="seg.highlight ? (mine ? 'text-sky-200 font-medium' : 'text-blue-500 font-medium') : ''"
            >{{ seg.text }}</span>
          </template>
          <template v-else>{{ plainText }}</template>
        </div>

        <!-- 状态行：仅发送状态提示；引用 / 撤回 / 删除已移至悬浮功能箱 -->
        <div v-if="statusText" class="mt-0.5 flex items-center gap-2 px-1">
          <span class="text-[11px] text-slate-400">{{ statusText }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
