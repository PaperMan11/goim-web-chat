// SDK 事件到业务事件的映射：UI/store 只订阅业务事件，不直接解析 SDK 载荷。

import {
  ContentType,
  EventType,
  SessionType,
  SyncState,
  TransportStatus,
  type GoimEvent,
  type MsgData,
  type SendMsgResp,
  type SyncStateValue,
  type TransportStatusValue,
} from '@goim/web-sdk';

export interface IMEventSnapshot {
  transport: TransportStatusValue;
  sync: SyncStateValue;
}

export type IMBusinessEvent =
  | { type: 'transport'; status: TransportStatusValue }
  | { type: 'sync'; state: SyncStateValue; error?: unknown }
  | { type: 'message'; messages: MsgData[] }
  | { type: 'message-sent'; resp: SendMsgResp }
  | { type: 'typing'; conversationID: string; sendID: string }
  | { type: 'message-revoked'; payload: unknown }
  | { type: 'message-deleted'; payload: unknown }
  | { type: 'read'; payload: unknown }
  | { type: 'conversation'; payload: unknown }
  | { type: 'conversations-synced' }
  | { type: 'friends-synced' }
  | { type: 'blacks-synced' }
  | { type: 'friend-application'; payload: unknown }
  | { type: 'friend-relation'; payload: unknown }
  | { type: 'friend-info-changed'; payload: unknown }
  | { type: 'black-relation'; payload: unknown }
  | { type: 'groups-changed' }
  | {
      type: 'group-member-muted';
      groupID: string;
      mutedUserID: string;
      // 禁言截止时间戳（毫秒）；解除禁言时为 undefined
      muteEndTime?: number;
    }
  | { type: 'conversation-deleted'; payload: unknown }
  | { type: 'session-expired'; reason: string }
  | { type: 'token-refreshed' }
  | { type: 'token-refresh-failed'; error?: unknown }
  | { type: 'login'; ok: boolean; error?: unknown }
  | { type: 'raw'; event: GoimEvent };

// NewMsg 载荷在不同事件源下可能是数组、{ msgs } 或单条消息
function extractMessages(payload: unknown): MsgData[] {
  if (Array.isArray(payload)) return payload as MsgData[];
  const envelope = payload as { msgs?: MsgData[]; msg?: MsgData } | undefined;
  if (envelope?.msgs?.length) return envelope.msgs;
  if (envelope?.msg) return [envelope.msg];
  if (payload && typeof payload === 'object' && 'contentType' in payload) {
    return [payload as MsgData];
  }
  return [];
}

export function translateEvent(
  event: GoimEvent,
  snapshot: IMEventSnapshot,
): IMBusinessEvent[] {
  switch (event.type) {
    case EventType.Connect:
      return [{ type: 'transport', status: snapshot.transport }];
    case EventType.Connecting:
    case EventType.Reconnect:
      return [{ type: 'transport', status: TransportStatus.Connecting }];
    case EventType.Disconnect:
      return [{ type: 'transport', status: TransportStatus.Disconnected }];
    case EventType.SyncStart:
      return [{ type: 'sync', state: SyncState.Syncing }];
    case EventType.SyncFinish:
      return [{ type: 'sync', state: SyncState.Synced }];
    case EventType.SyncFailed:
      return [{ type: 'sync', state: SyncState.Failed, error: event.payload }];
    case EventType.NewMsg: {
      const messages = extractMessages(event.payload);
      if (!messages.length) return [{ type: 'raw', event }];
      // 113 Typing 不进消息列表：单聊转为 typing 业务事件驱动"对方正在输入"，
      // 群聊直接丢弃（产品上群聊不展示成员级正在输入）
      const normal: MsgData[] = [];
      const typingEvents: IMBusinessEvent[] = [];
      for (const msg of messages) {
        if (msg.contentType === ContentType.Typing) {
          if (msg.sessionType === SessionType.C2C && msg.conversationID && msg.sendID) {
            typingEvents.push({
              type: 'typing',
              conversationID: msg.conversationID,
              sendID: msg.sendID,
            });
          }
          continue;
        }
        normal.push(msg);
      }
      if (normal.length) typingEvents.push({ type: 'message', messages: normal });
      return typingEvents;
    }
    case EventType.MsgSent:
      return [{ type: 'message-sent', resp: event.payload as SendMsgResp }];
    case EventType.RevokeMsg:
    case EventType.MsgRevoked:
      return [{ type: 'message-revoked', payload: event.payload }];
    case EventType.DeleteMsgs:
      return [{ type: 'message-deleted', payload: event.payload }];
    case EventType.MarkAsRead:
      return [{ type: 'read', payload: event.payload }];
    case EventType.ConversationUpdate:
    case EventType.ConversationCreated:
      return [{ type: 'conversation', payload: event.payload }];
    case EventType.ConversationSynced:
      return [{ type: 'conversations-synced' }];
    case EventType.FriendListSynced:
      return [{ type: 'friends-synced' }];
    case EventType.BlackListSynced:
      return [{ type: 'blacks-synced' }];
    case EventType.FriendApplication:
    case EventType.FriendApplicationApproved:
    case EventType.FriendApplicationRejected:
      return [{ type: 'friend-application', payload: event.payload }];
    case EventType.FriendAdded:
    case EventType.FriendDeleted:
      return [{ type: 'friend-relation', payload: event.payload }];
    case EventType.FriendInfoChanged:
      return [{ type: 'friend-info-changed', payload: event.payload }];
    case EventType.BlackAdded:
    case EventType.BlackDeleted:
      return [{ type: 'black-relation', payload: event.payload }];
    // 群成员/群列表变更：建群、入群申请通过、进出群、被踢、群解散、
    // 群列表与群成员增量同步完成——都需要重读已加入群投影，刷新发送权限。
    case EventType.GroupCreated:
    case EventType.GroupApplicationAccepted:
    case EventType.MemberEnter:
    case EventType.MemberInvited:
    case EventType.GroupMemberInvited:
    case EventType.MemberQuit:
    case EventType.MemberKicked:
    case EventType.GroupDismissed:
    case EventType.GroupListSynced:
    case EventType.GroupMemberSynced:
    // 群成员资料 / 管理员 / 群公告 / 群名称变更（1516~1520）
    case EventType.GroupMemberInfoSet:
    case EventType.GroupMemberSetToAdmin:
    case EventType.GroupMemberSetToOrdinary:
    case EventType.GroupInfoSetAnnouncement:
    case EventType.GroupInfoSetName:
    // 群禁言 / 成员禁言：通知到达后刷新群投影与成员状态
    case EventType.GroupMuted:
    case EventType.GroupCancelMuted:
    case EventType.GroupMemberMuted:
    case EventType.GroupMemberCancelMuted: {
      const events: IMBusinessEvent[] = [{ type: 'groups-changed' }];
      // 成员禁言/解禁通知携带被禁言人完整信息，单独派发业务事件，
      // 让 store 能在不重读成员列表的前提下即时更新当前用户的禁言状态。
      if (
        event.type === EventType.GroupMemberMuted ||
        event.type === EventType.GroupMemberCancelMuted
      ) {
        const tips = event.payload as
          | { group?: { groupID?: string }; mutedUser?: { userID?: string; muteEndTime?: number } }
          | undefined;
        const groupID = tips?.group?.groupID ?? '';
        const mutedUserID = tips?.mutedUser?.userID ?? '';
        if (groupID && mutedUserID) {
          events.push({
            type: 'group-member-muted',
            groupID,
            mutedUserID,
            muteEndTime: tips?.mutedUser?.muteEndTime,
          });
        }
      }
      return events;
    }
    case EventType.ConversationDelete:
      return [{ type: 'conversation-deleted', payload: event.payload }];
    case EventType.ForceLogout:
      return [{ type: 'session-expired', reason: 'ForceLogout' }];
    case EventType.TokenRefreshed:
      return [{ type: 'token-refreshed' }];
    case EventType.TokenRefreshFailed:
      return [{ type: 'token-refresh-failed', error: event.payload }];
    case EventType.LoginSuccess:
      return [{ type: 'login', ok: true }];
    case EventType.LoginFailed:
      return [{ type: 'login', ok: false, error: event.payload }];
    default:
      return [{ type: 'raw', event }];
  }
}
