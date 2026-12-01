// 群关系编排：已加入群投影读 SDK 本地缓存；入群申请与业务写操作走 biz。

import {
  createGroup as bizCreateGroup,
  joinGroup as bizJoinGroup,
  type GroupCreateRequest,
  type GroupView,
} from '@/api/group/group';
import { getIM } from '@/im/client';

const LOCAL_PAGE_SIZE = 200;

export interface LocalGroupBrief {
  groupID: string;
  groupName: string;
  faceURL: string;
}

// 本地缓存的群 = 当前用户已加入的群（SDK 只同步已加入群的本地投影）。
// 分页全量取，同时带出群名称/群头像，供会话列表与联系人页展示（本地 Conversation
// 的 msgInfo 未必带 groupName，需以群投影为准）。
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
      });
    }
    if (!page.hasMore || !items.length) break;
  }
  return Array.from(map.values());
}

// 申请入群：走 biz 接口（处理 joinApproval 审批逻辑、记录申请）。
// 调用成功仅代表请求已提交；是否成为成员由 biz 内部调用 SDK + 服务端推送
// GroupApplicationAccepted / MemberEnter / GroupListSynced 事件驱动 groups store 刷新。
export async function requestJoinGroup(groupID: string, reqMessage = ''): Promise<void> {
  await bizJoinGroup(groupID, { reqMessage: reqMessage.trim() });
}

// 创建群：走 biz（biz 内部创建 IM 群并写业务扩展表）。
// 返回群资料，群成员投影由 SDK 同步事件驱动刷新。
export function createGroup(req: GroupCreateRequest): Promise<GroupView> {
  return bizCreateGroup(req);
}
