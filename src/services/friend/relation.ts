// 好友关系编排：关系列表读 SDK 本地缓存，搜索、申请和写操作走 biz。

import type { FriendInfo, BlackInfo } from '@goim/web-sdk';

import * as friendApi from '@/api/friend/friend';
import type { FriendApplyView, FriendUserSearchView } from '@/api/friend/friend';
import { getIM } from '@/im/client';

const LOCAL_PAGE_SIZE = 200;

export interface RelationUser {
  userId: string;
  nickname: string;
  avatarUrl: string;
  remark: string;
  addSource: number;
  isPinned: boolean;
  createTime: number;
}

interface LocalPage<T> {
  items: T[];
  hasMore: boolean;
}

async function listAllLocal<T>(
  readPage: (offset: number, limit: number) => Promise<LocalPage<T>>,
): Promise<T[]> {
  const items: T[] = [];
  for (let offset = 0; ; offset += LOCAL_PAGE_SIZE) {
    const page = await readPage(offset, LOCAL_PAGE_SIZE);
    items.push(...page.items);
    if (!page.hasMore || !page.items.length) return items;
  }
}

function flattenFriend(friend: FriendInfo): RelationUser | undefined {
  const user = friend.friendUser;
  if (!user?.userID) return undefined;
  return {
    userId: user.userID,
    nickname: user.nickname || '',
    avatarUrl: user.faceURL || '',
    remark: friend.remark || '',
    addSource: friend.addSource ?? 0,
    isPinned: friend.isPinned ?? false,
    createTime: friend.createTime ?? 0,
  };
}

function flattenBlack(black: BlackInfo): RelationUser | undefined {
  const user = black.blackUserInfo;
  if (!user?.userID) return undefined;
  return {
    userId: user.userID,
    nickname: user.nickname || '',
    avatarUrl: user.faceURL || '',
    remark: '',
    addSource: black.addSource ?? 0,
    isPinned: false,
    createTime: black.createTime ?? 0,
  };
}

export async function listLocalFriends(): Promise<RelationUser[]> {
  const instance = getIM();
  if (!instance?.currentUserID) return [];
  const friends = await listAllLocal((offset, limit) =>
    instance.local.listFriends(offset, limit),
  );
  return friends.flatMap((friend) => {
    const item = flattenFriend(friend);
    return item ? [item] : [];
  });
}

export async function listLocalBlacks(): Promise<RelationUser[]> {
  const instance = getIM();
  if (!instance?.currentUserID) return [];
  const blacks = await listAllLocal((offset, limit) =>
    instance.local.listBlacks(offset, limit),
  );
  return blacks.flatMap((black) => {
    const item = flattenBlack(black);
    return item ? [item] : [];
  });
}

export function searchGlobalUsers(keyword: string): Promise<FriendUserSearchView> {
  return friendApi.searchUsers(keyword.trim());
}

export async function listFriendApplications(): Promise<{
  received: FriendApplyView[];
  sent: FriendApplyView[];
}> {
  const [received, sent] = await Promise.all([
    friendApi.listReceivedApplies(),
    friendApi.listSentApplies(),
  ]);
  return { received: received.items ?? [], sent: sent.items ?? [] };
}

export async function applyFriend(userId: string, message: string): Promise<void> {
  await friendApi.applyFriend({ userId, message: message.trim() });
}

export async function respondFriendApply(
  userId: string,
  agree: boolean,
  message: string,
): Promise<void> {
  await friendApi.respondFriendApply({ userId, agree, message: message.trim() });
}

export function deleteFriendByID(userId: string): Promise<void> {
  return friendApi.deleteFriend(userId);
}

export function addBlackByID(userId: string): Promise<void> {
  return friendApi.addBlack(userId);
}

export function removeBlackByID(userId: string): Promise<void> {
  return friendApi.removeBlack(userId);
}
