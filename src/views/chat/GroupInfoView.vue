<script setup lang="ts">
// 群信息页：展示群资料与群成员，群主/管理员可修改群资料。

import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NeedVerification } from '@goim/web-sdk';

import Avatar from '@/components/common/Avatar.vue';
import EmptyState from '@/components/common/EmptyState.vue';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useContactsStore } from '@/stores/contacts';
import { useGroupsStore } from '@/stores/groups';
import { useProfilesStore } from '@/stores/profiles';
import { errorMessage } from '@/utils/error';
import { formatDateTime } from '@/utils/time';

const route = useRoute();
const router = useRouter();
const chat = useChatStore();
const groups = useGroupsStore();
const auth = useAuthStore();
const profiles = useProfilesStore();
const contacts = useContactsStore();

const groupID = computed(() => String(route.params.groupId ?? ''));

const ROLE_LABEL: Record<number, string> = { 100: '群主', 60: '管理员', 20: '成员' };

const isOwner = computed(
  () => Boolean(groups.detail) && groups.detail?.ownerUserID === auth.userId,
);
// 是否为群成员：以 SDK 会话 groupStatus 为准；退出 / 被移出后会话仍保留但为只读状态，
// 页面照常展示群资料，只提供「加入群聊」入口
const isMember = computed(() => groups.isJoinedGroup(groupID.value));
const myRole = computed(
  () => groups.members.find((member) => member.userId === auth.userId)?.roleLevel ?? 0,
);
const canEdit = computed(() => isOwner.value || myRole.value >= 60);

// ———— 编辑群资料 ————
const editing = ref(false);
const form = reactive({
  groupName: '',
  introduction: '',
  notification: '',
  needVerification: 0,
});
const saveError = ref('');

// 入群验证方式选项，对应 SDK NeedVerification
const VERIFICATION_OPTIONS = [
  { value: NeedVerification.ApplyNeedVerifyInviteDirect, label: '申请需验证，邀请直接入群' },
  { value: NeedVerification.AllNeedVerify, label: '所有人都需验证' },
  { value: NeedVerification.DirectJoin, label: '直接加入，无需验证' },
];

function startEdit(): void {
  const detail = groups.detail;
  if (!detail) return;
  form.groupName = detail.groupName;
  form.introduction = detail.introduction ?? '';
  form.notification = detail.notification ?? '';
  form.needVerification = detail.needVerification ?? 0;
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
      needVerification: form.needVerification,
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

// ———— 成员角色：仅群主可设置 / 取消管理员 ————
async function toggleAdmin(member: { userId: string; roleLevel: number }): Promise<void> {
  if (!isOwner.value || member.userId === auth.userId || member.roleLevel >= 100) return;
  try {
    await groups.setMemberAdmin(groupID.value, member.userId, member.roleLevel < 60);
  } catch {
    // 错误由 store 写入 memberError，页面顶部统一展示
  }
}

// ———— 禁言 ————
// 能否禁言该成员：群主可禁除群主外的所有人；管理员只能禁普通成员
function canMuteMember(member: { userId: string; roleLevel: number }): boolean {
  if (member.userId === auth.userId) return false;
  if (member.roleLevel >= 100) return false;
  if (isOwner.value) return true;
  // 管理员：仅可禁言普通成员
  return myRole.value >= 60 && member.roleLevel < 60;
}

const MUTE_DURATION_OPTIONS = [
  { label: '10 分钟', seconds: 600 },
  { label: '1 小时', seconds: 3600 },
  { label: '1 天', seconds: 86400 },
  { label: '7 天', seconds: 604800 },
];
const defaultMuteSeconds = MUTE_DURATION_OPTIONS[0].seconds;

async function muteMember(
  member: { userId: string; muteEndTime?: string },
  seconds: number,
): Promise<void> {
  try {
    await groups.muteMember(groupID.value, member.userId, seconds);
  } catch {
    // 错误由 store 写入 memberError
  }
}

// 成员是否仍在禁言中
function isMemberMuted(member: { muteEndTime?: string }): boolean {
  if (!member.muteEndTime) return false;
  return new Date(member.muteEndTime).getTime() > Date.now();
}

function muteEndTimeLabel(member: { muteEndTime?: string }): string {
  if (!member.muteEndTime) return '';
  const t = new Date(member.muteEndTime).getTime();
  const diff = t - Date.now();
  if (diff <= 0) return '';
  const hours = Math.floor(diff / 3600000);
  const mins = Math.floor((diff % 3600000) / 60000);
  if (hours > 0) return `禁言中（剩 ${hours}小时${mins}分）`;
  return `禁言中（剩 ${mins}分）`;
}

// 全员禁言：仅群主可操作
async function toggleGroupMute(): Promise<void> {
  if (!isOwner.value || groups.mutingGroup) return;
  try {
    if (groups.isGroupMuted) {
      await groups.cancelMuteGroup(groupID.value);
    } else {
      await groups.muteGroup(groupID.value);
    }
  } catch {
    // 错误由 store 写入 detailError
  }
}

// ———— 邀请成员入群（群成员可见）————
const showInvite = ref(false);
const inviteKeyword = ref('');
const inviteSelected = ref<string[]>([]);
const inviteReason = ref('');
const inviteError = ref('');

// 可选好友：排除已在群内（当前已加载的成员）的好友
const inviteableFriends = computed(() => {
  const memberIds = new Set(groups.members.map((m) => m.userId));
  const key = inviteKeyword.value.trim().toLowerCase();
  const list = contacts.friends.filter((f) => !memberIds.has(f.userId));
  if (!key) return list;
  return list.filter(
    (f) =>
      (f.remark || profiles.nicknameOf(f.userId, f.nickname)).toLowerCase().includes(key) ||
      f.userId.toLowerCase().includes(key),
  );
});

function friendName(friend: { userId: string; remark?: string; nickname?: string }): string {
  return friend.remark || profiles.nicknameOf(friend.userId, friend.nickname);
}

function isInviteSelected(userId: string): boolean {
  return inviteSelected.value.includes(userId);
}

function toggleInvite(userId: string): void {
  inviteSelected.value = isInviteSelected(userId)
    ? inviteSelected.value.filter((id) => id !== userId)
    : [...inviteSelected.value, userId];
}

function openInvite(): void {
  inviteSelected.value = [];
  inviteReason.value = '';
  inviteError.value = '';
  inviteKeyword.value = '';
  showInvite.value = true;
  if (!contacts.friends.length) void contacts.refreshFriends();
}

function closeInvite(): void {
  showInvite.value = false;
}

async function submitInvite(): Promise<void> {
  if (!inviteSelected.value.length || groups.inviting) return;
  inviteError.value = '';
  try {
    await groups.inviteMembers(groupID.value, inviteSelected.value, inviteReason.value);
    inviteSelected.value = [];
    inviteReason.value = '';
    page.value = 1;
    showInvite.value = false;
  } catch (err) {
    inviteError.value = errorMessage(err);
  }
}

// ———— 入群申请：仅群主 / 管理员可见 ————
const applicationLoaded = ref(false);
const applicationPage = ref(1);
const hasMoreApplications = computed(
  () => groups.applications.length < groups.applicationTotal,
);
// 已加载批次中的未处理数量，用于标题角标提示
const pendingApplications = computed(
  () => groups.applications.filter((item) => item.handleResult === 0).length,
);

async function loadApplications(): Promise<void> {
  applicationPage.value = 1;
  await groups.loadGroupApplications(groupID.value, 1);
}

async function loadMoreApplications(): Promise<void> {
  applicationPage.value += 1;
  await groups.loadGroupApplications(groupID.value, applicationPage.value);
}

// 角色依赖成员列表，加载完成后才知道是否有管理权限，因此用 watch 而不是 onMounted。
watch(canEdit, async (manage) => {
  if (!manage || applicationLoaded.value) return;
  applicationLoaded.value = true;
  await loadApplications();
});

async function handleApplication(
  application: { userId: string },
  approve: boolean,
): Promise<void> {
  try {
    await groups.handleGroupApplication(groupID.value, application.userId, approve);
    // 同意后 store 会重载成员第一页，这里同步页码避免「加载更多」跳页
    if (approve) page.value = 1;
  } catch {
    // 错误由 store 写入 applicationError，页面顶部统一展示
  }
}

watch(
  () => groups.applications.map((item) => item.userId).join(','),
  async () => {
    const ids = groups.applications.map((item) => item.userId).filter(Boolean);
    if (ids.length) await profiles.ensureProfiles(ids);
  },
);

// ———— 退出群聊 ————
const confirmLeave = ref(false);

async function doLeave(): Promise<void> {
  try {
    await groups.leaveGroup(groupID.value);
    confirmLeave.value = false;
    void router.push({ name: 'chat' });
  } catch {
    confirmLeave.value = false;
  }
}

// ———— 加入群聊（非群成员）————
const joinMsg = ref('');
const joinApplied = ref(false);
const joinError = ref('');

async function doJoin(): Promise<void> {
  if (groups.joiningID) return;
  joinError.value = '';
  try {
    await groups.joinGroup(groupID.value, joinMsg.value);
    joinMsg.value = '';
    // 需审批的群提交后仍不是成员，本地标记为已申请
    joinApplied.value = !groups.isJoinedGroup(groupID.value);
  } catch (err) {
    joinError.value = errorMessage(err);
  }
}

// 入群成功后（免审批直接入群 / 管理员通过申请）刷新成员视角
watch(isMember, async (member, wasMember) => {
  if (!member || wasMember) return;
  joinApplied.value = false;
  await groups.loadGroupDetail(groupID.value);
  page.value = 1;
  await groups.loadGroupMembers(groupID.value, 1, keyword.value.trim());
});

function backToChat(): void {
  // 非群成员没有可进入的群会话，直接回会话列表
  if (!isMember.value) {
    void router.push({ name: 'chat' });
    return;
  }
  void router.push({
    name: 'chat-conversation',
    params: { conversationID: groups.groupConversationIDFor(groupID.value) },
  });
}

function openProfile(userId: string): void {
  if (!userId || userId === auth.userId) return;
  void router.push({ name: 'user-profile', params: { userId } });
}

// 群文件页：群成员可浏览 / 上传 / 下载，删除权限由后端校验
function openGroupFiles(): void {
  if (!groupID.value) return;
  void router.push({ name: 'group-files', params: { groupId: groupID.value } });
}

onMounted(async () => {
  if (!groupID.value) return;
  // 成员身份以会话 Conversation.groupStatus 为准，直接打开群信息页时
  // 本地会话可能尚未载入内存，先读一次，避免把群成员误判为非成员。
  if (!chat.conversations.length) await chat.loadCachedConversations();
  // 本地群列表可能尚未同步，校准一次以兜底会话缺失时的成员判断
  if (!groups.joinedGroupIDs.length) await groups.refreshJoinedGroups();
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

// 邀请面板：好友列表变化时按需 ensure 资料
watch(
  () => contacts.friends.map((f) => f.userId).join(','),
  async () => {
    const ids = contacts.friends.map((f) => f.userId).filter(Boolean);
    if (ids.length) await profiles.ensureProfiles(ids);
  },
);

onBeforeUnmount(() => {
  groups.clearGroupDetail();
});
</script>

<template>
  <div
    class="relative flex h-full min-h-0 flex-col overflow-hidden rounded-lg bg-white ring-1 ring-slate-200"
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

      <!-- 全员禁言状态 / 开关（仅群主可操作） -->
      <section
        v-if="groups.detail && isMember"
        class="mb-4 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2.5"
      >
        <div class="flex items-center gap-2">
          <span
            class="rounded px-1.5 py-0.5 text-[11px]"
            :class="
              groups.isGroupMuted
                ? 'bg-red-50 text-red-600'
                : 'bg-slate-100 text-slate-500'
            "
          >
            {{ groups.isGroupMuted ? '全员禁言中' : '全员可发言' }}
          </span>
          <span class="text-xs text-slate-400">
            {{ groups.isGroupMuted ? '当前所有成员无法发送消息' : '当前成员均可正常发言' }}
          </span>
        </div>
        <button
          v-if="isOwner"
          type="button"
          class="rounded border px-2.5 py-1 text-xs disabled:cursor-not-allowed disabled:opacity-50"
          :class="
            groups.isGroupMuted
              ? 'border-red-200 bg-white text-red-600 hover:bg-red-50'
              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
          "
          :disabled="groups.mutingGroup"
          @click="toggleGroupMute"
        >
          {{ groups.mutingGroup ? '处理中…' : groups.isGroupMuted ? '解除禁言' : '全员禁言' }}
        </button>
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
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">入群验证方式</span>
          <select
            v-model.number="form.needVerification"
            class="h-9 w-full rounded-lg border border-slate-200 px-2 text-sm outline-none focus:border-blue-400"
          >
            <option
              v-for="option in VERIFICATION_OPTIONS"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
          <span class="mt-1 block text-[11px] text-slate-400">
            控制他人申请 / 被邀请入群时是否需要管理员审批
          </span>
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

      <!-- 群文件入口（群成员可见） -->
      <section v-if="isMember" class="mb-5">
        <button
          type="button"
          class="flex w-full items-center justify-between rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-100"
          @click="openGroupFiles"
        >
          <span>群文件</span>
          <span class="text-xs text-slate-400">查看 / 上传 ›</span>
        </button>
      </section>

      <!-- 入群申请（群主 / 管理员） -->
      <section v-if="canEdit" class="mb-5">
        <div class="mb-2 flex items-center justify-between">
          <h3 class="flex items-center gap-1.5 text-xs font-medium text-slate-500">
            入群申请（{{ groups.applicationTotal }}）
            <span
              v-if="pendingApplications"
              class="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-600"
            >
              {{ pendingApplications }} 待处理
            </span>
          </h3>
          <button
            type="button"
            class="h-7 rounded border border-slate-200 px-2 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            :disabled="groups.applicationLoading"
            @click="loadApplications"
          >
            {{ groups.applicationLoading ? '读取中…' : '刷新' }}
          </button>
        </div>

        <p v-if="groups.applicationError" class="py-3 text-xs text-red-500">
          {{ groups.applicationError }}
        </p>
        <EmptyState
          v-else-if="!groups.applications.length"
          :title="groups.applicationLoading ? '读取中…' : '暂无入群申请'"
          desc="他人申请加入该群时会显示在这里"
        />
        <ul
          v-else
          class="divide-y divide-slate-100 overflow-hidden rounded-lg ring-1 ring-slate-200"
        >
          <li
            v-for="application in groups.applications"
            :key="application.userId"
            class="flex items-center gap-3 px-3 py-2.5 hover:bg-slate-50"
          >
            <button type="button" class="shrink-0" @click="openProfile(application.userId)">
              <Avatar
                size="sm"
                :src="profiles.avatarOf(application.userId) || application.faceURL"
                :name="
                  profiles.nicknameOf(application.userId, application.nickname) ||
                  application.userId
                "
              />
            </button>
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm text-slate-800">
                {{
                  profiles.nicknameOf(application.userId, application.nickname) ||
                  application.userId
                }}
              </p>
              <p v-if="application.reqMsg" class="truncate text-xs text-slate-500">
                {{ application.reqMsg }}
              </p>
              <p class="truncate text-[11px] text-slate-400">
                {{ formatDateTime(application.reqTime) }}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <template v-if="application.handleResult === 0">
                <button
                  type="button"
                  class="rounded bg-blue-600 px-2 py-0.5 text-[11px] text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="groups.applicationHandlingID === application.userId"
                  @click="handleApplication(application, true)"
                >
                  同意
                </button>
                <button
                  type="button"
                  class="rounded border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="groups.applicationHandlingID === application.userId"
                  @click="handleApplication(application, false)"
                >
                  拒绝
                </button>
              </template>
              <span
                v-else
                class="rounded px-1.5 py-0.5 text-[11px]"
                :class="
                  application.handleResult === 1
                    ? 'bg-emerald-50 text-emerald-600'
                    : 'bg-slate-100 text-slate-500'
                "
              >
                {{ application.handleResult === 1 ? '已同意' : '已拒绝' }}
              </span>
            </div>
          </li>
        </ul>

        <div v-if="hasMoreApplications" class="mt-2 text-center">
          <button
            type="button"
            class="text-xs text-blue-600 hover:underline disabled:opacity-50"
            :disabled="groups.applicationLoading"
            @click="loadMoreApplications"
          >
            {{ groups.applicationLoading ? '加载中…' : '加载更多' }}
          </button>
        </div>
      </section>

      <!-- 成员列表 -->
      <section>
        <div class="mb-2 flex items-center justify-between">
          <h3 class="text-xs font-medium text-slate-500">
            群成员（{{ groups.memberTotal }}）
          </h3>
          <div class="flex items-center gap-1">
            <button
              v-if="isMember"
              type="button"
              class="h-7 rounded border border-slate-200 px-2 text-xs text-slate-600 hover:bg-slate-50"
              @click="openInvite"
            >
              邀请成员
            </button>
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
            <div class="flex shrink-0 items-center gap-2">
              <span
                v-if="roleLabel(member.roleLevel)"
                class="rounded px-1.5 py-0.5 text-[11px]"
                :class="
                  member.roleLevel >= 60
                    ? 'bg-amber-50 text-amber-600'
                    : 'bg-slate-100 text-slate-500'
                "
              >
                {{ roleLabel(member.roleLevel) }}
              </span>
              <span
                v-if="isMemberMuted(member)"
                class="rounded bg-red-50 px-1.5 py-0.5 text-[11px] text-red-600"
              >
                {{ muteEndTimeLabel(member) }}
              </span>
              <button
                v-if="isOwner && member.userId !== auth.userId && member.roleLevel < 100"
                type="button"
                class="rounded border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                :disabled="groups.roleUpdatingID === member.userId"
                @click="toggleAdmin(member)"
              >
                {{ member.roleLevel >= 60 ? '取消管理员' : '设为管理员' }}
              </button>
              <template v-if="canMuteMember(member)">
                <select
                  v-if="!isMemberMuted(member)"
                  class="h-6 rounded border border-slate-200 px-1 text-[11px] outline-none"
                  :value="defaultMuteSeconds"
                  @change="(e) => muteMember(member, Number((e.target as HTMLSelectElement).value))"
                >
                  <option v-for="opt in MUTE_DURATION_OPTIONS" :key="opt.seconds" :value="opt.seconds">
                    禁言 {{ opt.label }}
                  </option>
                </select>
                <button
                  v-else
                  type="button"
                  class="rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                  :disabled="groups.mutingMemberID === member.userId"
                  @click="muteMember(member, 0)"
                >
                  解除禁言
                </button>
              </template>
            </div>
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

      <!-- 非群成员：加入群聊 -->
      <section v-if="!isMember" class="mt-6 border-t border-slate-200 pt-4">
        <template v-if="joinApplied">
          <span class="rounded bg-slate-200 px-2 py-0.5 text-xs text-slate-500">
            入群申请已发送，等待管理员通过
          </span>
        </template>
        <template v-else>
          <div class="flex flex-wrap items-center gap-2">
            <input
              v-model="joinMsg"
              maxlength="255"
              placeholder="申请信息（可选）"
              class="h-8 min-w-0 flex-1 rounded border border-slate-200 px-2 text-xs outline-none focus:border-green-400 sm:flex-none sm:w-56"
            />
            <button
              type="button"
              class="rounded bg-green-600 px-3 py-1.5 text-xs text-white hover:bg-green-500 disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="Boolean(groups.joiningID)"
              @click="doJoin"
            >
              {{ groups.joiningID ? '申请中…' : '加入群聊' }}
            </button>
          </div>
          <p v-if="groups.detail?.joinApproval" class="mt-1 text-xs text-slate-400">
            该群开启了入群验证，提交申请后需管理员通过
          </p>
        </template>
        <p v-if="joinError" class="mt-1 text-xs text-red-500">{{ joinError }}</p>
      </section>

      <!-- 退出群聊 -->
      <section v-else class="mt-6 border-t border-slate-200 pt-4">
        <template v-if="!confirmLeave">
          <button
            type="button"
            class="rounded border border-red-200 bg-white px-3 py-1.5 text-xs text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isOwner || groups.leaving"
            @click="confirmLeave = true"
          >
            退出群聊
          </button>
          <p v-if="isOwner" class="mt-1 text-xs text-slate-400">群主需先转让群主后才能退出</p>
        </template>
        <div v-else class="flex items-center gap-2">
          <span class="text-xs text-slate-500">确认退出该群？</span>
          <button
            type="button"
            class="rounded bg-red-600 px-3 py-1 text-xs text-white hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="groups.leaving"
            @click="doLeave"
          >
            {{ groups.leaving ? '退出中…' : '确认退出' }}
          </button>
          <button
            type="button"
            class="rounded border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 hover:bg-slate-100"
            @click="confirmLeave = false"
          >
            取消
          </button>
        </div>
      </section>
    </main>

    <!-- 邀请成员面板 -->
    <div
      v-if="showInvite"
      class="absolute inset-0 z-20 flex flex-col rounded-lg bg-white ring-1 ring-slate-200"
    >
      <header class="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-2.5">
        <h2 class="text-sm font-semibold text-slate-800">邀请成员入群</h2>
        <div class="flex items-center gap-3">
          <span class="text-xs text-slate-400">已选 {{ inviteSelected.length }} 人</span>
          <button
            type="button"
            class="text-xs text-slate-400 hover:text-slate-700"
            @click="closeInvite"
          >
            关闭
          </button>
        </div>
      </header>

      <main class="min-h-0 flex-1 overflow-y-auto p-4">
        <p v-if="inviteError" class="mb-3 text-xs text-red-500">{{ inviteError }}</p>

        <label class="mb-3 block">
          <span class="mb-1 block text-xs font-medium text-slate-500">邀请留言（可选）</span>
          <input
            v-model="inviteReason"
            maxlength="120"
            placeholder="想和大家说点什么"
            class="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-blue-400"
          />
        </label>

        <div class="mb-2 flex items-center justify-between">
          <h3 class="text-xs font-medium text-slate-500">
            选择好友（{{ inviteableFriends.length }}）
          </h3>
          <input
            v-model="inviteKeyword"
            placeholder="搜索好友"
            class="h-7 w-40 rounded border border-slate-200 px-2 text-xs outline-none focus:border-blue-400"
          />
        </div>

        <EmptyState
          v-if="contacts.friendsLoading && !contacts.friends.length"
          title="读取中…"
          desc="正在加载好友列表"
        />
        <EmptyState
          v-else-if="!contacts.friends.length"
          title="暂无好友"
          desc="先添加好友后才能邀请入群"
        />
        <EmptyState v-else-if="!inviteableFriends.length" title="无可邀请好友" desc="好友均已在群内" />
        <ul
          v-else
          class="divide-y divide-slate-100 overflow-hidden rounded-lg bg-white ring-1 ring-slate-200"
        >
          <li
            v-for="friend in inviteableFriends"
            :key="friend.userId"
            class="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-slate-50"
            @click="toggleInvite(friend.userId)"
          >
            <input
              type="checkbox"
              class="h-4 w-4 shrink-0 accent-blue-600"
              :checked="isInviteSelected(friend.userId)"
              @click.stop
              @change="toggleInvite(friend.userId)"
            />
            <Avatar
              size="sm"
              :src="profiles.avatarOf(friend.userId) || friend.avatarUrl"
              :name="friendName(friend)"
            />
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm text-slate-800">{{ friendName(friend) }}</p>
              <p class="truncate text-xs text-slate-400">{{ friend.userId }}</p>
            </div>
          </li>
        </ul>
      </main>

      <footer class="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-2.5">
        <button
          type="button"
          class="rounded border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
          @click="closeInvite"
        >
          取消
        </button>
        <button
          type="button"
          class="rounded bg-blue-600 px-4 py-1.5 text-xs text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!inviteSelected.length || groups.inviting"
          @click="submitInvite"
        >
          {{ groups.inviting ? '邀请中…' : `邀请（${inviteSelected.length}）` }}
        </button>
      </footer>
    </div>
  </div>
</template>
