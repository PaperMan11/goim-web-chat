// 群组管理接口，与 goim-business internal/handler/group/group.go 一一对应。
// 成员投影（已加入群）仍走 SDK 本地缓存；这里只保留 biz 负责的 CRUD、申请、邀请、踢人、转让、管理员等写操作与群详情。

import { request } from '../http';

// ---- 请求体 ----

export interface GroupCreateRequest {
  groupName: string;
  notification?: string;
  introduction?: string;
  faceURL?: string;
  memberUserIDs?: string[];
  adminUserIDs?: string[];
  groupType?: number;
  needVerification?: number;
  businessCategory?: number;
  deptId?: number | null;
  businessNote?: string;
  joinApproval?: boolean;
}

export interface GroupUpdateRequest {
  groupName?: string | null;
  notification?: string | null;
  introduction?: string | null;
  faceURL?: string | null;
  needVerification?: number | null;
  businessCategory?: number | null;
  deptId?: number | null;
  businessNote?: string | null;
  joinApproval?: boolean | null;
}

export interface GroupJoinRequest {
  reqMessage?: string;
}

export interface GroupInviteRequest {
  invitedUserIDs: string[];
  reason?: string;
}

export interface GroupKickRequest {
  reason?: string;
}

export interface GroupTransferRequest {
  newOwnerUserID: string;
}

export interface GroupAdminRequest {
  userIDs: string[];
}

export interface GroupApplicationHandleRequest {
  approve: boolean;
  handleMsg?: string;
}

export interface GroupMuteMemberRequest {
  mutedSeconds: number;
}

// ---- 响应体 ----

export interface GroupView {
  groupId: string;
  groupName: string;
  notification?: string;
  introduction?: string;
  faceURL?: string;
  ownerUserID: string;
  createTime: string;
  memberCount: number;
  groupType: number;
  needVerification: number;
  businessCategory: number;
  deptId?: number | null;
  businessNote?: string;
  joinApproval: boolean;
  // 群状态：0 正常 / 3 全员禁言（SDK 本地投影才有，biz 查询可能缺失）
  status?: number;
}

export interface GroupListView {
  total: number;
  items: GroupView[];
}

export interface GroupMemberView {
  userId: string;
  nickname: string;
  faceURL?: string;
  roleLevel: number;
  joinTime: string;
  joinSource: number;
  muteEndTime?: string;
}

export interface GroupMemberListView {
  total: number;
  items: GroupMemberView[];
}

// 入群申请：handleResult 0 未处理 / 1 已同意 / -1 已拒绝
export interface GroupApplicationView {
  userId: string;
  nickname: string;
  faceURL?: string;
  reqMsg?: string;
  reqTime: string;
  handleResult: number;
  handleMsg?: string;
  handleTime?: string;
  joinSource: number;
  inviterUserID?: string;
}

export interface GroupApplicationListView {
  total: number;
  items: GroupApplicationView[];
}

// ---- 接口 ----

const BASE = '/groups';

export function createGroup(req: GroupCreateRequest): Promise<GroupView> {
  return request<GroupView>(BASE, { method: 'POST', data: req });
}

export function listMyGroups(page = 1, pageSize = 20): Promise<GroupListView> {
  return request<GroupListView>(BASE, {
    method: 'GET',
    params: { page, pageSize },
  });
}

export function getGroup(groupID: string): Promise<GroupView> {
  return request<GroupView>(`${BASE}/${groupID}`, { method: 'GET' });
}

export function updateGroup(groupID: string, req: GroupUpdateRequest): Promise<void> {
  return request<void>(`${BASE}/${groupID}`, { method: 'PATCH', data: req });
}

export function dismissGroup(groupID: string): Promise<void> {
  return request<void>(`${BASE}/${groupID}`, { method: 'DELETE' });
}

export function joinGroup(groupID: string, req: GroupJoinRequest = {}): Promise<void> {
  return request<void>(`${BASE}/${groupID}/join`, { method: 'POST', data: req });
}

export function leaveGroup(groupID: string): Promise<void> {
  return request<void>(`${BASE}/${groupID}/leave`, { method: 'POST' });
}

export function listGroupMembers(
  groupID: string,
  page = 1,
  pageSize = 20,
  keyword?: string,
): Promise<GroupMemberListView> {
  const params: Record<string, unknown> = { page, pageSize };
  if (keyword) params.keyword = keyword;
  return request<GroupMemberListView>(`${BASE}/${groupID}/members`, {
    method: 'GET',
    params,
  });
}

export function inviteGroupMembers(groupID: string, req: GroupInviteRequest): Promise<void> {
  return request<void>(`${BASE}/${groupID}/members`, { method: 'POST', data: req });
}

export function kickGroupMember(groupID: string, userID: string, req: GroupKickRequest = {}): Promise<void> {
  return request<void>(`${BASE}/${groupID}/members/${encodeURIComponent(userID)}`, {
    method: 'DELETE',
    data: req,
  });
}

export function transferGroup(groupID: string, req: GroupTransferRequest): Promise<void> {
  return request<void>(`${BASE}/${groupID}/transfer`, { method: 'POST', data: req });
}

export function addGroupAdmins(groupID: string, req: GroupAdminRequest): Promise<void> {
  return request<void>(`${BASE}/${groupID}/admins`, { method: 'POST', data: req });
}

export function removeGroupAdmins(groupID: string, req: GroupAdminRequest): Promise<void> {
  return request<void>(`${BASE}/${groupID}/admins`, { method: 'DELETE', data: req });
}

export function listGroupApplications(
  groupID: string,
  page = 1,
  pageSize = 20,
): Promise<GroupApplicationListView> {
  return request<GroupApplicationListView>(`${BASE}/${groupID}/applications`, {
    method: 'GET',
    params: { page, pageSize },
  });
}

export function handleGroupApplication(
  groupID: string,
  userID: string,
  req: GroupApplicationHandleRequest,
): Promise<void> {
  return request<void>(`${BASE}/${groupID}/applications/${encodeURIComponent(userID)}`, {
    method: 'POST',
    data: req,
  });
}

// 全员禁言 / 解除
export function muteGroup(groupID: string): Promise<void> {
  return request<void>(`${BASE}/${groupID}/mute`, { method: 'POST' });
}

export function cancelMuteGroup(groupID: string): Promise<void> {
  return request<void>(`${BASE}/${groupID}/mute`, { method: 'DELETE' });
}

// 成员禁言 / 解除
export function muteGroupMember(
  groupID: string,
  userID: string,
  req: GroupMuteMemberRequest,
): Promise<void> {
  return request<void>(
    `${BASE}/${groupID}/members/${encodeURIComponent(userID)}/mute`,
    { method: 'POST', data: req },
  );
}

export function cancelMuteGroupMember(groupID: string, userID: string): Promise<void> {
  return request<void>(
    `${BASE}/${groupID}/members/${encodeURIComponent(userID)}/mute`,
    { method: 'DELETE' },
  );
}
