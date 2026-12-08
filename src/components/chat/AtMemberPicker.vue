<script lang="ts">
// @ 成员选择项：AtAllTag 为「所有人」的固定标记（对齐协议 AtAllTag）
export interface AtMemberItem {
  userID: string;
  nickname: string;
}
</script>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { AtAllTag } from '@goim/web-sdk';

// 群聊 @ 成员选择浮层（纯展示）：列表与键盘选中项由 Composer 维护——
// Composer 持有 textarea 焦点与 ↑↓/Enter/Escape 导航，本组件只渲染与上报点击。
const props = defineProps<{
  items: AtMemberItem[];
  activeIndex: number;
}>();

const emit = defineEmits<{ select: [item: AtMemberItem] }>();

const listRef = ref<HTMLElement>();

// 键盘选中项滚动到可见范围
watch(
  () => props.activeIndex,
  () => {
    void nextTick(() => {
      const list = listRef.value;
      const active = list?.children[props.activeIndex] as HTMLElement | undefined;
      active?.scrollIntoView({ block: 'nearest' });
    });
  },
);
</script>

<template>
  <!-- 输入框上方浮层：白底阴影列表，「所有人」固定在首位 -->
  <div
    class="absolute bottom-full left-0 z-20 mb-1.5 w-56 overflow-hidden rounded-lg bg-white shadow-lg ring-1 ring-slate-200"
  >
    <div ref="listRef" class="max-h-48 overflow-y-auto py-1">
      <button
        v-for="(item, i) in items"
        :key="item.userID"
        type="button"
        class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm"
        :class="i === activeIndex ? 'bg-slate-100' : 'hover:bg-slate-50'"
        @mousedown.prevent
        @click.stop="emit('select', item)"
      >
        <span
          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px]"
          :class="item.userID === AtAllTag ? 'bg-amber-100 text-amber-600' : 'bg-slate-200 text-slate-600'"
        >
          {{ item.userID === AtAllTag ? '@' : item.nickname.slice(0, 1) || '?' }}
        </span>
        <span class="min-w-0 flex-1 truncate text-slate-700">{{ item.nickname }}</span>
        <span v-if="i === activeIndex" class="shrink-0 text-[11px] text-slate-400">Enter</span>
      </button>
    </div>
  </div>
</template>
