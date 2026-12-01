// 群关系编排：本地投影全部走 SDK Local 只读缓存；入群申请、建群、修改群资料等写操作走 biz。

import type { GroupInfo, GroupMemberFullInfo } from '@goim/web-sdk';
import {
  createGroup as bizCreateGroup,
  joinGroup as bizJoinGroup,
  updateGroup as bizUpdateGroup,
  type GroupCreateRequest,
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
    joinApproval: Boolean(g.needVerification && g.needVerification > 0),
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

// 群详情：直接读 SDK 本地缓存（登录后已异步同步完成），不走 biz。
export async function getGroupDetail(groupID: string): Promise<GroupView> {
  const im = getIM();
  if (!im?.currentUserID) throw new Error('未登录');
  const info = await im.local.getGroup(groupID);
  if (!info?.groupID) throw new Error('本地未找到群：' + groupID);
  return adaptGroupView(info);
}

// 群成员列表：SDK local 不支持 keyword 搜索，这里先全量拉取再本地过滤 + 分页。
// 群成员数一般不会太大，全量拉取开销可忽略。
export async function listGroupMemberPage(
  groupID: string,
  page = 1,
  pageSize = 30,
  keyword = '',
): Promise<GroupMemberListView> {
  const im = getIM();
  if (!im?.currentUserID) throw new Error('未登录');

  // 全量拉取
  const all: GroupMemberFullInfo[] = [];
  for (let offset = 0; ; offset += LOCAL_PAGE_SIZE) {
    const p = await im.local.listGroupMembers(groupID, offset, LOCAL_PAGE_SIZE);
    all.push(...(p.items ?? []));
    if (!p.hasMore || !p.items?.length) break;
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
