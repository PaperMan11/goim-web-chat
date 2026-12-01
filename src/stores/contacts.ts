// 联系人域 store：好友 / 黑名单 / 好友申请 / 搜索。
// 资料缓存（profiles）已拆到 stores/profiles.ts，那里是跨模块基础能力。

import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { buildC2CConversationID } from '@goim/web-sdk';

import type { FriendApplyView, FriendUserView } from '@/api/friend/friend';
import {
  addBlackByID,
  applyFriend,
  deleteFriendByID,
  listFriendApplications,
  listLocalBlacks,
  listLocalFriends,
  removeBlackByID,
  respondFriendApply,
  searchGlobalUsers,
  type RelationUser,
} from '@/services/friend/relation';
import { useAuthStore } from '@/stores/auth';
import { errorMessage } from '@/utils/error';

export const useContactsStore = defineStore('contacts', () => {
  // 好友/黑名单是 SDK 本地投影；只有同步完成事件与登录重连后重读，不轮询 biz。
  const friends = ref<RelationUser[]>([]);
  const blacks = ref<RelationUser[]>([]);
  const friendsLoading = ref(false);
  const blacksLoading = ref(false);
  const relationError = ref('');

  const receivedApplies = ref<FriendApplyView[]>([]);
  const sentApplies = ref<FriendApplyView[]>([]);
  const applicationsLoading = ref(false);
  const applicationError = ref('');

  const searchResults = ref<FriendUserView[]>([]);
  const searchTotal = ref(0);
  const searchLoading = ref(false);
  const searchError = ref('');

  const mutatingID = ref('');

  // 未处理的好友申请数：导航与联系人页角标来源
  const pendingApplyCount = computed(
    () => receivedApplies.value.filter((item) => item.handleResult === 0).length,
  );

  let friendsLoadSeq = 0;
  let blacksLoadSeq = 0;
  let applicationsLoadSeq = 0;
  let searchLoadSeq = 0;

  async function refreshFriends(): Promise<void> {
    const seq = ++friendsLoadSeq;
    friendsLoading.value = true;
    relationError.value = '';
    try {
      const list = await listLocalFriends();
      if (seq === friendsLoadSeq) friends.value = list;
    } catch (err) {
      if (seq === friendsLoadSeq) relationError.value = errorMessage(err);
    } finally {
      if (seq === friendsLoadSeq) friendsLoading.value = false;
    }
  }

  async function refreshBlacks(): Promise<void> {
    const seq = ++blacksLoadSeq;
    blacksLoading.value = true;
    relationError.value = '';
    try {
      const list = await listLocalBlacks();
      if (seq === blacksLoadSeq) blacks.value = list;
    } catch (err) {
      if (seq === blacksLoadSeq) relationError.value = errorMessage(err);
    } finally {
      if (seq === blacksLoadSeq) blacksLoading.value = false;
    }
  }

  function refreshRelations(): Promise<void> {
    return Promise.all([refreshFriends(), refreshBlacks()]).then(() => undefined);
  }

  async function refreshApplications(): Promise<void> {
    const seq = ++applicationsLoadSeq;
    applicationsLoading.value = true;
    applicationError.value = '';
    try {
      const list = await listFriendApplications();
      if (seq !== applicationsLoadSeq) return;
      receivedApplies.value = list.received;
      sentApplies.value = list.sent;
    } catch (err) {
      if (seq === applicationsLoadSeq) applicationError.value = errorMessage(err);
    } finally {
      if (seq === applicationsLoadSeq) applicationsLoading.value = false;
    }
  }

  async function searchUsers(keyword: string): Promise<void> {
    const query = keyword.trim();
    const seq = ++searchLoadSeq;
    searchError.value = '';
    if (!query) {
      searchResults.value = [];
      searchTotal.value = 0;
      searchLoading.value = false;
      return;
    }
    searchLoading.value = true;
    try {
      const result = await searchGlobalUsers(query);
      if (seq !== searchLoadSeq) return;
      searchResults.value = result.items ?? [];
      searchTotal.value = result.total;
    } catch (err) {
      if (seq !== searchLoadSeq) return;
      searchResults.value = [];
      searchTotal.value = 0;
      searchError.value = errorMessage(err);
    } finally {
      if (seq === searchLoadSeq) searchLoading.value = false;
    }
  }

  async function mutateRelation(userId: string, operation: () => Promise<void>): Promise<void> {
    if (mutatingID.value) return;
    mutatingID.value = userId;
    try {
      await operation();
    } finally {
      mutatingID.value = '';
    }
  }

  // 写操作只调 biz；本地关系变更由 FriendListSynced / BlackListSynced 驱动，避免双写。
  function deleteFriend(userId: string): Promise<void> {
    return mutateRelation(userId, () => deleteFriendByID(userId));
  }

  function addBlack(userId: string): Promise<void> {
    return mutateRelation(userId, () => addBlackByID(userId));
  }

  function removeBlack(userId: string): Promise<void> {
    return mutateRelation(userId, () => removeBlackByID(userId));
  }

  async function sendFriendApply(userId: string, message: string): Promise<void> {
    await mutateRelation(userId, () => applyFriend(userId, message));
    await refreshApplications();
  }

  async function respondApply(userId: string, agree: boolean, message: string): Promise<void> {
    await mutateRelation(userId, () => respondFriendApply(userId, agree, message));
    await refreshApplications();
  }

  function conversationIDFor(userId: string): string {
    return buildC2CConversationID(useAuthStore().userId, userId);
  }

  // 关系判定 helper：供发送权限、资料页等复用，避免各页面重复写 some()。
  function isFriend(userId: string): boolean {
    return Boolean(userId) && friends.value.some((item) => item.userId === userId);
  }

  function isBlack(userId: string): boolean {
    return Boolean(userId) && blacks.value.some((item) => item.userId === userId);
  }

  // 是否已向该用户发送了尚未处理的好友申请（handleResult === 0）
  function hasPendingApplyTo(userId: string): boolean {
    return (
      Boolean(userId) &&
      sentApplies.value.some(
        (item) => item.toUserId === userId && item.handleResult === 0,
      )
    );
  }

  function reset(): void {
    friends.value = [];
    blacks.value = [];
    friendsLoading.value = false;
    blacksLoading.value = false;
    relationError.value = '';
    receivedApplies.value = [];
    sentApplies.value = [];
    applicationsLoading.value = false;
    applicationError.value = '';
    searchResults.value = [];
    searchTotal.value = 0;
    searchLoading.value = false;
    searchError.value = '';
    mutatingID.value = '';
    friendsLoadSeq += 1;
    blacksLoadSeq += 1;
    applicationsLoadSeq += 1;
    searchLoadSeq += 1;
  }

  return {
    friends,
    blacks,
    friendsLoading,
    blacksLoading,
    relationError,
    receivedApplies,
    sentApplies,
    applicationsLoading,
    applicationError,
    searchResults,
    searchTotal,
    searchLoading,
    searchError,
    mutatingID,
    pendingApplyCount,
    refreshFriends,
    refreshBlacks,
    refreshRelations,
    refreshApplications,
    searchUsers,
    deleteFriend,
    addBlack,
    removeBlack,
    sendFriendApply,
    respondApply,
    conversationIDFor,
    isFriend,
    isBlack,
    hasPendingApplyTo,
    reset,
  };
});
