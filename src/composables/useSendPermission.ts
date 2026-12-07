// 当前会话的发送权限计算：未好友 / 非群成员 / 已拉黑 / 群被全员禁言 不允许发送。
// 视图层用它决定是否禁用输入框、是否展示关系提示横幅。

import { computed } from 'vue';
import { GroupStatus, SessionType } from '@goim/web-sdk';

import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useContactsStore } from '@/stores/contacts';
import { useGroupsStore } from '@/stores/groups';

export type SendPermission =
  | { allowed: true }
  | { allowed: false; kind: 'not-friend'; peerId: string; applied: boolean }
  | { allowed: false; kind: 'not-group-member'; groupId: string }
  | { allowed: false; kind: 'blacked'; peerId: string }
  | { allowed: false; kind: 'group-muted'; groupId: string }
  | { allowed: false; kind: 'member-muted'; groupId: string };

export function useSendPermission() {
  const chat = useChatStore();
  const contacts = useContactsStore();
  const groups = useGroupsStore();
  const auth = useAuthStore();

  return computed<SendPermission>(() => {
    const conv = chat.activeConversation;
    if (!conv?.conversationID) return { allowed: true };

    const isGroup =
      conv.conversationType === SessionType.Group || Boolean(conv.groupID);

    if (isGroup) {
      const groupId = conv.groupID ?? '';
      if (!groupId) return { allowed: true };
      if (!groups.isJoinedGroup(groupId)) {
        return { allowed: false, kind: 'not-group-member', groupId };
      }
      // 全员禁言：群主也不能发言（与服务端一致）
      const groupStatus = groups.groupProfiles[groupId]?.status ?? GroupStatus.Normal;
      if (groupStatus === GroupStatus.MutedAll) {
        return { allowed: false, kind: 'group-muted', groupId };
      }
      // 当前用户被单人禁言：依据 myMuteEndTimeByGroup 中的禁言截止时间判断
      const myMuteEndTime = groups.myMuteEndTimeByGroup[groupId];
      if (myMuteEndTime && myMuteEndTime > Date.now()) {
        return { allowed: false, kind: 'member-muted', groupId };
      }
      return { allowed: true };
    }

    // C2C：peer 为对方 userID
    const peerId = conv.userID ?? '';
    if (!peerId || peerId === auth.userId) return { allowed: true };
    if (contacts.isBlack(peerId)) {
      return { allowed: false, kind: 'blacked', peerId };
    }
    if (!contacts.isFriend(peerId)) {
      return {
        allowed: false,
        kind: 'not-friend',
        peerId,
        applied: contacts.hasPendingApplyTo(peerId),
      };
    }
    return { allowed: true };
  });
}
