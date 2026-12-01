// 群关系编排：已加入群投影读 SDK 本地缓存；入群申请与业务写操作走 biz。

import { joinGroup as bizJoinGroup } from '@/api/group/group';
import { getIM } from '@/im/client';

const LOCAL_PAGE_SIZE = 200;

// 本地缓存的群 = 当前用户已加入的群（SDK 只同步已加入群的本地投影）。
// 分页全量取，返回去重后的 groupID 列表。
export async function listLocalJoinedGroupIDs(): Promise<string[]> {
  const im = getIM();
  if (!im?.currentUserID) return [];
  const ids: string[] = [];
  for (let offset = 0; ; offset += LOCAL_PAGE_SIZE) {
    const page = await im.local.listGroups(offset, LOCAL_PAGE_SIZE);
    const items = page.items ?? [];
    for (const group of items) {
      if (group.groupID) ids.push(group.groupID);
    }
    if (!page.hasMore || !items.length) break;
  }
  return Array.from(new Set(ids));
}

// 申请入群：走 biz 接口（处理 joinApproval 审批逻辑、记录申请）。
// 调用成功仅代表请求已提交；是否成为成员由 biz 内部调用 SDK + 服务端推送
// GroupApplicationAccepted / MemberEnter / GroupListSynced 事件驱动 groups store 刷新。
export async function requestJoinGroup(groupID: string, reqMessage = ''): Promise<void> {
  await bizJoinGroup(groupID, { reqMessage: reqMessage.trim() });
}
