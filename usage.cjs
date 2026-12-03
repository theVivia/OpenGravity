'use strict';

const EPOCH_CUTOFF_MS = Date.UTC(1971, 0, 1);

function normalizeResetTime(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms) || ms <= EPOCH_CUTOFF_MS) return null;
  return new Date(ms).toISOString();
}

function formatResetCountdown(isoTime, nowMs = Date.now()) {
  const valid = normalizeResetTime(isoTime);
  if (!valid) return '';
  const diffMs = Date.parse(valid) - nowMs;
  if (diffMs <= 0) return '即将重置';
  const totalMins = Math.ceil(diffMs / 60000);
  const days = Math.floor(totalMins / (24 * 60));
  const hours = Math.floor((totalMins % (24 * 60)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return hours > 0 ? `${days}天${hours}小时后重置` : `${days}天后重置`;
  if (hours > 0) return mins > 0 ? `${hours}小时${mins}分后重置` : `${hours}小时后重置`;
  return `${Math.max(1, mins)}分钟后重置`;
}

function extractJsonObject(stdout) {
  const raw = String(stdout ?? '').trim();
  if (!raw) throw new Error('官方 /usage 返回为空');
  try {
    return JSON.parse(raw);
  } catch {}
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return JSON.parse(raw.slice(start, end + 1));
  }
  throw new Error('无法解析官方 /usage JSON 输出');
}

function clampFraction(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function parseUsageJson(stdout, nowMs = Date.now()) {
  const payload = extractJsonObject(stdout);
  if (payload?.status && payload.status !== 'SUCCESS') {
    throw new Error(payload.error?.message || `官方 /usage 查询失败 (${payload.status})`);
  }
  const rawGroups = payload?.command?.data?.groups;
  if (!Array.isArray(rawGroups)) {
    throw new Error('官方 /usage 输出缺少 groups 额度字段');
  }

  const groups = rawGroups.map((group) => {
    const name = String(group?.name || 'Models');
    const buckets = (Array.isArray(group?.buckets) ? group.buckets : []).map((b) => {
      const remainingFraction = clampFraction(b?.remaining_fraction);
      const resetTime = normalizeResetTime(b?.reset_time);
      return {
        id: String(b?.id || ''),
        name: String(b?.name || ''),
        window: String(b?.window || ''),
        remainingFraction,
        percent: Math.round(remainingFraction * 100),
        resetTime,
        resetText: formatResetCountdown(resetTime, nowMs)
      };
    });
    return { name, buckets };
  });

  const findBucket = (groupRegex, idPrefix, win) => {
    for (const g of groups) {
      for (const b of g.buckets) {
        if (b.id === `${idPrefix}-${win}`) return b;
      }
    }
    const matchedGroup = groups.find((g) => groupRegex.test(g.name));
    return matchedGroup?.buckets.find((b) => b.window === win) ?? null;
  };

  return {
    synced: true,
    updatedAt: nowMs,
    groups,
    summary: {
      gemini5h: findBucket(/gemini/i, 'gemini', '5h'),
      geminiWeekly: findBucket(/gemini/i, 'gemini', 'weekly'),
      claude5h: findBucket(/claude|gpt|3p/i, '3p', '5h'),
      claudeWeekly: findBucket(/claude|gpt|3p/i, '3p', 'weekly')
    }
  };
}

module.exports = {
  normalizeResetTime,
  formatResetCountdown,
  parseUsageJson
};
