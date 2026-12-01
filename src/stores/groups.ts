// 群域 store：已加入群的本地投影，用于判定是否为群成员（能否发送群消息）。

import { ref } from 'vue';
import { defineStore } from 'pinia';

import { listLocalJoinedGroupIDs, requestJoinGroup } from '@/services/chat/groups';
import { errorMessage } from '@/utils/error';

export const useGroupsStore = defineStore('groups', () => {
  // 已加入群的 groupID 列表，由 SDK 群同步与成员变更事件驱动刷新。
  const joinedGroupIDs = ref<string[]>([]);
  const loading = ref(false);
  const error = ref('');
  // 正在提交入群申请的群 ID，防重复提交
  const joiningID = ref('');

  let loadSeq = 0;

  async function refreshJoinedGroups(): Promise<void> {
    const seq = ++loadSeq;
    loading.value = true;
    error.value = '';
    try {
      const ids = await listLocalJoinedGroupIDs();
      if (seq === loadSeq) joinedGroupIDs.value = ids;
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

  function reset(): void {
    joinedGroupIDs.value = [];
    loading.value = false;
    error.value = '';
    joiningID.value = '';
    loadSeq += 1;
  }

  return {
    joinedGroupIDs,
    loading,
    error,
    joiningID,
    isJoinedGroup,
    refreshJoinedGroups,
    joinGroup,
    reset,
  };
});
