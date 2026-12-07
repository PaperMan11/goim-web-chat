// 群关系编排：本地投影全部走 SDK Local 只读缓存；入群申请、建群、修改群资料等写操作走 biz。

import type { GroupInfo, GroupMemberFullInfo } from '@goim/web-sdk';
import {
  addGroupAdmins,
  cancelMuteGroup as bizCancelMuteGroup,
  cancelMuteGroupMember as bizCancelMuteGroupMember,
  createGroup as bizCreateGroup,
  getGroup as bizGetGroup,
  handleGroupApplication as bizHandleGroupApplication,
  inviteGroupMembers as bizInviteGroupMembers,
  joinGroup as bizJoinGroup,
  leaveGroup as bizLeaveGroup,
  listGroupApplications as bizListGroupApplications,
  listGroupMembers as bizListGroupMembers,
  muteGroup as bizMuteGroup,
  muteGroupMember as bizMuteGroupMember,
  removeGroupAdmins,
  updateGroup as bizUpdateGroup,
  type GroupApplicationListView,
  type GroupCreateRequest,
  type GroupInviteRequest,
  type GroupMemberListView,
  type GroupMemberView,
  type GroupUpdateRequest,
  type GroupView,
} from '@/api/group/group';
import { getIM } from '@/im/client';
import { msToISO } from '@/utils/time';

const LOCAL_PAGE_SIZE = 200;

export interface LocalGroupBrief {
  groupID: string;
  groupName: string;
  faceURL: string;
  memberCount: number;
  // 群状态：0 正常 / 3 全员禁言
  status: number;
}

// 本地缓存的群 = 当前用户已加入的群（SDK 只同步已加入群的本地投影）。
// 分页全量取，同时带出群名称/群头像/成员数，供会话列表与联系人页展示。
export async function listLocalGroups(): Promise<LocalGroupBrief[]> {
  const im = getIM();
  if (!im?.currentUserID) return [];
  const map = new Map<string, LocalGroupBrief>();
  for (let offset = 0; ; offset += LOCAL_PAGE_SIZE) {
    const page = await im.local.listGroups(offset, LOCAL_PAGE_SIZE);
    const items = page.items ?? [];
    for (const group of items) {
      if (!group.groupID) continue;
      map.set(group.groupID, {
        groupID: group.groupID,
        groupName: group.groupName ?? '',
        faceURL: group.faceURL ?? '',
        memberCount: group.memberCount ?? 0,
        status: group.status ?? 0,
      });
    }
    if (!page.hasMore || !items.length) break;
  }
  return Array.from(map.values());
}

// SDK GroupInfo → api GroupView（字段命名 + 时间格式适配）
function adaptGroupView(g: GroupInfo): GroupView {
  return {
    groupId: g.groupID ?? '',
    groupName: g.groupName ?? '',
    notification: g.notification,
    introduction: g.introduction,
    faceURL: g.faceURL,
    ownerUserID: g.ownerUserID ?? '',
    createTime: msToISO(g.createTime),
    memberCount: g.memberCount ?? 0,
    groupType: g.groupType ?? 0,
    needVerification: g.needVerification ?? 0,
    businessCategory: 0,
    deptId: null,
    businessNote: undefined,
    // needVerification: 0 申请需验证邀请直接入 / 1 全部需验证 / 2 直接加入无需验证
    joinApproval: (g.needVerification ?? 0) !== 2,
    // status: 0 正常 / 3 全员禁言
    status: g.status,
  };
}

// SDK GroupMemberFullInfo → api GroupMemberView
function adaptMemberView(m: GroupMemberFullInfo): GroupMemberView {
  return {
    userId: m.userID ?? '',
    nickname: m.nickname ?? '',
    faceURL: m.faceURL,
    roleLevel: m.roleLevel ?? 20,
    joinTime: msToISO(m.joinTime),
    joinSource: m.joinSource ?? 0,
    muteEndTime: m.muteEndTime ? msToISO(m.muteEndTime) : undefined,
  };
}

// 群详情：已加入群读 SDK 本地缓存（登录后已异步同步完成）；
// 退出 / 被移出后本地没有该群投影，回落到 biz 查询，保证非群成员也能查看群资料并申请加入。
export async function getGroupDetail(groupID: string): Promise<GroupView> {
  const im = getIM();
  if (im?.currentUserID) {
    const info = await im.local.getGroup(groupID);
    if (info?.groupID) return adaptGroupView(info);
  }
  return bizGetGroup(groupID);
}

// 群成员列表：群成员走 SDK local（不支持 keyword 搜索，这里先全量拉取再本地过滤 + 分页，
// 群成员数一般不会太大，全量拉取开销可忽略）；非群成员本地无投影，走 biz 分页接口。
export async function listGroupMemberPage(
  groupID: string,
  page = 1,
  pageSize = 30,
  keyword = '',
  fromLocal = true,
): Promise<GroupMemberListView> {
  if (!fromLocal) {
    return bizListGroupMembers(groupID, page, pageSize, keyword.trim() || undefined);
  }
  const im = getIM();
  if (!im?.currentUserID) throw new Error('未登录');

  // 全量拉取
  const all: GroupMemberFullInfo[] = [];
  for (let offset = 0; ; offset += LOCAL_PAGE_SIZE) {
    const p = await im.local.listGroupMembers(groupID, offset, LOCAL_PAGE_SIZE);
    all.push(...(p.items ?? []));
    if (!p.hasMore || !p.items?.length) break;
  }

  // 本地投影可能尚未同步到该群（如刚刚入群），群成员不会为空，回落到 biz 查询。
  if (!all.length) {
    return bizListGroupMembers(groupID, page, pageSize, keyword.trim() || undefined);
  }

  // keyword 过滤（子串匹配 userId 或 nickname）
  const kw = keyword.trim().toLowerCase();
  const filtered = kw
    ? all.filter(
        (m) =>
          m.userID?.toLowerCase().includes(kw) ||
          m.nickname?.toLowerCase().includes(kw),
      )
    : all;

  // 本地分页
  const total = filtered.length;
  const start = Math.max(0, (page - 1) * pageSize);
  const items = filtered.slice(start, start + pageSize).map(adaptMemberView);

  return { total, items };
}

// ———— 写操作：必须走 biz（服务端落库 + 推送通知驱动本地投影刷新）————

// 申请入群：走 biz 接口（处理 joinApproval 审批逻辑、记录申请）。
export async function requestJoinGroup(groupID: string, reqMessage = ''): Promise<void> {
  await bizJoinGroup(groupID, { reqMessage: reqMessage.trim() });
}

// 创建群：走 biz（biz 内部创建 IM 群并写业务扩展表）。
export function createGroup(req: GroupCreateRequest): Promise<GroupView> {
  return bizCreateGroup(req);
}

// 修改群资料：走 biz，成功后服务端会下发群资料变更通知驱动本地投影刷新。
export async function updateGroupInfo(
  groupID: string,
  req: GroupUpdateRequest,
): Promise<void> {
  await bizUpdateGroup(groupID, req);
}

// 设置 / 解除群管理员：biz 侧校验操作者必须是群主。
export async function setGroupMemberAdmin(
  groupID: string,
  userID: string,
  isAdmin: boolean,
): Promise<void> {
  const req = { userIDs: [userID] };
  if (isAdmin) await addGroupAdmins(groupID, req);
  else await removeGroupAdmins(groupID, req);
}

// 退出群：走 biz（goim QuitGroup）；群主需先转让才能退出。
export async function quitGroup(groupID: string): Promise<void> {
  await bizLeaveGroup(groupID);
}

// 入群申请列表：走 biz（申请记录只存在于 goim 服务端，本地缓存没有对应投影）。
export function listGroupApplications(
  groupID: string,
  page = 1,
  pageSize = 20,
): Promise<GroupApplicationListView> {
  return bizListGroupApplications(groupID, page, pageSize);
}

// 处理入群申请：biz 侧校验操作者为群主/管理员，goim 落库并推送通知。
export async function handleGroupApplication(
  groupID: string,
  userID: string,
  approve: boolean,
  handleMsg = '',
): Promise<void> {
  await bizHandleGroupApplication(groupID, userID, { approve, handleMsg: handleMsg.trim() });
}

// 邀请好友入群：走 biz（goim InviteUserToGroup）。
// 免邀请验证的群被邀请人直接入群，需验证的群会生成入群申请由群主/管理员处理。
export async function inviteGroupMembers(
  groupID: string,
  invitedUserIDs: string[],
  reason = '',
): Promise<void> {
  const req: GroupInviteRequest = {
    invitedUserIDs,
    reason: reason.trim() || undefined,
  };
  await bizInviteGroupMembers(groupID, req);
}

// ———— 禁言：走 biz（goim MuteGroup / MuteGroupMember），服务端推送通知驱动本地投影刷新 ————

// 全员禁言 / 解除全员禁言。
export function muteGroup(groupID: string): Promise<void> {
  return bizMuteGroup(groupID);
}

export function cancelMuteGroup(groupID: string): Promise<void> {
  return bizCancelMuteGroup(groupID);
}

// 禁言群成员（seconds 为禁言时长秒数）/ 解除禁言。
export async function muteGroupMember(
  groupID: string,
  userID: string,
  mutedSeconds: number,
): Promise<void> {
  await bizMuteGroupMember(groupID, userID, { mutedSeconds });
}

export function cancelMuteGroupMember(groupID: string, userID: string): Promise<void> {
  return bizCancelMuteGroupMember(groupID, userID);
}
