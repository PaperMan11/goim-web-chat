// 消息发送编排：构造乐观消息、调用 SDK、失败置为 Failed。

import {
  ContentType,
  MsgStatus,
  parseAtTextContent,
  SessionType,
  type AtUser,
  type Conversation,
  type MsgData,
} from '@goim/web-sdk';

import { buildAtTextMessage, buildFileMessage, buildImageMessage, buildQuoteMessage, buildTextMessage, parseFileContent, parseImageContent, sendMessage } from '@/im/message';
import { uploadAttachment, type UploadResult } from '@/services/chat/upload';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { isImageMime, validateAttachment } from '@/utils/file';
import { MAX_TEXT_MESSAGE_LENGTH, messageText } from '@/utils/message';

export interface MessageTarget {
  sessionType: number;
  userID?: string;
  groupID?: string;
}

function newClientMsgID(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `c_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function targetOfConversation(conv: Conversation): MessageTarget | undefined {
  const inferred =
    conv.conversationType ?? (conv.groupID ? SessionType.Group : SessionType.C2C);
  if (inferred === SessionType.Group) {
    return conv.groupID ? { sessionType: inferred, groupID: conv.groupID } : undefined;
  }
  return conv.userID ? { sessionType: inferred, userID: conv.userID } : undefined;
}

// 乐观插入 → 发送 → 回包/失败 共用编排：构造好的 MsgData 已含 conversationID
async function sendPrebuiltMessage(msg: MsgData): Promise<void> {
  const chat = useChatStore();
  const clientMsgID = msg.clientMsgID as string;
  chat.upsertMessages([msg]);
  try {
    const resp = await sendMessage(msg);
    chat.upsertMessages([
      {
        clientMsgID,
        serverMsgID: resp.serverMsgID,
        sendTime: resp.sendTime,
        status: MsgStatus.SendSuccess,
        conversationID: msg.conversationID,
      },
    ]);
  } catch (err) {
    chat.upsertMessages([
      { clientMsgID, status: MsgStatus.SendFailed, conversationID: msg.conversationID },
    ]);
    throw err;
  }
}

export async function sendTextMessage(conv: Conversation, text: string): Promise<void> {
  // 输入框已限制 maxlength，这里兜住其它入口（脚本、粘贴、草稿恢复）
  if (text.length > MAX_TEXT_MESSAGE_LENGTH) {
    throw new Error(`单条消息最多 ${MAX_TEXT_MESSAGE_LENGTH} 字`);
  }
  const conversationID = conv.conversationID;
  const target = targetOfConversation(conv);
  if (!conversationID || !target) throw new Error('会话缺少发送目标');

  // 乐观消息与上线消息同一份 MsgData：buildTextMessage 内已填发送者昵称/头像，
  // 接收方收到后可热更新资料缓存
  const msg = buildTextMessage(target, text, { clientMsgID: newClientMsgID() });
  msg.conversationID = conversationID;
  await sendPrebuiltMessage(msg);
}

// @消息发送：contentType=AtText(106)，content 含 text + atUsers，顶层 atUserIDList
export async function sendAtTextMessage(
  conv: Conversation,
  text: string,
  atUsers: AtUser[],
): Promise<void> {
  if (text.length > MAX_TEXT_MESSAGE_LENGTH) {
    throw new Error(`单条消息最多 ${MAX_TEXT_MESSAGE_LENGTH} 字`);
  }
  const conversationID = conv.conversationID;
  const target = targetOfConversation(conv);
  if (!conversationID || !target) throw new Error('会话缺少发送目标');

  const msg = buildAtTextMessage(target, text, atUsers, { clientMsgID: newClientMsgID() });
  msg.conversationID = conversationID;
  await sendPrebuiltMessage(msg);
}

// 引用消息发送：contentType=Quote(114)，content 含回复 text + quoted 消息摘要
export async function sendQuoteMessage(
  conv: Conversation,
  text: string,
  quoted: MsgData,
): Promise<void> {
  if (text.length > MAX_TEXT_MESSAGE_LENGTH) {
    throw new Error(`单条消息最多 ${MAX_TEXT_MESSAGE_LENGTH} 字`);
  }
  const conversationID = conv.conversationID;
  const target = targetOfConversation(conv);
  if (!conversationID || !target) throw new Error('会话缺少发送目标');

  // 被引用消息的展示摘要（text / [图片] / [文件] …），用于 QuoteMessage.text
  const quotedDigest = messageText(quoted);
  const msg = buildQuoteMessage(target, text, quoted, quotedDigest, {
    clientMsgID: newClientMsgID(),
  });
  msg.conversationID = conversationID;
  await sendPrebuiltMessage(msg);
}

// 失败消息重试：AtText 重发需保留 @ 信息（sendTextMessage 会丢 atUsers）
export async function retryMessage(msg: MsgData): Promise<void> {
  const conv = useChatStore().conversations.find(
    (item) => item.conversationID === msg.conversationID,
  );
  if (!conv || !msg.content) throw new Error('会话已不存在，无法重试');
  if (msg.contentType === ContentType.AtText) {
    const atUsers = parseAtTextContent(msg.content)?.atUsers ?? [];
    if (atUsers.length) {
      await sendAtTextMessage(conv, messageText(msg), atUsers);
      return;
    }
  }
  await sendTextMessage(conv, messageText(msg));
}

// ———— 附件消息（图片 / 文件）——

export interface AttachmentProgress {
  bytes: number;
  total: number;
}

export interface SendAttachmentOptions {
  onProgress?: (progress: AttachmentProgress) => void;
}

export async function sendAttachment(
  conv: Conversation,
  file: File,
  options: SendAttachmentOptions = {},
): Promise<void> {
  const chat = useChatStore();
  const conversationID = conv.conversationID;
  const target = targetOfConversation(conv);
  if (!conversationID || !target) throw new Error('会话缺少发送目标');

  // 1) 按文件类型自动选 purpose：图片 → chat_image，其他 → chat_file
  const isImage = isImageMime(file.type);
  const purpose = isImage ? 'chat_image' : 'chat_file';

  // 2) 校验（purpose 感知的 MIME / 大小白名单）
  const err = validateAttachment(purpose, { mime: file.type || 'application/octet-stream', size: file.size });
  if (err) throw new Error(err);

  // 3) 上传（带进度 + conversationId，后端会校验会话成员）
  const upload: UploadResult = await uploadAttachment(file, {
    purpose,
    conversationId: purpose === 'chat_image' || purpose === 'chat_file' ? conversationID : undefined,
    onProgress: (bytes, total) => options.onProgress?.({ bytes, total }),
  });

  // 4) 构造乐观消息
  const optimistic = await (async () => {
    if (isImage) {
      // 聊天图片：ContentType.Picture (102)
      const { width, height } = await tryReadImageSize(file).catch(() => ({ width: undefined, height: undefined }));
      return buildImageMessage(target, {
        fileId: upload.fileId,
        objectKey: upload.objectKey,
        origPictureElem: {
          fileSize: upload.size,
          type: upload.mime,
          width,
          height,
        },
      });
    }
    // 聊天文件：ContentType.File (105)
    return buildFileMessage(target, {
      fileId: upload.fileId,
      objectKey: upload.objectKey,
      fileName: file.name,
      fileSize: upload.size,
      mime: upload.mime,
    });
  })();
  optimistic.conversationID = conversationID;
  optimistic.recvID = target.userID ?? target.groupID;
  optimistic.groupID = target.groupID;
  optimistic.sendID = useAuthStore().userId;

  // 5) 乐观插入 → send → 回包 / 失败
  chat.upsertMessages([optimistic]);

  try {
    const resp = await sendMessage(optimistic);
    chat.upsertMessages([
      {
        clientMsgID: optimistic.clientMsgID,
        serverMsgID: resp.serverMsgID,
        sendTime: resp.sendTime,
        status: MsgStatus.SendSuccess,
        conversationID,
      },
    ]);
  } catch (err) {
    chat.upsertMessages([
      { clientMsgID: optimistic.clientMsgID, status: MsgStatus.SendFailed, conversationID },
    ]);
    throw err;
  }
}

// 从 File 读取图片天然宽高（FileReader → Image.onload）
function tryReadImageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });
}
