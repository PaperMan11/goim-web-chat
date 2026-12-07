// 群域 store：已加入群的本地投影，用于判定是否为群成员（能否发送群消息）。

import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { buildGroupConversationID, ConversationGroupStatus, GroupStatus } from '@goim/web-sdk';

import { useChatStore } from '@/stores/chat';

import {
  cancelMuteGroup as cancelMuteGroupRequest,
  cancelMuteGroupMember as cancelMuteGroupMemberRequest,
  createGroup as createGroupRequest,
  getGroupDetail,
  handleGroupApplication as handleGroupApplicationRequest,
  inviteGroupMembers as inviteGroupMembersRequest,
  listGroupApplications,
  listGroupMemberPage,
  listLocalGroups,
  muteGroup as muteGroupRequest,
  muteGroupMember as muteGroupMemberRequest,
  quitGroup,
  requestJoinGroup,
  setGroupMemberAdmin,
  updateGroupInfo as updateGroupInfoRequest,
  type LocalGroupBrief,
} from '@/services/chat/groups';
import type {
  GroupApplicationView,
  GroupMemberView,
  GroupUpdateRequest,
  GroupView,
} from '@/api/group/group';
import { errorMessage } from '@/utils/error';

export interface CreateGroupInput {
  groupName: string;
  memberUserIDs: string[];
  introduction?: string;
}

// 群资料编辑入参：只暴露常用可编辑字段
export interface GroupEditInput {
  groupName?: string;
  introduction?: string;
  notification?: string;
  // 入群验证方式：0 申请需验证/邀请直接入；1 全部需验证；2 直接加入
  needVerification?: number;
}

export const useGroupsStore = defineStore('groups', () => {
  // 已加入群的 groupID 列表，由 SDK 群同步与成员变更事件驱动刷新。
  const joinedGroupIDs = ref<string[]>([]);
  // 群资料投影（名称/头像）：会话列表与联系人页展示群名时使用。
  // SDK 本地 Conversation 的 msgInfo 可能不带 groupName，需以群投影为准。
  const groupProfiles = ref<Record<string, LocalGroupBrief>>({});
  const loading = ref(false);
  const error = ref('');
  // 正在提交入群申请的群 ID，防重复提交
  const joiningID = ref('');
  // 正在创建群聊
  const creating = ref(false);

  // —— 群信息页：详情 + 成员列表 ——
  const detail = ref<GroupView | null>(null);
  const detailLoading = ref(false);
  const detailError = ref('');
  const members = ref<GroupMemberView[]>([]);
  const memberTotal = ref(0);
  const memberLoading = ref(false);
  const memberError = ref('');
  const memberKeyword = ref('');
  const saving = ref(false);
  // 正在调整角色的成员 userID，防重复提交并做行内 loading
  const roleUpdatingID = ref('');
  // —— 群信息页：入群申请（群主/管理员）——
  const applications = ref<GroupApplicationView[]>([]);
  const applicationTotal = ref(0);
  const applicationLoading = ref(false);
  const applicationError = ref('');
  // 正在处理申请的申请人 userID，防重复提交
  const applicationHandlingID = ref('');
  // 正在退出群聊
  const leaving = ref(false);
  // 正在邀请成员入群
  const inviting = ref(false);
  // 当前用户在各群的禁言截止时间（毫秒），由成员禁言通知驱动更新。
  // 用于发送权限判断，避免为每个群重读成员列表。
  const myMuteEndTimeByGroup = ref<Record<string, number>>({});

  let loadSeq = 0;
  let detailSeq = 0;
  let memberSeq = 0;
  let applicationSeq = 0;

  async function refreshJoinedGroups(): Promise<void> {
    const seq = ++loadSeq;
    loading.value = true;
    error.value = '';
    try {
      const list = await listLocalGroups();
      if (seq === loadSeq) {
        joinedGroupIDs.value = list.map((group) => group.groupID);
        // 合并而非覆盖：保留 createGroup 乐观写入、SDK 尚未同步到的群资料
        const next: Record<string, LocalGroupBrief> = { ...groupProfiles.value };
        for (const group of list) next[group.groupID] = group;
        groupProfiles.value = next;
      }
    } catch (err) {
      if (seq === loadSeq) error.value = errorMessage(err);
    } finally {
      if (seq === loadSeq) loading.value = false;
    }
  }

  // 提交入群申请：成员身份完全由 SDK 事件驱动（GroupListSynced / MemberEnter /
  // GroupApplicationAccepted → groups-changed；免审批入群由服务端复位群会话 groupStatus）。
  // 不能拿 refreshJoinedGroups 的结果乐观置为在群：退群后本地群投影要等后续群同步
  // 才会删除（退群者本人收不到 MemberQuit，本地群列表仍是旧值），需审批的群会被
  // 误判为已入群，把「申请已发送」提示吞掉。
  async function joinGroup(groupID: string, message: string): Promise<void> {
    if (joiningID.value) return;
    joiningID.value = groupID;
    try {
      await requestJoinGroup(groupID, message);
    } finally {
      joiningID.value = '';
    }
  }

  // 是否在群：以 SDK 会话 Conversation.groupStatus 为准——退群/被移出后本地群投影会被
  // 删除，只有会话仍保留只读状态，投影无法区分「从未加入」与「已退出」。
  // 本地尚无该群会话（如刚建群、会话尚未载入）时回退本地群投影。
  function isJoinedGroup(groupID: string): boolean {
    if (!groupID) return false;
    const status = useChatStore().groupStatusOf(groupID);
    if (status !== undefined) {
      return (
        status !== ConversationGroupStatus.Quit &&
        status !== ConversationGroupStatus.Dismissed
      );
    }
    return joinedGroupIDs.value.includes(groupID);
  }

  // 创建群聊：成功后乐观把新群计入已加入（创建者必然是群成员），
  // 后续 groups-changed 事件会用 SDK 本地投影校准，避免跳转后瞬间被判为"非群成员"。
  async function createGroup(input: CreateGroupInput): Promise<string> {
    if (creating.value) throw new Error('正在创建群聊，请稍候');
    creating.value = true;
    error.value = '';
    try {
      const view = await createGroupRequest({
        groupName: input.groupName.trim(),
        memberUserIDs: input.memberUserIDs,
        introduction: input.introduction?.trim() || undefined,
      });
      if (view.groupId && !joinedGroupIDs.value.includes(view.groupId)) {
        joinedGroupIDs.value = [...joinedGroupIDs.value, view.groupId];
      }
      // 乐观写入群资料，跳转到群会话后标题立即显示群名而非群 ID
      if (view.groupId) {
        groupProfiles.value = {
          ...groupProfiles.value,
          [view.groupId]: {
            groupID: view.groupId,
            groupName: view.groupName ?? input.groupName.trim(),
            faceURL: view.faceURL ?? '',
            memberCount: view.memberCount ?? input.memberUserIDs.length + 1,
            status: 0,
          },
        };
      }
      return view.groupId;
    } catch (err) {
      error.value = errorMessage(err);
      throw err;
    } finally {
      creating.value = false;
    }
  }

  // 群会话 ID（g_<groupID>）：视图层不直接引 SDK，统一经 store 取。
  function groupConversationIDFor(groupID: string): string {
    return buildGroupConversationID(groupID);
  }

  // ———— 群信息页 ————

  async function loadGroupDetail(groupID: string): Promise<void> {
    const seq = ++detailSeq;
    detailLoading.value = true;
    detailError.value = '';
    try {
      const view = await getGroupDetail(groupID);
      if (seq === detailSeq) detail.value = view;
    } catch (err) {
      if (seq === detailSeq) detailError.value = errorMessage(err);
    } finally {
      if (seq === detailSeq) detailLoading.value = false;
    }
  }

  // 成员分页：page=1 覆盖，后续页追加。群成员读 SDK 本地投影，非群成员（退出后被踢等）走 biz。
  async function loadGroupMembers(
    groupID: string,
    page = 1,
    keyword = '',
  ): Promise<void> {
    const seq = ++memberSeq;
    memberLoading.value = true;
    memberError.value = '';
    if (page === 1) memberKeyword.value = keyword;
    try {
      const result = await listGroupMemberPage(
        groupID,
        page,
        30,
        keyword,
        isJoinedGroup(groupID),
      );
      if (seq === memberSeq) {
        members.value = page === 1 ? result.items : [...members.value, ...result.items];
        memberTotal.value = result.total;
      }
    } catch (err) {
      if (seq === memberSeq) memberError.value = errorMessage(err);
    } finally {
      if (seq === memberSeq) memberLoading.value = false;
    }
  }

  // 修改群资料：成功后重读详情，并同步本地群投影名称，会话列表即时更新
  async function updateGroupInfo(groupID: string, input: GroupEditInput): Promise<void> {
    if (saving.value) return;
    saving.value = true;
    detailError.value = '';
    try {
      const req: GroupUpdateRequest = {
        groupName: input.groupName?.trim() || null,
        introduction: input.introduction?.trim() ?? null,
        notification: input.notification?.trim() ?? null,
        needVerification:
          input.needVerification === undefined ? null : input.needVerification,
      };
      await updateGroupInfoRequest(groupID, req);
      await loadGroupDetail(groupID);
      const name = req.groupName;
      const existing = groupProfiles.value[groupID];
      if (name && existing) {
        groupProfiles.value = {
          ...groupProfiles.value,
          [groupID]: { ...existing, groupName: name },
        };
      }
    } catch (err) {
      detailError.value = errorMessage(err);
      throw err;
    } finally {
      saving.value = false;
    }
  }

  // 设置 / 解除成员管理员：仅群主可操作，成功后本地更新该成员角色（不重载分页）
  async function setMemberAdmin(
    groupID: string,
    userID: string,
    isAdmin: boolean,
  ): Promise<void> {
    if (!groupID || !userID || roleUpdatingID.value) return;
    roleUpdatingID.value = userID;
    memberError.value = '';
    try {
      await setGroupMemberAdmin(groupID, userID, isAdmin);
      members.value = members.value.map((member) =>
        member.userId === userID
          ? { ...member, roleLevel: isAdmin ? 60 : 20 }
          : member,
      );
    } catch (err) {
      memberError.value = errorMessage(err);
      throw err;
    } finally {
      roleUpdatingID.value = '';
    }
  }

  // 邀请好友入群：提交后刷新成员列表（直接入群的会即时出现，需审批的走申请流）。
  async function inviteMembers(
    groupID: string,
    invitedUserIDs: string[],
    reason = '',
  ): Promise<void> {
    if (!groupID || !invitedUserIDs.length || inviting.value) return;
    inviting.value = true;
    memberError.value = '';
    try {
      await inviteGroupMembersRequest(groupID, invitedUserIDs, reason);
      // 服务端会推 MemberEnter / 群变更通知驱动本地刷新，这里主动重读一次避免延迟
      await loadGroupMembers(groupID, 1, memberKeyword.value);
    } catch (err) {
      memberError.value = errorMessage(err);
      throw err;
    } finally {
      inviting.value = false;
    }
  }

  // ———— 禁言：接口成功后先乐观改写内存状态（通知可能尚未到达），再由 SDK 事件校准 ————
  const mutingGroup = ref(false);

  // 直接改写群详情与本地群投影的 status，确保 isGroupMuted / 发送权限即时生效
  function setGroupStatusInMemory(groupID: string, status: number): void {
    if (detail.value && detail.value.groupId === groupID) {
      detail.value = { ...detail.value, status };
    }
    const profile = groupProfiles.value[groupID];
    if (profile) {
      groupProfiles.value = {
        ...groupProfiles.value,
        [groupID]: { ...profile, status },
      };
    }
  }

  // 更新当前用户在指定群的禁言截止时间（毫秒）；endTime 为空表示解禁。
  function setMyMuteEndTime(groupID: string, endTime: number | undefined): void {
    const next = { ...myMuteEndTimeByGroup.value };
    if (endTime === undefined || endTime <= 0) {
      delete next[groupID];
    } else {
      next[groupID] = endTime;
    }
    myMuteEndTimeByGroup.value = next;
  }

  // 全员禁言：成功后乐观置 status=MutedAll；后续 GroupMuted 通知会经
  // groups-changed 刷新本地投影，无需立即重读（通知未到时本地仍是旧值，会覆盖乐观值）。
  async function muteGroup(groupID: string): Promise<void> {
    if (!groupID || mutingGroup.value) return;
    mutingGroup.value = true;
    detailError.value = '';
    try {
      await muteGroupRequest(groupID);
      setGroupStatusInMemory(groupID, GroupStatus.MutedAll);
    } catch (err) {
      detailError.value = errorMessage(err);
      throw err;
    } finally {
      mutingGroup.value = false;
    }
  }

  async function cancelMuteGroup(groupID: string): Promise<void> {
    if (!groupID || mutingGroup.value) return;
    mutingGroup.value = true;
    detailError.value = '';
    try {
      await cancelMuteGroupRequest(groupID);
      setGroupStatusInMemory(groupID, GroupStatus.Normal);
    } catch (err) {
      detailError.value = errorMessage(err);
      throw err;
    } finally {
      mutingGroup.value = false;
    }
  }

  // 禁言 / 解除禁言单个成员；seconds 为禁言时长（秒），0 表示解除。
  // 成功后乐观更新成员 muteEndTime；通知到达后由 groups-changed 驱动重读成员列表。
  const mutingMemberID = ref('');
  async function muteMember(
    groupID: string,
    userID: string,
    mutedSeconds: number,
  ): Promise<void> {
    if (!groupID || !userID || mutingMemberID.value) return;
    mutingMemberID.value = userID;
    memberError.value = '';
    try {
      if (mutedSeconds > 0) {
        await muteGroupMemberRequest(groupID, userID, mutedSeconds);
      } else {
        await cancelMuteGroupMemberRequest(groupID, userID);
      }
      const muteEndTime =
        mutedSeconds > 0
          ? new Date(Date.now() + mutedSeconds * 1000).toISOString()
          : undefined;
      members.value = members.value.map((m) =>
        m.userId === userID ? { ...m, muteEndTime } : m,
      );
    } catch (err) {
      memberError.value = errorMessage(err);
      throw err;
    } finally {
      mutingMemberID.value = '';
    }
  }

  // 群是否全员禁言：依据群详情 status === GroupStatus.MutedAll（SDK 侧值为 3）
  const isGroupMuted = computed(
    () => (detail.value?.status ?? GroupStatus.Normal) === GroupStatus.MutedAll,
  );


  async function loadGroupApplications(groupID: string, page = 1): Promise<void> {
    const seq = ++applicationSeq;
    applicationLoading.value = true;
    applicationError.value = '';
    try {
      const result = await listGroupApplications(groupID, page, 30);
      if (seq === applicationSeq) {
        applications.value =
          page === 1 ? result.items : [...applications.value, ...result.items];
        applicationTotal.value = result.total;
      }
    } catch (err) {
      if (seq === applicationSeq) applicationError.value = errorMessage(err);
    } finally {
      if (seq === applicationSeq) applicationLoading.value = false;
    }
  }

  // 处理入群申请：先更新该条状态，同意时刷新成员列表让新成员即时可见。
  async function handleGroupApplication(
    groupID: string,
    userID: string,
    approve: boolean,
  ): Promise<void> {
    if (!groupID || !userID || applicationHandlingID.value) return;
    applicationHandlingID.value = userID;
    applicationError.value = '';
    try {
      await handleGroupApplicationRequest(groupID, userID, approve);
      applications.value = applications.value.map((item) =>
        item.userId === userID
          ? { ...item, handleResult: approve ? 1 : -1, handleTime: new Date().toISOString() }
          : item,
      );
      if (approve) await loadGroupMembers(groupID, 1, memberKeyword.value);
    } catch (err) {
      applicationError.value = errorMessage(err);
      throw err;
    } finally {
      applicationHandlingID.value = '';
    }
  }

  // 退出群聊：成功后从本地群投影移除并清空群信息页状态（路由由视图层负责）
  async function leaveGroup(groupID: string): Promise<void> {
    if (!groupID || leaving.value) return;
    leaving.value = true;
    detailError.value = '';
    try {
      await quitGroup(groupID);
      // 会话即时置为退群只读，避免服务端会话更新事件到达前仍被判定为在群
      useChatStore().setGroupStatus(groupID, ConversationGroupStatus.Quit);
      joinedGroupIDs.value = joinedGroupIDs.value.filter((id) => id !== groupID);
      const next = { ...groupProfiles.value };
      delete next[groupID];
      groupProfiles.value = next;
      clearGroupDetail();
    } catch (err) {
      detailError.value = errorMessage(err);
      throw err;
    } finally {
      leaving.value = false;
    }
  }

  function clearGroupDetail(): void {
    detail.value = null;
    detailError.value = '';
    members.value = [];
    memberTotal.value = 0;
    memberError.value = '';
    memberKeyword.value = '';
    applications.value = [];
    applicationTotal.value = 0;
    applicationError.value = '';
    applicationHandlingID.value = '';
    detailSeq += 1;
    memberSeq += 1;
    applicationSeq += 1;
  }

  // 群名称 / 群头像：优先取群投影，缺失时返回空串由调用方兜底。
  function groupNameOf(groupID: string | undefined): string {
    if (!groupID) return '';
    return groupProfiles.value[groupID]?.groupName || '';
  }

  function groupFaceOf(groupID: string | undefined): string {
    if (!groupID) return '';
    return groupProfiles.value[groupID]?.faceURL || '';
  }

  function groupMemberCountOf(groupID: string | undefined): number {
    if (!groupID) return 0;
    return groupProfiles.value[groupID]?.memberCount ?? 0;
  }

  function reset(): void {
    joinedGroupIDs.value = [];
    groupProfiles.value = {};
    loading.value = false;
    error.value = '';
    joiningID.value = '';
    creating.value = false;
    loadSeq += 1;
    clearGroupDetail();
    saving.value = false;
    roleUpdatingID.value = '';
    leaving.value = false;
    inviting.value = false;
    mutingGroup.value = false;
    mutingMemberID.value = '';
    myMuteEndTimeByGroup.value = {};
  }

  return {
    joinedGroupIDs,
    groupProfiles,
    loading,
    error,
    joiningID,
    creating,
    detail,
    detailLoading,
    detailError,
    members,
    memberTotal,
    memberLoading,
    memberError,
    memberKeyword,
    saving,
    roleUpdatingID,
    applications,
    applicationTotal,
    applicationLoading,
    applicationError,
    applicationHandlingID,
    leaving,
    inviting,
    mutingGroup,
    mutingMemberID,
    isGroupMuted,
    myMuteEndTimeByGroup,
    setMyMuteEndTime,
    isJoinedGroup,
    refreshJoinedGroups,
    joinGroup,
    createGroup,
    loadGroupDetail,
    loadGroupMembers,
    loadGroupApplications,
    handleGroupApplication,
    updateGroupInfo,
    setMemberAdmin,
    inviteMembers,
    muteGroup,
    cancelMuteGroup,
    muteMember,
    leaveGroup,
    clearGroupDetail,
    groupConversationIDFor,
    groupNameOf,
    groupFaceOf,
    groupMemberCountOf,
    reset,
  };
});
