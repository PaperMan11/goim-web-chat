// 群域 store：已加入群的本地投影，用于判定是否为群成员（能否发送群消息）。

import { ref } from 'vue';
import { defineStore } from 'pinia';
import { buildGroupConversationID } from '@goim/web-sdk';

import {
  createGroup as createGroupRequest,
  listLocalGroups,
  requestJoinGroup,
  type LocalGroupBrief,
} from '@/services/chat/groups';
import { errorMessage } from '@/utils/error';

export interface CreateGroupInput {
  groupName: string;
  memberUserIDs: string[];
  introduction?: string;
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

  let loadSeq = 0;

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

  // 群名称 / 群头像：优先取群投影，缺失时返回空串由调用方兜底。
  function groupNameOf(groupID: string | undefined): string {
    if (!groupID) return '';
    return groupProfiles.value[groupID]?.groupName || '';
  }

  function groupFaceOf(groupID: string | undefined): string {
    if (!groupID) return '';
    return groupProfiles.value[groupID]?.faceURL || '';
  }

  function reset(): void {
    joinedGroupIDs.value = [];
    groupProfiles.value = {};
    loading.value = false;
    error.value = '';
    joiningID.value = '';
    creating.value = false;
    loadSeq += 1;
  }

  return {
    joinedGroupIDs,
    groupProfiles,
    loading,
    error,
    joiningID,
    creating,
    isJoinedGroup,
    refreshJoinedGroups,
    joinGroup,
    createGroup,
    groupConversationIDFor,
    groupNameOf,
    groupFaceOf,
    reset,
  };
});
