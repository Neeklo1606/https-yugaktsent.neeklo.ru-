import { describe, expect, it } from 'vitest';
import { metricsAccessAllowed, safeEqual } from './metrics-access.util';

const base = { expectedToken: undefined, authorization: undefined, forwardedFor: undefined, realIp: undefined };

describe('доступ к /metrics', () => {
  it('без токена: через nginx (X-Forwarded-For / X-Real-IP) — закрыто', () => {
    expect(metricsAccessAllowed({ ...base, forwardedFor: '203.0.113.5' })).toBe(false);
    expect(metricsAccessAllowed({ ...base, realIp: '203.0.113.5' })).toBe(false);
  });

  it('без токена: прямой запрос на порт API с самого сервера — открыто (verify-on-server.sh)', () => {
    expect(metricsAccessAllowed(base)).toBe(true);
  });

  it('с токеном: только верный Bearer, даже с локальной машины', () => {
    const t = { ...base, expectedToken: 'metrics-secret-123' };
    expect(metricsAccessAllowed(t)).toBe(false);
    expect(metricsAccessAllowed({ ...t, authorization: 'Bearer wrong' })).toBe(false);
    expect(metricsAccessAllowed({ ...t, authorization: 'Bearer metrics-secret-123' })).toBe(true);
    expect(metricsAccessAllowed({ ...t, authorization: 'Bearer metrics-secret-123', forwardedFor: '1.2.3.4' })).toBe(true);
    expect(metricsAccessAllowed({ ...t, authorization: 'Bearer ' })).toBe(false);
  });

  it('safeEqual', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
