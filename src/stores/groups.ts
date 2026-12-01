// 群域 store：已加入群的本地投影，用于判定是否为群成员（能否发送群消息）。

import { ref } from 'vue';
import { defineStore } from 'pinia';
import { buildGroupConversationID } from '@goim/web-sdk';

import {
  createGroup as createGroupRequest,
  getGroupDetail,
  listGroupMemberPage,
  listLocalGroups,
  requestJoinGroup,
  updateGroupInfo as updateGroupInfoRequest,
  type LocalGroupBrief,
} from '@/services/chat/groups';
import type { GroupMemberView, GroupUpdateRequest, GroupView } from '@/api/group/group';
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

  let loadSeq = 0;
  let detailSeq = 0;
  let memberSeq = 0;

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

  // 入群申请：结果由 SDK 事件（GroupListSynced / MemberEnter / GroupApplicationAccepted）
  // 驱动 refreshJoinedGroups 校准，不在本地乐观写入。
  async function joinGroup(groupID: string, message: string): Promise<void> {
    if (joiningID.value) return;
    joiningID.value = groupID;
    try {
      await requestJoinGroup(groupID, message);
    } finally {
      joiningID.value = '';
    }
  }

  function isJoinedGroup(groupID: string): boolean {
    return Boolean(groupID) && joinedGroupIDs.value.includes(groupID);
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

  // 成员分页：page=1 覆盖，后续页追加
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
      const result = await listGroupMemberPage(groupID, page, 30, keyword);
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

  function clearGroupDetail(): void {
    detail.value = null;
    detailError.value = '';
    members.value = [];
    memberTotal.value = 0;
    memberError.value = '';
    memberKeyword.value = '';
    detailSeq += 1;
    memberSeq += 1;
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
    isJoinedGroup,
    refreshJoinedGroups,
    joinGroup,
    createGroup,
    loadGroupDetail,
    loadGroupMembers,
    updateGroupInfo,
    clearGroupDetail,
    groupConversationIDFor,
    groupNameOf,
    groupFaceOf,
    groupMemberCountOf,
    reset,
  };
});
