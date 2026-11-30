// 公开资料缓存：按 userId 批量拉取昵称/头像，TTL 10 分钟。
// 跨模块基础能力——会话列表、消息气泡、聊天布局都依赖它，与"好友/黑名单/申请"
// 等联系人域状态不属于同一职责，独立成 store 避免 contacts.ts 继续膨胀。

import { computed, ref } from 'vue';
import { defineStore } from 'pinia';

import { batchProfiles, getPublicProfile, type PublicProfileView } from '@/api/account/profile';

const BATCH_SIZE = 100;
const TTL = 10 * 60 * 1000;

export const useProfilesStore = defineStore('profiles', () => {
  const profiles = ref<Record<string, PublicProfileView>>({});
  const loading = ref(false);

  let requested = new Set<string>();
  let fetchedAt = 0;

  const hasProfiles = computed(() => Object.keys(profiles.value).length > 0);

  async function ensureProfiles(userIds: string[]): Promise<void> {
    const now = Date.now();
    if (now - fetchedAt > TTL) requested = new Set();
    const missing = userIds.filter(
      (id) => id && !profiles.value[id] && !requested.has(id),
    );
    if (!missing.length) return;

    missing.forEach((id) => requested.add(id));
    loading.value = true;
    try {
      for (let i = 0; i < missing.length; i += BATCH_SIZE) {
        const chunk = missing.slice(i, i + BATCH_SIZE);
        const list = await batchProfiles(chunk);
        for (const profile of list) {
          profiles.value[profile.userId] = profile;
        }
      }
      fetchedAt = Date.now();
    } catch {
      // 失败允许下次重试
      missing.forEach((id) => requested.delete(id));
    } finally {
      loading.value = false;
    }
  }

  // 单人资料：优先用缓存，未命中走 GET /profile/users/{userId}（资料详情页使用）
  async function ensureProfile(userId: string): Promise<PublicProfileView | undefined> {
    if (!userId) return undefined;
    const cached = profiles.value[userId];
    if (cached) return cached;
    loading.value = true;
    try {
      const profile = await getPublicProfile(userId);
      profiles.value = { ...profiles.value, [userId]: profile };
      return profile;
    } catch {
      return undefined;
    } finally {
      loading.value = false;
    }
  }

  function nicknameOf(userId?: string, fallback?: string): string {
    if (!userId) return fallback || '未知用户';
    return profiles.value[userId]?.nickname || fallback || userId;
  }

  function avatarOf(userId?: string): string {
    return (userId ? profiles.value[userId]?.avatarUrl : '') || '';
  }

  // 消息携带的发送者资料热更新：diff 后写回缓存，会话列表/气泡随之刷新。
  // 只覆盖有值的字段；缓存未命中时构造最小条目（其余字段等下次 biz 拉取补全）。
  function applyProfileHints(
    hints: { userId: string; nickname?: string; avatarUrl?: string }[],
  ): void {
    for (const hint of hints) {
      if (!hint.userId) continue;
      const existing = profiles.value[hint.userId];
      const nickname = hint.nickname || existing?.nickname || '';
      const avatarUrl = hint.avatarUrl || existing?.avatarUrl || '';
      if (existing && existing.nickname === nickname && existing.avatarUrl === avatarUrl) {
        continue;
      }
      profiles.value = {
        ...profiles.value,
        [hint.userId]: {
          userId: hint.userId,
          nickname,
          avatarKey: existing?.avatarKey ?? '',
          avatarUrl,
        },
      };
    }
  }

  function reset(): void {
    profiles.value = {};
    loading.value = false;
    requested = new Set();
    fetchedAt = 0;
  }

  return {
    profiles,
    loading,
    hasProfiles,
    ensureProfiles,
    ensureProfile,
    nicknameOf,
    avatarOf,
    applyProfileHints,
    reset,
  };
});
