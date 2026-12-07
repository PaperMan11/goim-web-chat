// 消息展示文案：content 是 JSON 字符串（见 sdk-js protocol 层），UI 统一经这里解析。

import {
  ContentType,
  MsgStatus,
  parseNotificationMsg,
  parseQuoteContent,
  parseTextContent,
  type GroupApplicationAcceptedTips,
  type GroupMemberInfoSetTips,
  type GroupMemberMutedTips,
  type GroupOwnerTransferredTips,
  type JoinGroupApplicationTips,
  type MemberEnterTips,
  type MemberInvitedTips,
  type MemberKickedTips,
  type MemberQuitTips,
  type MsgData,
  type RevokeContent,
} from '@goim/web-sdk';

import { parseFileContent } from './messageContent';

type MessageLike = Pick<MsgData, 'contentType' | 'content'>;

// 单条文本消息上限：对齐微信的 2000 字（服务端暂无长度校验，由客户端与输入框共同把关）
export const MAX_TEXT_MESSAGE_LENGTH = 2000;

// 判断是否为引用消息（contentType=114 Quote）
export function isQuoteMessage(msg?: MessageLike): boolean {
  return msg?.contentType === ContentType.Quote;
}

// 提取引用消息的被引用信息（发送者昵称 + 摘要文本 + 原始 contentType），用于气泡内预览
export interface QuotePreview {
  senderNickname?: string;
  text: string;
  elmType?: number;
  // 被引用消息的 seq（引用撤回态判定时回查本地消息）
  seq?: number;
  // 引用体自身已标记为撤回（服务端改写 / 被引用消息已撤回）
  revoked?: boolean;
}

export function quotePreview(msg?: MessageLike): QuotePreview | null {
  if (!isQuoteMessage(msg)) return null;
  const parsed = parseQuoteContent(msg?.content);
  const q = parsed?.quoteMessage;
  if (!q) return null;
  // 被引用消息已撤回：服务端会改写引用体 contentType（111/2101），此时摘要固定为「已撤回」，
  // 不能再显示发送时写入的原文 q.text
  const revoked =
    q.contentType === ContentType.Revoke ||
    q.contentType === ContentType.MsgRevokeNotification;
  // 优先用 quoteMessage.text（构造时填入的摘要），回退到 content 原始 messageText
  const text = revoked
    ? '[已撤回]'
    : q.text ?? (() => {
      // 回退解析原始消息 content
      if (!q.content) return '';
      const dummy: MessageLike = { contentType: q.elmType, content: q.content };
      return messageText(dummy);
    })();
  return {
    senderNickname: q.senderNickname,
    text,
    elmType: revoked ? ContentType.Revoke : q.elmType ?? q.contentType,
    seq: q.seq,
    revoked,
  };
}

// ———— 消息呈现形态判定：统一收敛，组件只消费结果 ————

export type MessageKind = 'revoke' | 'notice' | 'picture' | 'file' | 'text';

// 是否已撤回：contentType 被改写为 111/2101，或历史缓存行仅有 status=4
export function isRevokedMessage(
  msg: MessageLike & Pick<MsgData, 'status'>,
): boolean {
  return (
    msg.contentType === ContentType.Revoke ||
    msg.contentType === ContentType.MsgRevokeNotification ||
    msg.status === MsgStatus.HasDeleted
  );
}

// 撤回提示文案：群聊要区分"谁撤回"，单聊只用你/对方。
// 服务端改写过的撤回消息 content 是 NotificationElem{detail: RevokeContent}，能拿到撤回者；
// 实时撤回（2101 推送）只把本地 status 标为已撤回、content 仍是原文，此时回退到消息发送者。
export interface RevokeHintOptions {
  isGroup: boolean;
  // 消息是否本人发送（不是撤回者，撤回者以 RevokeContent.revokerID 为准）
  mine: boolean;
  senderNickname?: string;
}

export function revokeHintText(
  msg: MessageLike & Pick<MsgData, 'sendID'>,
  opts: RevokeHintOptions,
): string {
  const revoked = parseNotificationMsg<RevokeContent>(msg);
  const revokerID = revoked?.revokerID ?? '';
  // 撤回者是本人：有 revokerID 时按 ID 比对（管理员代撤会与发送者不一致），否则按消息归属推断
  const bySelf = revokerID ? opts.mine && revokerID === msg.sendID : opts.mine;
  if (bySelf) return '你撤回了一条消息';
  if (!opts.isGroup) return '对方撤回了一条消息';
  const actor = revoked?.revokerNickname || opts.senderNickname || '';
  return actor ? `${actor} 撤回了一条消息` : '有人撤回了一条消息';
}

// 关系变更系统提示（1204 已添加好友 / 1205 已删除好友 / 1207 加入黑名单 / 1208 移出黑名单）：
// 同为单聊通知，SDK 已落本地消息，展示上按居中系统文案处理，不走普通气泡。
export function isRelationNotice(contentType?: number): boolean {
  if (!contentType) return false;
  switch (contentType) {
    case ContentType.FriendAddedNotification: // 1204
    case ContentType.FriendDeletedNotification: // 1205
    case ContentType.BlackAddedNotification: // 1207
    case ContentType.BlackDeletedNotification: // 1208
      return true;
    default:
      return false;
  }
}

// 群相关通知（1501~1520）：建群、群资料/群名/公告变更、入群/退群/被踢、
// 转让群主、禁言、管理员调整等，统一按居中系统提示展示。
// 用数字范围而非枚举成员，避免 SDK 枚举缺失时比较失效。
const GROUP_NOTICE_MIN = ContentType.GroupCreatedNotification;
const GROUP_NOTICE_MAX = ContentType.GroupInfoSetNameNotification;

export function isGroupNotice(contentType?: number): boolean {
  if (!contentType) return false;
  return contentType >= GROUP_NOTICE_MIN && contentType <= GROUP_NOTICE_MAX;
}

// 所有居中系统提示：好友/黑名单变更 + 群相关通知 + 其它 1000~2099 通知兜底。
// 兜底是为了任何系统通知都不会以原始 JSON 气泡/摘要出现（撤回 2101/2102 在
// messageKind 中先行判定为 revoke，不受影响）。
export function isNotice(contentType?: number): boolean {
  if (!contentType) return false;
  if (isRelationNotice(contentType)) return true;
  if (isGroupNotice(contentType)) return true;
  return contentType > 1000 && contentType < 2100;
}

// 消息呈现形态：组件据此决定渲染居中提示 / 图片 / 文件 / 文本
export function messageKind(
  msg: MessageLike & Pick<MsgData, 'status'>,
): MessageKind {
  if (isRevokedMessage(msg)) return 'revoke';
  if (isNotice(msg.contentType)) return 'notice';
  if (msg.contentType === ContentType.Picture) return 'picture';
  if (msg.contentType === ContentType.File) return 'file';
  return 'text';
}

// 系统提示文案：关系变更与群通知统一出口
export function noticeText(msg: MessageLike): string {
  if (isRelationNotice(msg.contentType)) return relationNoticeText(msg);
  if (isGroupNotice(msg.contentType)) return groupNoticeText(msg);
  return '系统通知';
}

export function relationNoticeText(msg: MessageLike): string {
  switch (msg.contentType) {
    case ContentType.FriendAddedNotification:
      return '现在可以开始聊天了';
    case ContentType.FriendDeletedNotification:
      return '已解除好友关系';
    case ContentType.BlackAddedNotification:
      return '你已将对方加入黑名单';
    case ContentType.BlackDeletedNotification:
      return '你已将对方移出黑名单';
    default:
      return '';
  }
}

// 群通知文案：Tips 结构以 @goim/web-sdk protocol/notification 为准（对齐 protocol-message.md §4），
// content 是 NotificationElem{detail: JSON(tips)} 双层编码，统一经 SDK parseNotificationMsg 解出。
// 解析失败回退通用文案，绝不抛错。
function memberNames(list: Array<{ nickname?: string }> | undefined): string[] {
  return (list ?? []).map((u) => u.nickname ?? '').filter(Boolean);
}

export function groupNoticeText(msg: MessageLike): string {
  switch (msg.contentType) {
    case ContentType.GroupCreatedNotification:
      return '群聊已创建';
    case ContentType.GroupInfoSetNotification:
      return '群资料已更新';
    case ContentType.JoinGroupApplicationNotification: {
      const name = parseNotificationMsg<JoinGroupApplicationTips>(msg)?.applicant?.nickname;
      return name ? `${name} 申请加入群聊` : '有人申请加入群聊';
    }
    case ContentType.MemberQuitNotification: {
      const name = parseNotificationMsg<MemberQuitTips>(msg)?.quitUser?.nickname;
      return name ? `${name} 退出了群聊` : '有人退出了群聊';
    }
    case ContentType.GroupApplicationAcceptedNotification:
    case ContentType.GroupApplicationRejectedNotification: {
      const name = parseNotificationMsg<GroupApplicationAcceptedTips>(msg)?.request?.userInfo
        ?.nickname;
      const passed = msg.contentType === ContentType.GroupApplicationAcceptedNotification;
      if (name) return passed ? `${name} 的入群申请已通过` : `${name} 的入群申请被拒绝`;
      return passed ? '入群申请已通过' : '入群申请被拒绝';
    }
    case ContentType.GroupOwnerTransferredNotification: {
      const name = parseNotificationMsg<GroupOwnerTransferredTips>(msg)?.newGroupOwner?.nickname;
      return name ? `${name} 成为新群主` : '群主已变更';
    }
    case ContentType.MemberKickedNotification: {
      const names = memberNames(parseNotificationMsg<MemberKickedTips>(msg)?.kickedUserList);
      if (names.length > 1) return `${names[0]} 等 ${names.length} 位成员被移出群聊`;
      if (names.length === 1) return `${names[0]} 被移出群聊`;
      return '有成员被移出群聊';
    }
    case ContentType.MemberInvitedNotification: {
      const tips = parseNotificationMsg<MemberInvitedTips>(msg);
      const op = tips?.opUser?.nickname;
      const names = memberNames(tips?.invitedUserList);
      if (names.length > 1) {
        return op ? `${op} 邀请 ${names[0]} 等 ${names.length} 位成员加入群聊` : '有新成员加入群聊';
      }
      if (names.length === 1) {
        return op ? `${op} 邀请 ${names[0]} 加入群聊` : `${names[0]} 加入了群聊`;
      }
      return '有新成员加入群聊';
    }
    case ContentType.MemberEnterNotification: {
      const name = parseNotificationMsg<MemberEnterTips>(msg)?.entrantUser?.nickname;
      return name ? `${name} 加入了群聊` : '有新成员加入群聊';
    }
    case ContentType.GroupDismissedNotification:
      return '群聊已解散';
    case ContentType.GroupMemberMutedNotification:
    case ContentType.GroupMemberCancelMutedNotification: {
      const name = parseNotificationMsg<GroupMemberMutedTips>(msg)?.mutedUser?.nickname;
      const muted = msg.contentType === ContentType.GroupMemberMutedNotification;
      if (name) return muted ? `${name} 被禁言` : `${name} 被解除禁言`;
      return muted ? '有成员被禁言' : '有成员被解除禁言';
    }
    case ContentType.GroupMutedNotification:
      return '全员禁言已开启';
    case ContentType.GroupCancelMutedNotification:
      return '全员禁言已关闭';
    case ContentType.GroupMemberInfoSetNotification:
    case ContentType.GroupMemberSetToAdminNotification:
    case ContentType.GroupMemberSetToOrdinaryUserNotification: {
      const name = parseNotificationMsg<GroupMemberInfoSetTips>(msg)?.changedUser?.nickname;
      switch (msg.contentType) {
        case ContentType.GroupMemberInfoSetNotification:
          return name ? `${name} 的群昵称已更新` : '群成员资料已更新';
        case ContentType.GroupMemberSetToAdminNotification:
          return name ? `${name} 被设为管理员` : '新增管理员';
        default:
          return name ? `${name} 被取消管理员` : '已取消管理员';
      }
    }
    case ContentType.GroupInfoSetAnnouncementNotification:
      return '群公告已更新';
    case ContentType.GroupInfoSetNameNotification:
      return '群名称已更新';
    default:
      return '群通知';
  }
}

// 单条消息的纯文本展示（图片/文件等返回占位文案）
export function messageText(msg?: MessageLike): string {
  // 撤回后 SDK 会把摘要 content 清空、contentType 改写为 111 Revoke，
  // 必须先按类型判定，不能依赖 content 非空（否则会话列表摘要显示为空）
  if (
    msg?.contentType === ContentType.Revoke ||
    msg?.contentType === ContentType.MsgRevokeNotification
  ) {
    return '[已撤回]';
  }
  if (msg && isNotice(msg.contentType)) return noticeText(msg);
  const content = msg?.content;
  if (!content) return '';
  switch (msg?.contentType) {
    case ContentType.Text:
    case ContentType.AtText:
    case ContentType.AdvancedText:
    case ContentType.MarkdownText:
      return parseTextContent(content)?.text ?? content;
    case ContentType.Quote:
      return parseQuoteContent(content)?.text ?? content;
    case ContentType.Picture:
    case ContentType.Voice:
    case ContentType.Video:
    case ContentType.File:
    case ContentType.Location:
    case ContentType.Card:
    case ContentType.Merger:
      return messagePlaceholder(msg!.contentType, content);
    default:
      return content;
  }
}

function messagePlaceholder(contentType: number, content: string): string {
  switch (contentType) {
    case ContentType.Picture:
      return '[图片]';
    case ContentType.Voice:
      return '[语音]';
    case ContentType.Video:
      return '[视频]';
    case ContentType.File: {
      const file = parseFileContent(content);
      return file?.fileName ? `[文件] ${file.fileName}` : '[文件]';
    }
    case ContentType.Location:
      return '[位置]';
    case ContentType.Card:
      return '[名片]';
    case ContentType.Merger:
      return '[聊天记录]';
    default:
      return content;
  }
}

// 会话列表预览：截断到 max 个字符
export function messagePreview(msg: MessageLike | undefined, max = 30): string {
  const text = messageText(msg);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

// ———— 消息合并 ————

// undefined 不覆盖已有字段（避免回包只有部分字段时把内容清空）
function assignDefined(target: MsgData, source: MsgData): void {
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined) {
      (target as Record<string, unknown>)[key] = value;
    }
  }
}

function compareMessages(a: MsgData, b: MsgData): number {
  const aSeq = a.seq ?? 0;
  const bSeq = b.seq ?? 0;
  // 无 seq 的是本地乐观消息（发送回包不含 seq），必然最新，排在末尾；
  // 若按 seq=0 比较会被排到最前面，导致"发出去了却看不到"
  if (!aSeq || !bSeq) {
    if (!aSeq && !bSeq) return (a.sendTime ?? 0) - (b.sendTime ?? 0);
    return aSeq ? -1 : 1;
  }
  return aSeq - bSeq;
}

// 按 serverMsgID / clientMsgID 去重合并，返回排序后的新数组（不修改入参）
// 后到的字段覆盖先到的，但 undefined 不覆盖
export function mergeMessages(existing: MsgData[], incoming: MsgData[]): MsgData[] {
  const merged: MsgData[] = existing.map((msg) => ({ ...msg }));
  const byServer = new Map<string, MsgData>();
  const byClient = new Map<string, MsgData>();

  const index = (msg: MsgData): void => {
    if (msg.serverMsgID) byServer.set(msg.serverMsgID, msg);
    if (msg.clientMsgID) byClient.set(msg.clientMsgID, msg);
  };

  for (const msg of merged) index(msg);

  for (const msg of incoming) {
    const found =
      (msg.serverMsgID ? byServer.get(msg.serverMsgID) : undefined) ??
      (msg.clientMsgID ? byClient.get(msg.clientMsgID) : undefined);
    if (found) {
      assignDefined(found, msg);
      index(found);
      continue;
    }
    const copy = { ...msg };
    merged.push(copy);
    index(copy);
  }

  return merged.sort(compareMessages);
}
