<script setup lang="ts">
// 引用消息预览：在气泡内部（variant=bubble）或输入框上方 chip（variant=chip）都用同一份渲染逻辑。
// 组件只关心"显示发送者 + 摘要 / [已撤回]"，主题色、尺寸、是否可关闭由 variant / closable 控制。
// 摘要 text 为空字符串时降级为「[空消息]」，revoked=true 时固定显示「[已撤回]」。

defineProps<{
  /** 被引用消息的发送者昵称 */
  senderName: string;
  /** 被引用消息的摘要文本（text / [图片] / [文件] 等） */
  text: string;
  /** 被引用消息是否已撤回——true 时固定显示「[已撤回]」 */
  revoked?: boolean;
  /** 气泡内嵌样式（消息气泡内） vs 输入框上方 chip 样式 */
  variant?: 'bubble' | 'chip';
  /** bubble 场景生效：是否为自己发出的消息，影响主题色 */
  mine?: boolean;
  /** chip 场景生效：是否显示取消引用按钮 */
  closable?: boolean;
}>();

defineEmits<{
  close: [];
}>();
</script>

<template>
  <!-- 气泡内嵌：与消息气泡同主题（自己蓝半透明 / 对方灰底），两行结构 -->
  <div
    v-if="variant === 'bubble'"
    class="mb-1.5 rounded-md px-2 py-1 text-[12px] leading-tight"
    :class="mine ? 'bg-blue-500/40 text-blue-50' : 'bg-slate-100 text-slate-600'"
  >
    <div class="mb-0.5 truncate font-medium">
      {{ senderName }}
    </div>
    <div class="truncate text-[11px] opacity-80">
      {{ revoked ? '[已撤回]' : text || '[空消息]' }}
    </div>
  </div>

  <!-- 输入框上方 chip：白底边框 + 左侧引号图标，单行，可带取消按钮 -->
  <div
    v-else
    class="mb-1 flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600"
  >
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="shrink-0 text-blue-500"
    >
      <path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V21z" />
      <path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3z" />
    </svg>
    <span class="shrink-0 font-medium text-slate-700">{{ senderName }}</span>
    <span class="min-w-0 flex-1 truncate opacity-80">
      {{ revoked ? '[已撤回]' : text || '[空消息]' }}
    </span>
    <button
      v-if="closable"
      type="button"
      class="shrink-0 rounded px-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
      title="取消引用"
      @click="$emit('close')"
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
    </button>
  </div>
</template>
