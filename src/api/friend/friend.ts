// 好友关系接口，与 goim-business internal/handler/friend/friend.go 一一对应。
// 好友与黑名单列表由 SDK 本地同步提供，这里只保留 biz 负责的搜索、申请与写操作。

import { request } from '../http';

export interface FriendApplyView {
  fromUserId: string;
  fromNickname: string;
  fromAvatarUrl: string;
  toUserId: string;
  toNickname: string;
  toAvatarUrl: string;
  handleResult: number;
  reqMsg: string;
  handlerUserId: string;
  handleMsg: string;
  createdAt: string;
  handledAt?: string | null;
}

export interface FriendApplyListView {
  total: number;
  items: FriendApplyView[];
}

export interface FriendUserView {
  userId: string;
  nickname: string;
  avatarUrl: string;
}

export interface FriendUserSearchView {
  total: number;
  items: FriendUserView[];
}

export interface FriendApplyInput {
  userId: string;
  message: string;
}

export interface FriendApplyResponseInput {
  userId: string;
  agree: boolean;
  message: string;
}

// GET /friends/search
export async function searchUsers(
  keyword: string,
  page = 1,
  pageSize = 50,
): Promise<FriendUserSearchView> {
  return request<FriendUserSearchView>('/friends/search', {
    method: 'GET',
    params: { keyword, page, pageSize },
  });
}

// GET /friends/applies
export async function listReceivedApplies(
  page = 1,
  pageSize = 100,
): Promise<FriendApplyListView> {
  return request<FriendApplyListView>('/friends/applies', {
    method: 'GET',
    params: { page, pageSize },
  });
}

// GET /friends/applies/self
export async function listSentApplies(
  page = 1,
  pageSize = 100,
): Promise<FriendApplyListView> {
  return request<FriendApplyListView>('/friends/applies/self', {
    method: 'GET',
    params: { page, pageSize },
  });
}

// POST /friends/applies
export async function applyFriend(input: FriendApplyInput): Promise<void> {
  return request<void>('/friends/applies', { method: 'POST', data: input });
}

// POST /friends/applies/response
export async function respondFriendApply(input: FriendApplyResponseInput): Promise<void> {
  return request<void>('/friends/applies/response', { method: 'POST', data: input });
}

// DELETE /friends/:userId
export async function deleteFriend(userId: string): Promise<void> {
  return request<void>(`/friends/${encodeURIComponent(userId)}`, { method: 'DELETE' });
}

// POST /friends/blacks
export async function addBlack(userId: string): Promise<void> {
  return request<void>('/friends/blacks', { method: 'POST', data: { userId } });
}

// DELETE /friends/blacks/:userId
export async function removeBlack(userId: string): Promise<void> {
  return request<void>(`/friends/blacks/${encodeURIComponent(userId)}`, { method: 'DELETE' });
}
