import type { NextFunction, Request, Response } from 'express';

/**
 * Пути, на которые nginx ставит limit_req (вход, заявки). nginx сравнивает адрес точно и с учётом
 * регистра, а Express — без учёта регистра и хвостового «/». Поэтому `/api/v1/Requests` или
 * `/api/v1/requests/` проходили мимо ограничения (проверено на проде 09.12.2026).
 * Здесь любые «неканонические» варианты этих путей получают 404 — остаётся только адрес под лимитом.
 */
export const RATE_LIMITED_PATHS = [
  '/api/v1/requests',
  '/api/v1/auth/login',
  '/api/v1/auth/refresh',
  '/api/v1/auth/telegram',
  '/api/v1/auth/telegram/refresh',
  '/api/v1/auth/change-password',
  '/api/v1/auth/register',
] as const;

const CANONICAL = new Set<string>(RATE_LIMITED_PATHS);

/** Канонический путь, если `path` — его вариант (другой регистр, хвостовые/двойные слэши), иначе null. */
export function nonCanonicalRateLimitedPath(path: string): string | null {
  if (CANONICAL.has(path)) return null;
  let folded: string;
  try {
    folded = decodeURIComponent(path);
  } catch {
    folded = path;
  }
  folded = folded.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  return CANONICAL.has(folded) ? folded : null;
}

export function rateLimitedPathsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const path = (req.path || req.url?.split('?')[0] || '') as string;
  if (nonCanonicalRateLimitedPath(path)) {
    res.status(404).json({ statusCode: 404, message: 'Not Found' });
    return;
  }
  next();
}
