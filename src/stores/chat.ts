// 会话与消息状态：会话列表、当前会话、消息缓存、未读、草稿。

import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  ContentType,
  ConversationGroupStatus,
  MsgStatus,
  SessionType,
  parseConversationID,
  type Conversation,
  type MsgData,
  type SendMsgResp,
} from '@goim/web-sdk';

import { useAuthStore } from '@/stores/auth';

import {
  getUnreadCount,
  isIMLoggedIn,
  listLocalConversations,
  loadConversationMessages,
  loadMoreConversationHistory,
  markReadUpTo,
} from '@/services/chat/conversation';
import { mergeMessages } from '@/utils/message';

const DRAFT_KEY = 'goim_chat_drafts';

function loadDrafts(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export const useChatStore = defineStore('chat', () => {
  // 会话列表：来自 SDK local.listConversations（纯本地读取），
  // 会话变更/新消息推送后由 loadCachedConversations 或 upsertConversations 增量合并。
  const conversations = ref<Conversation[]>([]);
  // 当前选中的会话 ID，与路由 /chat/:conversationID 双向同步。
  const activeConversationID = ref('');
  // 消息缓存：按 conversationID 分组，loadConversationMessages / upsertMessages 写入，
  // 新消息推送与发送回包都走 upsertMessages → mergeMessages 去重合并。
  const messagesByConversation = ref<Record<string, MsgData[]>>({});
  // 各会话未读数：异步调用 SDK local.unreadCount 填入，是下界（本地不完整时偏小）。
  const unread = ref<Record<string, number>>({});
  // 草稿：localStorage 持久化，按 conversationID 隔离，Composer 失焦自动保存。
  const drafts = ref<Record<string, string>>(loadDrafts());
  // 已读上报水位：每个会话上次成功 markReadUpTo 上报到服务端的 seq，
  // 只有新 seq > 这个水位才再次上报，避免心跳式重复请求。
  const lastMarkedReadSeq = ref<Record<string, number>>({});
  // 页面可见性：浏览器 tab 不可见时暂停自动已读（新消息仍计未读），
  // 恢复可见且仍停留在会话上时补一次 markActiveRead。
  const isPageVisible = ref(document.visibilityState === 'visible');
  // 上滑加载历史的状态：per-conversation，防重复触发，且记录到底标记
  const historyLoading = ref<Record<string, boolean>>({});
  const noMoreHistory = ref<Record<string, boolean>>({});
  // 输入框引用回复状态：按会话隔离存储——切会话时各自保留（不会丢引用，
  // 也不会因为跨会话看不到原消息导致预览降级）。
  // 写入口：setReplyingQuoteFor / clearReplyingQuoteFor；读入口：activeReplyingQuote（当前会话）。
  const replyingQuoteByConversation = ref<Record<string, MsgData | null>>({});
  // 正在输入状态：conversationID → userID → 过期时间戳（毫秒）。仅单聊有值。
  // 协议（113 Typing）没有"停止输入"信号，靠 6s 超时自动清除；
  // 收到该用户真实消息时由 loginFlow 调 clearTyping 立即清除。
  const typingByConversation = ref<Record<string, Record<string, number>>>({});
  const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  // 仅从 conversationID 推导最小 Conversation（用于会话还没进本地列表的首聊/调试场景）
  function deriveConversationFromID(conversationID: string): Conversation | undefined {
    const parsed = parseConversationID(conversationID);
    if (parsed.kind === 'unknown') return undefined;

    if (parsed.kind === 'c2c' && parsed.userIDs) {
      const me = useAuthStore().userId;
      const peer = parsed.userIDs.find((id) => id !== me) ?? parsed.userIDs[0];
      return {
        conversationID,
        conversationType: SessionType.C2C,
        userID: peer,
      } as Conversation;
    }
    if (
      (parsed.kind === 'group' || parsed.kind === 'superGroup') &&
      parsed.groupID
    ) {
      return {
        conversationID,
        conversationType: SessionType.Group,
        groupID: parsed.groupID,
      } as Conversation;
    }
    return undefined;
  }

  // 重复点入同一会话时路由不变、消息数不变，用递增计数通知 MessageList 滚到最新
  const scrollToLatestTick = ref(0);

  function requestScrollToLatest(): void {
    scrollToLatestTick.value += 1;
  }

  const activeConversation = computed<Conversation | undefined>(() => {
    const id = activeConversationID.value;
    if (!id) return undefined;
    const found = conversations.value.find((c) => c.conversationID === id);
    if (found) return found;

    // 调试/首聊场景：会话还没进本地列表，按 conversationID 推导最小 Conversation
    return deriveConversationFromID(id);
  });
  const activeMessages = computed(
    () => messagesByConversation.value[activeConversationID.value] ?? [],
  );
  const totalUnread = computed(() =>
    Object.values(unread.value).reduce((sum, n) => sum + (n || 0), 0),
  );

  // 与 Local.ListConversations 一致：置顶优先 + 最后消息时间倒序
  function sortConversations(): void {
    conversations.value.sort(
      (a, b) =>
        Number(b.isPinned ?? false) - Number(a.isPinned ?? false) ||
        (b.latestMsgSendTime ?? 0) - (a.latestMsgSendTime ?? 0),
    );
  }

  function upsertConversations(list: Conversation[]): void {
    for (const conv of list) {
      if (!conv?.conversationID) continue;
      // groupStatus=0（在群）时 SDK 序列化会省略该字段，整对象合并无法把内存中的
      // 旧值（退群 1 / 解散 2）复位，重新入群后会被一直判为非群成员。合并前显式
      // 归一：字段缺失即 Normal，退群/解散仍以显式值保留。
      const next: Conversation = {
        ...conv,
        groupStatus: conv.groupStatus ?? ConversationGroupStatus.Normal,
      };
      const index = conversations.value.findIndex(
        (item) => item.conversationID === next.conversationID,
      );
      if (index >= 0) {
        conversations.value[index] = { ...conversations.value[index], ...next };
      } else {
        conversations.value.push({ ...next });
      }
    }
    sortConversations();
  }

  function removeConversation(conversationID: string): void {
    conversations.value = conversations.value.filter(
      (conv) => conv.conversationID !== conversationID,
    );
    delete messagesByConversation.value[conversationID];
    // 该会话的"正在输入"状态与到期定时器一并清理
    for (const userID of Object.keys(typingByConversation.value[conversationID] ?? {})) {
      clearTyping(conversationID, userID);
    }
  }

  // 群会话状态：读 SDK Conversation.groupStatus（0 在群 / 1 已退群或被移出 / 2 群已解散）。
  // 服务端对正常在群的会话省略该字段，这里统一归一为 Normal；本地会话列表没有该群时
  // 返回 undefined，由调用方回退本地群投影判断。
  function groupStatusOf(groupID: string): number | undefined {
    const conv = conversations.value.find((item) => item.groupID === groupID);
    return conv ? (conv.groupStatus ?? ConversationGroupStatus.Normal) : undefined;
  }

  // 本地即时改写群会话状态：退群 / 免审批入群后先于服务端会话更新事件生效，
  // 事件到达后由 loadCachedConversations 以本地库中的最新状态覆盖。
  function setGroupStatus(groupID: string, status: number): void {
    conversations.value = conversations.value.map((conv) =>
      conv.groupID === groupID ? { ...conv, groupStatus: status } : conv,
    );
  }

  // 乐观消息没有 conversationID 时无法归属会话，直接忽略，避免串会话
  function upsertMessages(list: MsgData[]): void {
    const groups: Record<string, MsgData[]> = {};
    for (const msg of list) {
      const id = msg.conversationID;
      if (!id) continue;
      (groups[id] ??= []).push(msg);
    }
    for (const [id, msgs] of Object.entries(groups)) {
      messagesByConversation.value[id] = mergeMessages(
        messagesByConversation.value[id] ?? [],
        msgs,
      );
    }
  }

  // 发送回包：补 serverMsgID / sendTime 并把状态改为成功
  function markSent(resp: SendMsgResp): void {
    for (const list of Object.values(messagesByConversation.value)) {
      const index = list.findIndex((msg) => msg.clientMsgID === resp.clientMsgID);
      if (index < 0) continue;
      list[index] = {
        ...list[index],
        serverMsgID: resp.serverMsgID,
        sendTime: resp.sendTime,
        status: MsgStatus.SendSuccess,
      };
      return;
    }
  }

  function markFailed(clientMsgID: string): void {
    for (const list of Object.values(messagesByConversation.value)) {
      const index = list.findIndex((msg) => msg.clientMsgID === clientMsgID);
      if (index < 0) continue;
      list[index] = { ...list[index], status: MsgStatus.SendFailed };
      return;
    }
  }

  // 撤回通知（2101）：消息保留，标记 status=4 并把 contentType 改写为 111 Revoke，
  // 让「撤回」在数据层有独立标识（删除走 markDeleted 直接移除行，不共享此路径）。
  // 会话摘要由 SDK 侧按本地最新消息重算并发 EventConversationUpdate，宿主无需关心。
  function markRevoked(conversationID: string, seq: number, clientMsgID?: string): void {
    const list = messagesByConversation.value[conversationID];
    if (!list) return;
    const index = list.findIndex(
      (msg) =>
        (seq > 0 && msg.seq === seq) || Boolean(clientMsgID && msg.clientMsgID === clientMsgID),
    );
    if (index < 0) return;
    list[index] = {
      ...list[index],
      status: MsgStatus.HasDeleted,
      contentType: ContentType.Revoke,
      content: '已撤回',
    };
  }

  // 删除通知（2102）/ 主动删除：SDK 已把对应行从本地库物理删除，这里同步移除内存消息。
  // 与撤回（2101，保留行并标记 status=4 展示「撤回了一条消息」）不同，删除不保留占位。
  function markDeleted(conversationID: string, seqs: number[]): void {
    const targets = new Set(seqs);
    const list = messagesByConversation.value[conversationID];
    if (!list?.length) return;
    messagesByConversation.value[conversationID] = list.filter(
      (msg) => !(msg.seq && targets.has(msg.seq as number)),
    );
  }

  // 只读本地缓存渲染会话列表：全量数据由 SDK 同步负责落库，
  // 登录后 / 同步完成 / 会话变更事件都走这里重新读本地。
  // 并发刷新（连续消息触发多次）时只应用最新一次快照，避免旧摘要覆盖新摘要。
  // conversationIDs 是本次变更的会话（1300 / SDK 摘要刷新事件携带），只用来
  // 收窄未读刷新范围；列表仍整体重读，保证新建会话与置顶/时间重排正确。
  let cachedLoadSeq = 0;
  async function loadCachedConversations(conversationIDs?: string[]): Promise<void> {
    const seq = ++cachedLoadSeq;
    const list = await listLocalConversations();
    if (seq !== cachedLoadSeq) return;
    if (list.length) upsertConversations(list);
    // 未读同步：用 SDK Local.UnreadCount(id) 逐个推消息表推导——
    // Conversation.unreadCount 是会话表存的字段，SDK 在消息补拉后不更新它，
    // 必须从消息表 isRead 标记精确推导。用并发避免串行等待。
    const ids = conversationIDs?.length
      ? conversationIDs
      : list.map((c) => c.conversationID).filter((id): id is string => Boolean(id));
    if (ids.length) {
      await Promise.all(ids.map((id) => refreshUnreadFor(id)));
    }
  }

  // —— 内存未读操作（零 DB 等待）——

  // 非 active 会话收到新消息：直接内存 +N，零 DB 等待。
  // NewMsg 推送时消息已落本地，SDK Local.UnreadCount 下一次 DB 读会正确算出，
  // 漂移校准由 loadCachedConversations（1300 / SyncFinish / 重连）覆盖。
  function bumpUnread(conversationID: string, delta = 1): void {
    if (!conversationID) return;
    unread.value[conversationID] = (unread.value[conversationID] ?? 0) + delta;
  }

  // —— 正在输入状态（仅单聊；群聊信号已在事件层丢弃）——

  // 展示超时需大于发送节流周期（services/chat/typing 为 3s），避免"闪一下就消失"
  const TYPING_EXPIRE_MS = 6_000;

  function setTyping(conversationID: string, userID: string): void {
    if (!conversationID || !userID) return;
    typingByConversation.value = {
      ...typingByConversation.value,
      [conversationID]: {
        ...(typingByConversation.value[conversationID] ?? {}),
        [userID]: Date.now() + TYPING_EXPIRE_MS,
      },
    };
    const key = `${conversationID}|${userID}`;
    const prev = typingTimers.get(key);
    if (prev) clearTimeout(prev);
    typingTimers.set(
      key,
      setTimeout(() => clearTyping(conversationID, userID), TYPING_EXPIRE_MS + 100),
    );
  }

  function clearTyping(conversationID: string, userID: string): void {
    const entry = typingByConversation.value[conversationID];
    if (!entry || entry[userID] === undefined) return;
    const key = `${conversationID}|${userID}`;
    const timer = typingTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      typingTimers.delete(key);
    }
    const next = { ...entry };
    delete next[userID];
    const convMap = { ...typingByConversation.value };
    if (Object.keys(next).length) convMap[conversationID] = next;
    else delete convMap[conversationID];
    typingByConversation.value = convMap;
  }

  function typingUsersOf(conversationID: string): string[] {
    const entry = typingByConversation.value[conversationID];
    if (!entry) return [];
    const now = Date.now();
    return Object.keys(entry).filter((id) => entry[id] > now);
  }

  // 当前会话正在输入的用户列表（单聊至多 1 人）
  const activeTypingUsers = computed(() => typingUsersOf(activeConversationID.value));

  // SDK 本地未读：不发网络请求，缓存不完整时结果为下界
  async function refreshUnreadFor(conversationID: string): Promise<void> {
    const count = await getUnreadCount(conversationID);
    if (count !== undefined) unread.value[conversationID] = count;
  }

  // 本地未读：传入会话 ID 时只刷新这些（新消息到达避免全量扫描），不传刷新全部
  // 用 Promise.all 并发 DB 读，避免串行等待
  async function refreshUnread(conversationIDs?: string[]): Promise<void> {
    if (!isIMLoggedIn()) return;
    const ids = conversationIDs?.length
      ? conversationIDs
      : conversations.value
          .map((conv) => conv.conversationID)
          .filter((id): id is string => Boolean(id));
    await Promise.all(ids.map((id) => refreshUnreadFor(id)));
  }

  async function openConversation(conversationID: string): Promise<void> {
    activeConversationID.value = conversationID;
    // replyingQuoteByConversation 是按会话隔离存储的，openConversation 不主动清除
    // 当前会话的引用——用户在会话 A 选好引用后切到会话 B 再切回 A，引用仍在。
    // 仅"已缓存且非空"才直接复用：空数组（例如曾整体删除）也要重新加载，
    // 否则会永久卡在空列表。SDK 未就绪时读到空也不会写入缓存，下次调用会重试。
    if ((messagesByConversation.value[conversationID]?.length ?? 0) > 0) return;

    const list = await loadConversationMessages(conversationID, 100);
    if (list.length) {
      upsertMessages(list.map((msg) => ({ ...msg, conversationID })));
    }
    // 换会话时重置历史状态，新会话从头翻
    delete noMoreHistory.value[conversationID];
    delete historyLoading.value[conversationID];
  }

  function setReplyingQuote(conversationID: string, msg: MsgData | null): void {
    if (msg) {
      replyingQuoteByConversation.value[conversationID] = msg;
    } else {
      delete replyingQuoteByConversation.value[conversationID];
    }
  }

  const activeReplyingQuote = computed<MsgData | null>(() => {
    const id = activeConversationID.value;
    return id ? replyingQuoteByConversation.value[id] ?? null : null;
  });

  // 重读当前会话的本地最新窗口并按 clientMsgID 合并进内存：
  // 用于登录就绪 / 同步完成 / 断线重连（离线消息已由 SDK 落本地，但同步过程
  // 不逐条推送 NewMsg）。合并幂等，重复调用不会产生重复消息。
  async function refreshActiveConversation(): Promise<void> {
    const conversationID = activeConversationID.value;
    if (!conversationID) return;

    const list = await loadConversationMessages(conversationID, 100);
    // 本地暂未落库时 list 为空，这里不提前 return：不写缓存（保持 undefined），
    // 后续同步/重连事件仍会再次调用本函数，避免"读空一次就永久放弃"。
    if (list.length) {
      upsertMessages(list.map((msg) => ({ ...msg, conversationID })));
    }
    await markActiveRead();
  }

  // 上滑到底部触发历史加载：取当前列表最早一条的 seq 作为 beforeSeq，
  // prepend 到 messagesByConversation 头部；返回 appended 数量 + 是否到底
  // 供 MessageList 维持滚动锚点（prepend 后用户看到的那条不能跳）
  async function loadMoreHistory(
    conversationID?: string,
  ): Promise<{ appended: number; noMore: boolean }> {
    const id = conversationID ?? activeConversationID.value;
    if (!id) return { appended: 0, noMore: true };
    if (historyLoading.value[id]) return { appended: 0, noMore: false };
    if (noMoreHistory.value[id]) return { appended: 0, noMore: true };

    const list = messagesByConversation.value[id] ?? [];
    const oldestSeq = list.reduce(
      (min, msg) => Math.min(min, msg.seq ?? Number.MAX_SAFE_INTEGER),
      Number.MAX_SAFE_INTEGER,
    );
    // 当前没有任何带 seq 的消息（首次打开空会话），没有更历史的可翻
    if (oldestSeq === Number.MAX_SAFE_INTEGER) {
      noMoreHistory.value[id] = true;
      return { appended: 0, noMore: true };
    }

    historyLoading.value[id] = true;
    try {
      const { items, noMore } = await loadMoreConversationHistory(
        id,
        oldestSeq,
        30,
      );
      if (items.length) {
        upsertMessages(items.map((msg) => ({ ...msg, conversationID: id })));
      }
      if (noMore) noMoreHistory.value[id] = true;
      return { appended: items.length, noMore };
    } catch {
      return { appended: 0, noMore: false };
    } finally {
      historyLoading.value[id] = false;
    }
  }

  async function markActiveRead(): Promise<void> {
    const conversationID = activeConversationID.value;
    if (!conversationID || !isPageVisible.value) return;
    const lastSeq = activeMessages.value.reduce(
      (max, msg) => Math.max(max, msg.seq ?? 0),
      0,
    );
    if (lastSeq <= 0) return;

    const previous = lastMarkedReadSeq.value[conversationID] ?? 0;
    // 没有新消息 seq 超过已上报水位，跳过服务端请求
    if (lastSeq <= previous) {
      unread.value[conversationID] = 0;
      return;
    }

    // 本次新标记已读的 seq 一并上报：服务端对单聊只有收到 seqs 才会落
    // per-message 已读，否则重新拉取历史会回传 isRead=false，未读复现
    const seqs = activeMessages.value
      .filter((msg) => (msg.seq ?? 0) > previous && (msg.seq ?? 0) <= lastSeq)
      .map((msg) => msg.seq as number);

    try {
      await markReadUpTo(conversationID, lastSeq, seqs);
      lastMarkedReadSeq.value[conversationID] = lastSeq;
      unread.value[conversationID] = 0;
    } catch {
      // 已读上报失败不阻塞 UI，下次 markActiveRead 会重试（因为水位还没更新）
    }
  }

  function setDraft(text: string): void {
    const conversationID = activeConversationID.value;
    if (!conversationID) return;
    drafts.value[conversationID] = text;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(drafts.value));
    } catch {
      // ignore
    }
  }

  function reset(): void {
    conversations.value = [];
    activeConversationID.value = '';
    messagesByConversation.value = {};
    unread.value = {};
    drafts.value = {};
    lastMarkedReadSeq.value = {};
    historyLoading.value = {};
    noMoreHistory.value = {};
    for (const timer of typingTimers.values()) clearTimeout(timer);
    typingTimers.clear();
    typingByConversation.value = {};
    replyingQuoteByConversation.value = {};
  }

  // 浏览器 tab 可见性监听：hidden 期间新消息正常计未读（loginFlow 判断），
  // visible 恢复且仍停留在会话上时补一次已读上报。
  document.addEventListener('visibilitychange', () => {
    isPageVisible.value = document.visibilityState === 'visible';
    if (isPageVisible.value && activeConversationID.value) void markActiveRead();
  });

  return {
    conversations,
    activeConversationID,
    messagesByConversation,
    unread,
    drafts,
    isPageVisible,
    historyLoading,
    noMoreHistory,
    activeConversation,
    activeMessages,
    totalUnread,
    upsertConversations,
    removeConversation,
    groupStatusOf,
    setGroupStatus,
    upsertMessages,
    markSent,
    markFailed,
    markRevoked,
    markDeleted,
    loadCachedConversations,
    refreshUnread,
    refreshUnreadFor,
    bumpUnread,
    setTyping,
    clearTyping,
    typingUsersOf,
    activeTypingUsers,
    openConversation,
    refreshActiveConversation,
    loadMoreHistory,
    scrollToLatestTick,
    requestScrollToLatest,
    markActiveRead,
    setDraft,
    replyingQuoteByConversation,
    setReplyingQuote,
    activeReplyingQuote,
    reset,
  };
});
