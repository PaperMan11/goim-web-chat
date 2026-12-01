// 时间展示：后端统一返回 RFC3339 时间，展示前转成本地时间。

export function formatDateTime(value?: string | null): string {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

// SDK Local 时间戳是毫秒级（Go 侧 time.Now().UnixMilli()），转 ISO 字符串给展示层复用 formatDateTime。
// 无效值统一返回空串，避免 new Date 抛 RangeError。
export function msToISO(ts?: number): string {
  if (!ts || ts <= 0) return '';
  if (!Number.isFinite(ts) || ts > 8.64e15) return '';
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    return d.toISOString();
  } catch {
    return '';
  }
}
