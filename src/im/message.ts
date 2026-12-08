// 消息能力封装：发送、乐观消息构造、本地/服务端历史、已读与撤回。

import {
  atUserIDs,
  buildAtTextContent,
  buildQuoteContent,
  buildTextContent,
  ContentType,
  isAtAll,
  AtAllTag,
  MsgFrom,
  MsgOptionPreset,
  MsgStatus,
  SessionType,
  type AtUser,
  type MsgData,
  type SendMsgResp,
  type SendTarget,
} from '@goim/web-sdk';

import { requireIM, getSenderProfile } from './client';
import {
  parseFileContent,
  parseImageContent,
  type FileMessageContent,
  type ImageMessageContent,
} from '@/utils/messageContent';

// 内容解析与类型已归入 utils/messageContent（纯函数），此处 re-export 保持既有引用可用
export { parseFileContent, parseImageContent };
export type { FileMessageContent, ImageMessageContent };

export function sendText(
  target: SendTarget,
  text: string,
  clientMsgID?: string,
): Promise<SendMsgResp> {
  return requireIM().messages.sendText(target, text, { clientMsgID });
}

// 发送现成 MsgData（图片/文件等自定义消息由调用方构造）
export function sendMessage(msg: MsgData): Promise<SendMsgResp> {
  return requireIM().messages.send(msg);
}

// 发送正在输入信号（contentType=113）：由 services/chat/typing 节流调用。
// 协议上不落库/不计未读/不更新会话，仅在线异步下发；断线或未就绪时抛错由调用方静默
export async function sendTyping(target: SendTarget): Promise<void> {
  await requireIM().messages.sendTyping(target);
}

// 本地缓存历史：走 Local.ListMsgs，取最新 limit 条（seq 降序，需先等待 EventSyncFinish）
export async function loadLocalMessages(
  conversationID: string,
  limit = 100,
): Promise<MsgData[]> {
  const page = await requireIM().local.listMsgs(conversationID, 0, limit);
  return page.items;
}

export interface PullHistoryOptions {
  // 拉更早的消息：seq 小于该值
  beforeSeq?: number;
  // 拉更新的消息：seq 大于该值
  afterSeq?: number;
  pageSize?: number;
}

// 服务端历史分页（sdk-core 已实现，js 走 pullBySeq 按 seq 区间拉取）
// 返回顺序由 order 决定：向前翻页为降序，调用方用 mergeMessages 统一排序
export async function pullHistory(
  conversationID: string,
  options: PullHistoryOptions = {},
): Promise<MsgData[]> {
  const pageSize = options.pageSize ?? 20;
  const instance = requireIM();

  if (options.beforeSeq !== undefined) {
    return instance.messages.pullBySeq(
      conversationID,
      0,
      Math.max(0, options.beforeSeq - 1),
      pageSize,
      1,
    );
  }
  if (options.afterSeq !== undefined) {
    return instance.messages.pullBySeq(
      conversationID,
      options.afterSeq + 1,
      Number.MAX_SAFE_INTEGER,
      pageSize,
      0,
    );
  }
  // 默认拉最新一页
  return instance.messages.pullBySeq(
    conversationID,
    0,
    Number.MAX_SAFE_INTEGER,
    pageSize,
    1,
  );
}

export function markConversationRead(
  conversationID: string,
  hasReadSeq: number,
  seqs: number[] = [],
): Promise<void> {
  return requireIM().messages.markRead(conversationID, hasReadSeq, seqs);
}

export function revokeMessage(conversationID: string, seq: number): Promise<void> {
  return requireIM().messages.revoke(conversationID, seq);
}

// 删除消息：默认仅自己不可见；syncOther=true 为「对所有人删除」（群管理员）
export function deleteMessages(
  conversationID: string,
  seqs: number[],
  opt: { syncSelf?: boolean; syncOther?: boolean } = {},
): Promise<void> {
  return requireIM().messages.delete(conversationID, seqs, {
    isSyncSelf: opt.syncSelf ?? true,
    isSyncOther: opt.syncOther ?? false,
  });
}

// ———— 构造乐观消息 ————

function newClientMsgID(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `c_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function applyTarget(msg: MsgData, target: SendTarget): void {
  msg.sessionType = target.sessionType;
  if (target.sessionType === SessionType.Group) {
    if (!target.groupID) throw new Error('群聊消息必须提供 groupID');
    msg.groupID = target.groupID;
    msg.recvID = target.groupID;
  } else {
    if (!target.userID) throw new Error('单聊消息必须提供 userID');
    msg.recvID = target.userID;
  }
}

// 填入发送者最新昵称/头像：协议 MsgData 自带 senderNickname/senderFaceURL，
// 接收方据此热更新资料缓存，会话列表与气泡无需等 biz TTL 过期。
// 资料未加载完成时字段为空串，协议允许缺省。
function applySenderProfile(msg: MsgData): void {
  const profile = getSenderProfile();
  msg.senderNickname = profile.nickname ?? '';
  msg.senderFaceURL = profile.avatarUrl ?? '';
}

// 构造文本消息（content 为 buildTextContent 的 JSON，与 SDK sendText 同构）
export function buildTextMessage(
  target: SendTarget,
  text: string,
  opts: { clientMsgID?: string } = {},
): MsgData {
  const instance = requireIM();
  const now = Date.now();
  const msg: MsgData = {
    clientMsgID: opts.clientMsgID ?? newClientMsgID(),
    sendID: instance.requireUserID(),
    senderPlatformID: instance.platformID,
    msgFrom: MsgFrom.User,
    contentType: ContentType.Text,
    content: buildTextContent(text),
    options: { ...MsgOptionPreset.Normal },
    createTime: now,
    sendTime: now,
    status: MsgStatus.Sending,
  };
  applySenderProfile(msg);
  applyTarget(msg, target);
  return msg;
}

// 构造 @消息（contentType=106 AtText）：content 为 {"text","atUsers"}，
// 顶层 atUserIDList 与之同步（@所有人时末尾追加 AtAllTag，见 protocol-message.md §3.6）
export function buildAtTextMessage(
  target: SendTarget,
  text: string,
  atUsers: AtUser[],
  opts: { clientMsgID?: string } = {},
): MsgData {
  const instance = requireIM();
  const now = Date.now();
  const msg: MsgData = {
    clientMsgID: opts.clientMsgID ?? newClientMsgID(),
    sendID: instance.requireUserID(),
    senderPlatformID: instance.platformID,
    msgFrom: MsgFrom.User,
    contentType: ContentType.AtText,
    content: buildAtTextContent(text, atUsers),
    atUserIDList: isAtAll(atUsers)
      ? [...atUserIDs(atUsers), AtAllTag]
      : atUserIDs(atUsers),
    options: { ...MsgOptionPreset.Normal },
    createTime: now,
    sendTime: now,
    status: MsgStatus.Sending,
  };
  applySenderProfile(msg);
  applyTarget(msg, target);
  return msg;
}

// 构造图片消息（content 为 ImageMessageContent 的 JSON 字符串，遵循 PictureContent 协议结构）
export function buildImageMessage(
  target: SendTarget,
  image: ImageMessageContent,
  opts: { clientMsgID?: string } = {},
): MsgData {
  const instance = requireIM();
  const now = Date.now();
  const msg: MsgData = {
    clientMsgID: opts.clientMsgID ?? newClientMsgID(),
    sendID: instance.requireUserID(),
    senderPlatformID: instance.platformID,
    msgFrom: MsgFrom.User,
    contentType: ContentType.Picture,
    content: JSON.stringify(image),
    createTime: now,
    sendTime: now,
    status: MsgStatus.Sending,
  };
  applySenderProfile(msg);
  applyTarget(msg, target);
  return msg;
}

// 构造文件消息（content 为 FileMessageContent 的 JSON 字符串，遵循 FileContent 协议结构）
export function buildFileMessage(
  target: SendTarget,
  file: FileMessageContent,
  opts: { clientMsgID?: string } = {},
): MsgData {
  const instance = requireIM();
  const now = Date.now();
  const msg: MsgData = {
    clientMsgID: opts.clientMsgID ?? newClientMsgID(),
    sendID: instance.requireUserID(),
    senderPlatformID: instance.platformID,
    msgFrom: MsgFrom.User,
    contentType: ContentType.File,
    content: JSON.stringify(file),
    createTime: now,
    sendTime: now,
    status: MsgStatus.Sending,
  };
  applyTarget(msg, target);
  return msg;
}

// 构造引用消息（content 为 buildQuoteContent 的 JSON，ContentType.Quote=114）
// quotedText 是被引用消息的展示摘要（text/[图片]/[文件] 等），用于接收方预览。
export function buildQuoteMessage(
  target: SendTarget,
  replyText: string,
  quoted: MsgData,
  quotedText: string,
  opts: { clientMsgID?: string } = {},
): MsgData {
  const instance = requireIM();
  const now = Date.now();
  const msg: MsgData = {
    clientMsgID: opts.clientMsgID ?? newClientMsgID(),
    sendID: instance.requireUserID(),
    senderPlatformID: instance.platformID,
    msgFrom: MsgFrom.User,
    contentType: ContentType.Quote,
    content: buildQuoteContent(replyText, {
      clientMsgID: quoted.clientMsgID,
      seq: quoted.seq,
      contentType: quoted.contentType,
      content: quoted.content,
      sendID: quoted.sendID,
      sendTime: quoted.sendTime ?? quoted.createTime,
      senderNickname: quoted.senderNickname,
    }),
    options: { ...MsgOptionPreset.Normal },
    createTime: now,
    sendTime: now,
    status: MsgStatus.Sending,
  };
  // elmType/text 放 content 里用于展示，但 QuoteMessage 类型本身没有这俩字段，
  // 只有 SDK content.ts 的 QuoteMessage 扩展接口有。不过 SDK buildQuoteContent
  // 不写它们，需要手动写进去。
  try {
    const parsed = JSON.parse(msg.content ?? '{}') as Record<string, unknown>;
    const qm = (parsed.quoteMessage ?? {}) as Record<string, unknown>;
    qm.elmType = quoted.contentType;
    qm.text = quotedText;
    parsed.quoteMessage = qm;
    msg.content = JSON.stringify(parsed);
  } catch {
    /* ignore — SDK content 一定是合法 JSON */
  }
  applySenderProfile(msg);
  applyTarget(msg, target);
  return msg;
}

// 合并逻辑见 @/utils/message 的 mergeMessages（纯数据处理，不依赖 SDK 实例）
