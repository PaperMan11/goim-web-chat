<script setup lang="ts">
// 群信息页：展示群资料与群成员，群主/管理员可修改群资料。

import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import Avatar from '@/components/common/Avatar.vue';
import EmptyState from '@/components/common/EmptyState.vue';
import { useAuthStore } from '@/stores/auth';
import { useGroupsStore } from '@/stores/groups';
import { useProfilesStore } from '@/stores/profiles';
import { errorMessage } from '@/utils/error';
import { formatDateTime } from '@/utils/time';

const route = useRoute();
const router = useRouter();
const groups = useGroupsStore();
const auth = useAuthStore();
const profiles = useProfilesStore();

const groupID = computed(() => String(route.params.groupId ?? ''));

const ROLE_LABEL: Record<number, string> = { 100: '群主', 60: '管理员', 20: '成员' };

const isOwner = computed(
  () => Boolean(groups.detail) && groups.detail?.ownerUserID === auth.userId,
);
const myRole = computed(
  () => groups.members.find((member) => member.userId === auth.userId)?.roleLevel ?? 0,
);
const canEdit = computed(() => isOwner.value || myRole.value >= 60);

// ———— 编辑群资料 ————
const editing = ref(false);
const form = reactive({ groupName: '', introduction: '', notification: '' });
const saveError = ref('');

function startEdit(): void {
  const detail = groups.detail;
  if (!detail) return;
  form.groupName = detail.groupName;
  form.introduction = detail.introduction ?? '';
  form.notification = detail.notification ?? '';
  saveError.value = '';
  editing.value = true;
}

function cancelEdit(): void {
  editing.value = false;
  saveError.value = '';
}

async function save(): Promise<void> {
  if (!form.groupName.trim() || groups.saving) return;
  saveError.value = '';
  try {
    await groups.updateGroupInfo(groupID.value, {
      groupName: form.groupName,
      introduction: form.introduction,
      notification: form.notification,
    });
    editing.value = false;
  } catch (err) {
    saveError.value = errorMessage(err);
  }
}

// ———— 成员列表 ————
const keyword = ref('');
const page = ref(1);
const hasMore = computed(() => groups.members.length < groups.memberTotal);

async function search(): Promise<void> {
  page.value = 1;
  await groups.loadGroupMembers(groupID.value, 1, keyword.value.trim());
}

async function loadMore(): Promise<void> {
  page.value += 1;
  await groups.loadGroupMembers(groupID.value, page.value, keyword.value.trim());
}

function roleLabel(roleLevel: number): string {
  return ROLE_LABEL[roleLevel] ?? '';
}

function backToChat(): void {
  void router.push({
    name: 'chat-conversation',
    params: { conversationID: groups.groupConversationIDFor(groupID.value) },
  });
}

function openProfile(userId: string): void {
  if (!userId || userId === auth.userId) return;
  void router.push({ name: 'user-profile', params: { userId } });
}

onMounted(async () => {
  if (!groupID.value) return;
  await groups.loadGroupDetail(groupID.value);
  await groups.loadGroupMembers(groupID.value, 1);
});

// 每次成员列表变更（首次加载 / 搜索 / 加载更多）都按需 ensure 用户资料
watch(
  () => groups.members.map((m) => m.userId).join(','),
  async () => {
    const ids = groups.members.map((m) => m.userId).filter(Boolean);
    if (ids.length) await profiles.ensureProfiles(ids);
  },
);

onBeforeUnmount(() => {
  groups.clearGroupDetail();
});
</script>

<template>
  <div
    class="flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-white ring-1 ring-slate-200"
  >
    <header class="flex items-center gap-3 border-b border-slate-200 px-4 py-2.5">
      <button
        type="button"
        class="text-xs text-slate-400 hover:text-slate-700"
        @click="backToChat"
      >
        返回
      </button>
      <h2 class="text-sm font-semibold text-slate-800">群信息</h2>
      <button
        v-if="canEdit && !editing && groups.detail"
        type="button"
        class="ml-auto rounded border border-slate-200 px-3 py-1 text-xs text-slate-600 hover:bg-slate-50"
        @click="startEdit"
      >
        编辑群资料
      </button>
    </header>

    <main class="min-h-0 flex-1 overflow-y-auto p-4">
      <p v-if="saveError || groups.detailError" class="mb-3 text-xs text-red-500">
        {{ saveError || groups.detailError }}
      </p>

      <!-- 概览 -->
      <section class="mb-5 flex items-center gap-4">
        <Avatar
          size="lg"
          :src="groups.detail?.faceURL || groups.groupFaceOf(groupID)"
          :name="groups.detail?.groupName || groups.groupNameOf(groupID) || groupID"
        />
        <div class="min-w-0">
          <h3 class="truncate text-base font-semibold text-slate-800">
            {{ groups.detail?.groupName || groups.groupNameOf(groupID) || groupID }}
          </h3>
          <p class="mt-0.5 text-xs text-slate-400">
            {{ groups.detail?.memberCount ?? groups.memberTotal }} 位成员
            <span v-if="groups.detail?.createTime">
              · 创建于 {{ formatDateTime(groups.detail.createTime) }}
            </span>
          </p>
        </div>
      </section>

      <!-- 编辑表单 -->
      <section v-if="editing" class="mb-5 space-y-3 rounded-lg bg-slate-50 p-3">
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">群名称</span>
          <input
            v-model="form.groupName"
            maxlength="64"
            class="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-blue-400"
          />
        </label>
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">群简介</span>
          <textarea
            v-model="form.introduction"
            rows="2"
            maxlength="255"
            class="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-400"
          />
        </label>
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">群公告</span>
          <textarea
            v-model="form.notification"
            rows="3"
            maxlength="500"
            class="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-400"
          />
        </label>
        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="rounded border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 hover:bg-slate-100"
            @click="cancelEdit"
          >
            取消
          </button>
          <button
            type="button"
            class="rounded bg-blue-600 px-3 py-1 text-xs text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="!form.groupName.trim() || groups.saving"
            @click="save"
          >
            {{ groups.saving ? '保存中…' : '保存' }}
          </button>
        </div>
      </section>

      <!-- 详情 -->
      <section v-else class="mb-5 space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
        <div class="flex gap-2">
          <span class="w-16 shrink-0 text-xs text-slate-400">群主</span>
          <span class="min-w-0 truncate text-slate-700">
            {{ groups.detail?.ownerUserID || '—' }}
          </span>
        </div>
        <div class="flex gap-2">
          <span class="w-16 shrink-0 text-xs text-slate-400">群简介</span>
          <span class="min-w-0 whitespace-pre-wrap text-slate-700">
            {{ groups.detail?.introduction || '暂无' }}
          </span>
        </div>
        <div class="flex gap-2">
          <span class="w-16 shrink-0 text-xs text-slate-400">群公告</span>
          <span class="min-w-0 whitespace-pre-wrap text-slate-700">
            {{ groups.detail?.notification || '暂无' }}
          </span>
        </div>
      </section>

      <!-- 成员列表 -->
      <section>
        <div class="mb-2 flex items-center justify-between">
          <h3 class="text-xs font-medium text-slate-500">
            群成员（{{ groups.memberTotal }}）
          </h3>
          <div class="flex items-center gap-1">
            <input
              v-model="keyword"
              placeholder="搜索成员"
              class="h-7 w-40 rounded border border-slate-200 px-2 text-xs outline-none focus:border-blue-400"
              @keyup.enter="search"
            />
            <button
              type="button"
              class="h-7 rounded border border-slate-200 px-2 text-xs text-slate-600 hover:bg-slate-50"
              @click="search"
            >
              搜索
            </button>
          </div>
        </div>

        <p v-if="groups.memberError" class="py-3 text-xs text-red-500">
          {{ groups.memberError }}
        </p>
        <EmptyState
          v-else-if="!groups.members.length"
          :title="groups.memberLoading ? '读取中…' : '暂无成员'"
          desc="群成员会显示在这里"
        />
        <ul
          v-else
          class="divide-y divide-slate-100 overflow-hidden rounded-lg ring-1 ring-slate-200"
        >
          <li
            v-for="member in groups.members"
            :key="member.userId"
            class="flex items-center gap-3 px-3 py-2.5 hover:bg-slate-50"
          >
            <button type="button" class="shrink-0" @click="openProfile(member.userId)">
              <Avatar
                size="sm"
                :src="profiles.avatarOf(member.userId) || member.faceURL"
                :name="profiles.nicknameOf(member.userId, member.nickname) || member.userId"
              />
            </button>
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm text-slate-800">
                {{ profiles.nicknameOf(member.userId, member.nickname) || member.userId }}
              </p>
              <p class="truncate text-xs text-slate-400">{{ member.userId }}</p>
            </div>
            <span
              v-if="roleLabel(member.roleLevel)"
              class="shrink-0 rounded px-1.5 py-0.5 text-[11px]"
              :class="
                member.roleLevel >= 60
                  ? 'bg-amber-50 text-amber-600'
                  : 'bg-slate-100 text-slate-500'
              "
            >
              {{ roleLabel(member.roleLevel) }}
            </span>
          </li>
        </ul>

        <div v-if="hasMore" class="mt-2 text-center">
          <button
            type="button"
            class="text-xs text-blue-600 hover:underline disabled:opacity-50"
            :disabled="groups.memberLoading"
            @click="loadMore"
          >
            {{ groups.memberLoading ? '加载中…' : '加载更多' }}
          </button>
        </div>
      </section>
    </main>
  </div>
</template>
