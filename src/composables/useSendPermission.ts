// 当前会话的发送权限计算：未好友 / 非群成员 / 已拉黑 不允许发送。
// 视图层用它决定是否禁用输入框、是否展示关系提示横幅。

import { computed } from 'vue';
import { SessionType } from '@goim/web-sdk';

import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useContactsStore } from '@/stores/contacts';
import { useGroupsStore } from '@/stores/groups';

export type SendPermission =
  | { allowed: true }
  | { allowed: false; kind: 'not-friend'; peerId: string; applied: boolean }
  | { allowed: false; kind: 'not-group-member'; groupId: string }
  | { allowed: false; kind: 'blacked'; peerId: string };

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
      return groups.isJoinedGroup(groupId)
        ? { allowed: true }
        : { allowed: false, kind: 'not-group-member', groupId };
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
