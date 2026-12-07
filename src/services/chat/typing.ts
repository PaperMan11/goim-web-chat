// 正在输入信号发送编排：仅单聊 + 停顿防抖 + 按会话节流。
// 协议（113 Typing）没有"停止输入"信号，接收方靠 6s 超时与真实消息到达清除；
// 发送失败静默忽略（断线 / IM 未就绪时 best-effort，不影响输入）。

import { SessionType, type Conversation } from '@goim/web-sdk';

import { sendTyping } from '@/im/message';
import { targetOfConversation } from '@/services/chat/send';

// 防抖：停顿该时长才真正发送——敲几个字马上发消息的短输入不应触发"正在输入"
const TYPING_SEND_DELAY = 1_000;
// 节流：已发出后按该间隔续期，需小于接收方展示超时（stores/chat.ts 6s）
const TYPING_SEND_INTERVAL = 3_000;

const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
const lastSentAt = new Map<string, number>();

export function notifyTyping(conv: Conversation): void {
  // 产品决定：仅单聊发送正在输入信号
  const isC2C =
    (conv.conversationType ?? (conv.groupID ? SessionType.Group : SessionType.C2C)) ===
    SessionType.C2C;
  if (!isC2C || !conv.conversationID) return;

  const conversationID = conv.conversationID;
  // 持续打字反复重置防抖；停顿 TYPING_SEND_DELAY 后才到发送点。
  // 已发出的信号由接收方 6s 超时兜底，这里把发送推迟到 3s 节流边界之后。
  const prev = pendingTimers.get(conversationID);
  if (prev) clearTimeout(prev);
  const dueAt = (lastSentAt.get(conversationID) ?? 0) + TYPING_SEND_INTERVAL;
  const delay = Math.max(TYPING_SEND_DELAY, dueAt - Date.now());
  pendingTimers.set(
    conversationID,
    setTimeout(() => {
      pendingTimers.delete(conversationID);
      void sendTypingSignal(conv);
    }, delay),
  );
}

// 发送消息 / 清空输入框 / 切换会话时取消待发信号：
// 停顿窗口内的短输入与草稿恢复都不该让对面看到"正在输入"
export function cancelTyping(conversationID: string): void {
  const timer = pendingTimers.get(conversationID);
  if (!timer) return;
  clearTimeout(timer);
  pendingTimers.delete(conversationID);
}

async function sendTypingSignal(conv: Conversation): Promise<void> {
  const conversationID = conv.conversationID;
  const target = targetOfConversation(conv);
  if (!conversationID || !target) return;
  lastSentAt.set(conversationID, Date.now());
  try {
    await sendTyping(target);
  } catch {
    // best-effort：WS 未就绪 / 断线时静默失败
  }
}
