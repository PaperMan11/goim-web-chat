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

// ---- 群文件 ----

// 上传者简介：列表 / 详情随文件一起返回，避免前端再查资料
export interface GroupFileUploaderBrief {
  userId: string;
  nickname: string;
  faceURL?: string;
}

// status: 0 待上传 / 1 可用 / 2 已删除
export interface GroupFileView {
  groupFileId: string;
  fileId: string;
  fileName: string;
  size: number;
  mime: string;
  status: number;
  uploaderId: string;
  uploader?: GroupFileUploaderBrief;
  createdAt: string;
  // 仅 GetFile 返回下载预签名地址
  downloadUrl?: string;
  urlExpireAt?: string;
}

export interface GroupFileListView {
  page: number;
  pageSize: number;
  total: number;
  items: GroupFileView[];
}

export interface GroupFileMultipartPart {
  partNumber: number;
  url: string;
  expiresAt: number;
}

// 与 types.MultipartPresignResp 对齐：客户端逐片 PUT 到 parts[].url
export interface GroupFileMultipartPresignResp {
  fileId: string;
  objectKey: string;
  uploadId: string;
  partSize: number;
  partCount: number;
  parts: GroupFileMultipartPart[];
  expiresAt: number;
}

export interface GroupFileMultipartCompletedPart {
  partNumber: number;
  etag: string;
}

export interface GroupFileMultipartPresignRequest {
  fileName: string;
  mime: string;
  size: number;
  sha256?: string;
}

export interface GroupFilePresignRequest {
  fileName: string;
  mime: string;
  size: number;
  sha256?: string;
}

// 单文件直传签名：≤8MB 走这里（>8MB 后端返回 ErrUseMultipart）
export interface GroupFilePresignResp {
  fileId: string;
  uploadUrl: string;
  method: string;
  headers: Record<string, string>;
  expiresAt: string;
}

// GET /groups/{id}/files：分页 + 文件名关键字
export function listGroupFiles(
  groupID: string,
  page = 1,
  pageSize = 20,
  keyword?: string,
): Promise<GroupFileListView> {
  const params: Record<string, unknown> = { page, pageSize };
  if (keyword) params.keyword = keyword;
  return request<GroupFileListView>(`${BASE}/${groupID}/files`, { method: 'GET', params });
}

// GET /groups/{id}/files/{fileId}：详情（含 15 分钟下载地址）
export function getGroupFile(groupID: string, fileID: string): Promise<GroupFileView> {
  return request<GroupFileView>(`${BASE}/${groupID}/files/${encodeURIComponent(fileID)}`, {
    method: 'GET',
  });
}

// DELETE /groups/{id}/files/{fileId}：上传者本人 / 群主 / 管理员可删
export function deleteGroupFile(groupID: string, fileID: string): Promise<void> {
  return request<void>(`${BASE}/${groupID}/files/${encodeURIComponent(fileID)}`, {
    method: 'DELETE',
  });
}

// POST /groups/{id}/files/presign：单文件直传签名（≤8MB）
export function presignGroupFile(
  groupID: string,
  req: GroupFilePresignRequest,
): Promise<GroupFilePresignResp> {
  return request<GroupFilePresignResp>(`${BASE}/${groupID}/files/presign`, {
    method: 'POST',
    data: req,
  });
}

// POST /groups/{id}/files/complete：校验对象后落群文件索引
export function completeGroupFile(
  groupID: string,
  req: { fileId: string; fileName: string },
): Promise<GroupFileView> {
  return request<GroupFileView>(`${BASE}/${groupID}/files/complete`, {
    method: 'POST',
    data: req,
  });
}

// POST /groups/{id}/files/multipart/presign：分片上传签名（>8MB）
export function presignGroupFileMultipart(
  groupID: string,
  req: GroupFileMultipartPresignRequest,
): Promise<GroupFileMultipartPresignResp> {
  return request<GroupFileMultipartPresignResp>(`${BASE}/${groupID}/files/multipart/presign`, {
    method: 'POST',
    data: req,
  });
}

// POST /groups/{id}/files/multipart/complete：合并分片并落群文件索引
export function completeGroupFileMultipart(
  groupID: string,
  req: { fileId: string; fileName: string; parts: GroupFileMultipartCompletedPart[] },
): Promise<GroupFileView> {
  return request<GroupFileView>(`${BASE}/${groupID}/files/multipart/complete`, {
    method: 'POST',
    data: req,
  });
}

// POST /groups/{id}/files/multipart/abort：放弃上传（清理未完成分片）
export function abortGroupFileMultipart(groupID: string, fileID: string): Promise<void> {
  return request<void>(`${BASE}/${groupID}/files/multipart/abort`, {
    method: 'POST',
    data: { fileId: fileID },
  });
}
