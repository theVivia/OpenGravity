'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseUsageJson, formatResetCountdown, normalizeResetTime } = require('../usage.cjs');

test('parseUsageJson parses official agy /usage json payload and filters epoch reset_time', () => {
  const now = Date.UTC(2026, 11, 3, 3, 48, 0); // 2026-12-03T03:48:00Z
  const sample = JSON.stringify({
    status: 'SUCCESS',
    usage: { total_tokens: 0 },
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini Models',
            buckets: [
              {
                id: 'gemini-weekly',
                name: 'Weekly Limit Remaining',
                window: 'weekly',
                remaining_fraction: 0.8577553629875183,
                reset_time: '2026-12-09T19:04:28Z'
              },
              {
                id: 'gemini-5h',
                name: 'Five Hour Limit Remaining',
                window: '5h',
                remaining_fraction: 0.5737047791481018,
                reset_time: '2026-12-03T05:04:28Z'
              }
            ]
          },
          {
            name: 'Claude and GPT models',
            buckets: [
              {
                id: '3p-weekly',
                name: 'Weekly Limit Remaining',
                window: 'weekly',
                remaining_fraction: 1,
                reset_time: '1970-01-01T00:00:00Z'
              },
              {
                id: '3p-5h',
                name: 'Five Hour Limit Remaining',
                window: '5h',
                remaining_fraction: 1,
                reset_time: '1970-01-01T00:00:00Z'
              }
            ]
          }
        ]
      }
    }
  });

  const parsed = parseUsageJson(sample, now);
  assert.equal(parsed.synced, true);
  assert.equal(parsed.groups.length, 2);
  assert.equal(parsed.summary.geminiWeekly.percent, 86);
  assert.equal(parsed.summary.geminiWeekly.resetText, '6天15小时后重置');
  assert.equal(parsed.summary.gemini5h.percent, 57);
  assert.equal(parsed.summary.gemini5h.resetText, '1小时17分后重置');
  assert.equal(parsed.summary.claudeWeekly.percent, 100);
  assert.equal(parsed.summary.claudeWeekly.resetTime, null);
  assert.equal(parsed.summary.claudeWeekly.resetText, '');
  assert.equal(parsed.summary.claude5h.percent, 100);
  assert.equal(parsed.summary.claude5h.resetTime, null);
});

test('parseUsageJson tolerates leading log lines and rejects error status', () => {
  const now = Date.UTC(2026, 11, 3, 4, 0, 0);
  const noisy = 'info: using proxy\n{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-5h","window":"5h","remaining_fraction":0.12,"reset_time":"2026-12-03T04:15:00Z"}]}]}}}\n';
  const parsed = parseUsageJson(noisy, now);
  assert.equal(parsed.summary.gemini5h.percent, 12);
  assert.equal(parsed.summary.gemini5h.resetText, '15分钟后重置');

  assert.throws(() => parseUsageJson('{"status":"ERROR","error":{"message":"unauthenticated"}}'), /unauthenticated/);
  assert.equal(normalizeResetTime('1970-01-01T00:00:00Z'), null);
  assert.equal(formatResetCountdown('2026-12-03T03:00:00Z', now), '即将重置');
});
