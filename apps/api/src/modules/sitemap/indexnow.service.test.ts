import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildIndexNowPayload, IndexNowService, isValidIndexNowKey, INDEXNOW_ENDPOINTS } from './indexnow.service';

function make(settings: Record<string, string>, data: { blocks?: { slug: string }[]; news?: { slug: string }[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'indexnow-'));
  const prisma = {
    siteSetting: { findMany: vi.fn(async () => Object.entries(settings).map(([key, value]) => ({ key, value }))) },
    block: { findMany: vi.fn(async () => data.blocks ?? []) },
    news: { findMany: vi.fn(async () => data.news ?? []) },
  };
  const env: Record<string, string> = { PUBLIC_SITE_URL: 'https://www.ugakcent.ru', SITEMAP_OUTPUT_DIR: dir };
  const config = { get: (k: string) => env[k] };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { svc: new IndexNowService(prisma as any, config as any), prisma, dir };
}

afterEach(() => vi.unstubAllGlobals());

describe('IndexNow', () => {
  it('ключ: 8–128 символов, латиница, цифры, дефис', () => {
    expect(isValidIndexNowKey('a1b2c3d4')).toBe(true);
    expect(isValidIndexNowKey('short')).toBe(false);
    expect(isValidIndexNowKey('ключ-ключ-ключ')).toBe(false);
    expect(isValidIndexNowKey(null)).toBe(false);
  });

  it('тело запроса: только свой хост, без повторов, keyLocation в корне', () => {
    const p = buildIndexNowPayload('https://www.ugakcent.ru/', 'abcdef12', [
      'https://www.ugakcent.ru/news/a',
      'https://www.ugakcent.ru/news/a',
      'https://evil.example/x',
      'not a url',
    ]);
    expect(p).toEqual({
      host: 'www.ugakcent.ru',
      key: 'abcdef12',
      keyLocation: 'https://www.ugakcent.ru/abcdef12.txt',
      urlList: ['https://www.ugakcent.ru/news/a'],
    });
  });

  it('выключено в настройках — ничего не отправляет', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { svc } = make({ indexnow_enabled: 'false', indexnow_key: 'abcdef12' });
    expect(await svc.submit(['/news/a'], 't')).toEqual({ sent: 0, skipped: 'disabled' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('без ключа — не отправляет', async () => {
    const { svc } = make({ indexnow_enabled: 'true', indexnow_key: '' });
    expect((await svc.submit(['/news/a'], 't')).skipped).toBe('no_key');
  });

  it('включено: POST в Яндекс и api.indexnow.org; ошибка сети не роняет', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('yandex')) return { status: 202 } as Response;
      throw new Error('ECONNRESET');
    });
    vi.stubGlobal('fetch', fetchMock);
    const { svc } = make({ indexnow_enabled: 'true', indexnow_key: 'abcdef12' });
    const r = await svc.submit(['/news/a', '/news'], 't');
    expect(r.sent).toBe(2);
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([...INDEXNOW_ENDPOINTS]);
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.urlList).toEqual(['https://www.ugakcent.ru/news/a', 'https://www.ugakcent.ru/news']);
    expect(r.responses?.[0].status).toBe(202);
    expect(String(r.responses?.[1].status)).toContain('ECONNRESET');
  });

  it('изменения: первый раз — основные страницы + ЖК + новости, состояние сохраняется', async () => {
    const fetchMock = vi.fn(async () => ({ status: 200 }) as Response);
    vi.stubGlobal('fetch', fetchMock);
    const { svc, dir, prisma } = make(
      { indexnow_enabled: 'true', indexnow_key: 'abcdef12' },
      { blocks: [{ slug: 'барса' }], news: [{ slug: 'stavka' }] },
    );
    const r = await svc.submitChanged('test');
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.urlList).toContain('https://www.ugakcent.ru/novostroyki/anapa');
    expect(body.urlList).toContain('https://www.ugakcent.ru/complex/%D0%B1%D0%B0%D1%80%D1%81%D0%B0');
    expect(body.urlList).toContain('https://www.ugakcent.ru/news/stavka');
    expect(r.sent).toBe(body.urlList.length);
    const state = JSON.parse(readFileSync(join(dir, 'indexnow-state.json'), 'utf8'));
    expect(Date.parse(state.lastSubmittedAt)).not.toBeNaN();

    // Второй раз — только изменённое после lastSubmittedAt
    fetchMock.mockClear();
    prisma.block.findMany.mockResolvedValueOnce([]);
    prisma.news.findMany.mockResolvedValueOnce([]);
    expect((await svc.submitChanged('test')).skipped).toBe('nothing_changed');
    expect(fetchMock).not.toHaveBeenCalled();
    const where = prisma.block.findMany.mock.calls.at(-1)?.[0] as { where: { updatedAt?: { gt: Date } } };
    expect(where.where.updatedAt?.gt).toBeInstanceOf(Date);
  });

  it('никто не принял — дату отправки не двигаем, страницы уйдут в следующий раз', async () => {
    const fetchMock = vi.fn(async () => ({ status: 403 }) as Response);
    vi.stubGlobal('fetch', fetchMock);
    const { svc, dir } = make({ indexnow_enabled: 'true', indexnow_key: 'abcdef12' }, { blocks: [{ slug: 'барса' }], news: [] });
    await svc.submitChanged('test');
    expect(existsSync(join(dir, 'indexnow-state.json'))).toBe(false);
  });
});
