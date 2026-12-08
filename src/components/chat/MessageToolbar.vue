<script lang="ts">
// 气泡悬浮功能箱的操作项：key 与下方图标分支对应，新增操作需补一个图标分支
export interface ToolbarAction {
  key: string;
  label: string;
  danger?: boolean;
}
</script>

<script setup lang="ts">
import { computed, ref } from 'vue';

// 气泡悬浮功能箱（参考钉钉）：最多 3 个图标，超出的操作收进「更多」菜单。
// 显示时机由父级控制——父级容器需带 .group 类，本组件根元素依赖 group-hover 显隐；
// 鼠标离开父级气泡区域时，父级需调用 close() 收起「更多」菜单。
const props = defineProps<{
  // 已按可见性过滤的操作集合，顺序即展示顺序，危险操作（danger）靠后
  actions: ToolbarAction[];
  // 弹出位置：left = 气泡左侧（自己的消息），right = 气泡右侧
  placement: 'left' | 'right';
}>();

const emit = defineEmits<{ action: [key: string] }>();

const MAX_TOOLBAR_ICONS = 3;
const hasOverflow = computed(() => props.actions.length > MAX_TOOLBAR_ICONS);
// 有溢出时最后一位让给「更多」，直出图标少一个
const toolbarActions = computed(() =>
  hasOverflow.value ? props.actions.slice(0, MAX_TOOLBAR_ICONS - 1) : props.actions,
);
const overflowActions = computed(() => props.actions.slice(MAX_TOOLBAR_ICONS - 1));

const moreOpen = ref(false);

function runAction(key: string): void {
  moreOpen.value = false;
  emit('action', key);
}

function close(): void {
  moreOpen.value = false;
}

defineExpose({ close });
</script>

<template>
  <!-- 外层 wrapper：透明桥接层，底边与气泡底边对齐（bottom-0），padding 覆盖
       气泡与工具条之间的视觉间隙，鼠标从气泡滑向工具条时 hover 不断桥；
       显隐由父级 .group-hover 控制 -->
  <div
    class="pointer-events-none absolute bottom-0 z-10 p-1.5 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100"
    :class="placement === 'left' ? 'right-full' : 'left-full'"
  >
    <div class="flex items-center rounded-lg bg-white p-0.5 shadow-md ring-1 ring-slate-200">
      <button
        v-for="action in toolbarActions"
        :key="action.key"
        type="button"
        class="rounded-md p-1 text-slate-500 hover:bg-slate-100"
        :class="action.danger ? 'hover:bg-red-50 hover:text-red-500' : 'hover:text-blue-600'"
        :title="action.label"
        @click.stop="runAction(action.key)"
      >
        <svg
          v-if="action.key === 'quote'"
          class="h-3 w-3"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M10 11H6.5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1H9a1 1 0 0 1 1 1V14a3.5 3.5 0 0 1-3.5 3.5" />
          <path d="M19 11h-3.5a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1H18a1 1 0 0 1 1 1V14a3.5 3.5 0 0 1-3.5 3.5" />
        </svg>
        <svg
          v-else-if="action.key === 'revoke'"
          class="h-3 w-3"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
          <path d="M3 3v5h5" />
        </svg>
        <svg
          v-else-if="action.key === 'delete'"
          class="h-3 w-3"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M3 6h18" />
          <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
          <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          <line x1="10" y1="11" x2="10" y2="17" />
          <line x1="14" y1="11" x2="14" y2="17" />
        </svg>
        <span v-else class="text-[11px]">{{ action.label }}</span>
      </button>
      <div v-if="overflowActions.length" class="relative">
        <button
          type="button"
          class="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-blue-600"
          title="更多"
          @click.stop="moreOpen = !moreOpen"
        >
          <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="5" cy="12" r="1.6" />
            <circle cx="12" cy="12" r="1.6" />
            <circle cx="19" cy="12" r="1.6" />
          </svg>
        </button>
        <div
          v-if="moreOpen"
          class="absolute left-1/2 top-full z-20 mt-1 min-w-20 -translate-x-1/2 rounded-lg bg-white py-1 shadow-lg ring-1 ring-slate-200"
        >
          <button
            v-for="action in overflowActions"
            :key="action.key"
            type="button"
            class="block w-full whitespace-nowrap px-3 py-1.5 text-left text-xs text-slate-600 hover:bg-slate-50"
            :class="action.danger ? 'hover:text-red-500' : 'hover:text-blue-600'"
            @click.stop="runAction(action.key)"
          >
            {{ action.label }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
