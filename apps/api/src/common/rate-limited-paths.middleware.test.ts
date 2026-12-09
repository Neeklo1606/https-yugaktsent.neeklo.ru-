import { describe, expect, it, vi } from 'vitest';
import { nonCanonicalRateLimitedPath, rateLimitedPathsMiddleware } from './rate-limited-paths.middleware';

describe('обход limit_req через регистр и слэши', () => {
  it('точные адреса проходят', () => {
    expect(nonCanonicalRateLimitedPath('/api/v1/requests')).toBeNull();
    expect(nonCanonicalRateLimitedPath('/api/v1/auth/login')).toBeNull();
  });

  it('варианты с другим регистром, хвостовым и двойным слэшем, %-кодированием — ловятся', () => {
    for (const p of [
      '/api/v1/requests/',
      '/api/v1/Requests',
      '/api/V1/requests',
      '/API/v1/requests',
      '/api/v1//requests',
      '/api/v1/auth/Login',
      '/api/v1/Auth/login',
      '/api/v1/auth/login/',
      '/api/v1/auth/%6Cogin',
    ]) {
      expect(nonCanonicalRateLimitedPath(p), p).not.toBeNull();
    }
  });

  it('прочие адреса не трогаем', () => {
    expect(nonCanonicalRateLimitedPath('/api/v1/requests/me')).toBeNull();
    expect(nonCanonicalRateLimitedPath('/api/v1/News/Some-Slug')).toBeNull();
    expect(nonCanonicalRateLimitedPath('/api/v1/auth/me')).toBeNull();
  });

  it('middleware: 404 для варианта, next() для точного', () => {
    const json = vi.fn();
    const res = { status: vi.fn(() => ({ json })) };
    const next = vi.fn();
    rateLimitedPathsMiddleware({ path: '/api/v1/Requests' } as never, res as never, next);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
    rateLimitedPathsMiddleware({ path: '/api/v1/requests' } as never, res as never, next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
