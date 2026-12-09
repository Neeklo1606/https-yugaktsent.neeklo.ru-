import { timingSafeEqual } from 'node:crypto';

/** Сравнение секретов за постоянное время (без утечки длины совпавшего префикса). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Кто может читать /metrics.
 * - Задан METRICS_BEARER_TOKEN — только с этим токеном.
 * - Токен не задан — только прямые запросы на порт API (Prometheus/скрипты на самом сервере).
 *   Запрос, пришедший через nginx (есть X-Forwarded-For / X-Real-IP), отклоняется:
 *   раньше без токена метрики (карта маршрутов, версии, нагрузка) были открыты всему интернету.
 */
export function metricsAccessAllowed(opts: {
  expectedToken: string | undefined;
  authorization: string | undefined;
  forwardedFor: string | undefined;
  realIp: string | undefined;
}): boolean {
  const expected = (opts.expectedToken ?? '').trim();
  if (expected) {
    const token = (opts.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    return token.length > 0 && safeEqual(token, expected);
  }
  const proxied = Boolean((opts.forwardedFor ?? '').trim() || (opts.realIp ?? '').trim());
  return !proxied;
}
