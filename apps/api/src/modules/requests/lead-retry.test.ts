import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request as DbRequest } from '@prisma/client';
import { LeadNotifierService } from './lead-notifier.service';
import { MAX_ATTEMPTS, isAutoRetryable, nextAutoRetryAt, retryDueAt } from './lead-retry';

const at = (min: number) => new Date(Date.UTC(2026, 11, 20, 10, min));
const row = {
  id: 7, name: 'Тест Тестов', phone: '89180000000', email: null, comment: 'двушка', type: 'CALLBACK',
  blockId: null, listingId: null, sourceUrl: 'https://site.test/x', utm: { utm_source: 'ya' }, createdAt: at(0),
} as unknown as DbRequest;

type Row = { id: number; requestId: number; channel: string; status: string; error: string | null; attempts: number; isTest: boolean; createdAt: Date; updatedAt: Date };

/** Журнал отправок в памяти: ровно те вызовы Prisma, которые использует сервис */
function journal() {
  const rows: Row[] = [];
  let clock = at(0);
  const apply = (r: Row, data: Record<string, unknown>) => {
    const { attempts, ...rest } = data as { attempts?: { increment: number } };
    Object.assign(r, rest, { updatedAt: clock });
    if (attempts) r.attempts += attempts.increment;
  };
  return {
    rows,
    tick: (d: Date) => (clock = d),
    api: {
      create: vi.fn(async ({ data }) => {
        const r = { id: rows.length + 1, error: null, attempts: 1, isTest: false, createdAt: clock, updatedAt: clock, ...data };
        rows.push(r);
        return { ...r };
      }),
      createMany: vi.fn(async () => ({ count: 0 })),
      findUnique: vi.fn(async ({ where }) => ({ ...rows.find((r) => r.id === where.id)! })),
      findMany: vi.fn(async ({ where }) => rows.filter((r) => where.status.in.includes(r.status) && r.attempts < where.attempts.lt && r.createdAt >= where.createdAt.gte).map((r) => ({ ...r }))),
      update: vi.fn(async ({ where, data }) => apply(rows.find((r) => r.id === where.id)!, data)),
      updateMany: vi.fn(async ({ where, data }) => {
        const r = rows.find((x) => x.id === where.id && x.status === where.status && x.attempts === where.attempts);
        if (r) apply(r, data);
        return { count: r ? 1 : 0 };
      }),
    },
  };
}

describe('повтор недошедших заявок: локальный приёмник вместо TopnLab, MAX и вебхука', () => {
  let server: Server;
  let port: number;
  let mode: 'down' | 'up' | 'hang';
  let got: Array<{ url: string; auth?: string; body: Record<string, unknown> }>;

  beforeEach(async () => {
    mode = 'up';
    got = [];
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        if (mode === 'hang') return;
        if (mode === 'down') return res.writeHead(400).end('{}');
        got.push({ url: String(req.url), auth: req.headers.authorization, body: JSON.parse(raw) });
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'ok', insertedId: 1 }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as { port: number }).port;
  });
  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  function make() {
    const log = journal();
    const settings = {
      max_bot_token: 'test-token', max_notify_chat_id: '111',
      topnlab_appkey: 'test-key', topnlab_api_url: 'https://topnlab.test/call/main/importClient/',
    };
    const prisma = {
      siteSetting: { findMany: async () => Object.entries(settings).map(([key, value]) => ({ key, value })) },
      request: { findUnique: async () => row, update: async () => ({}) },
      leadDelivery: log.api,
    };
    const telegram = { isConfigured: async () => false, resolveRequestObject: async () => ({ label: 'ЖК Тестовый', url: null }), requestTypeRu: () => 'Обратный звонок' };
    const svc = new LeadNotifierService(prisma as never, {} as never, telegram as never);
    // Защита от внутренних адресов остаётся включённой: на приёмник уводим только сам запрос
    svc.fetchImpl = (url, init) => {
      const u = new URL(String(url));
      return fetch(`http://127.0.0.1:${port}/${u.host}${u.pathname}${u.search}`, { ...init, ...(mode === 'hang' ? { signal: AbortSignal.timeout(50) } : {}) });
    };
    return { svc, log };
  }

  it('каналы приняли: формат тел и журнал', async () => {
    const { svc, log } = make();
    await svc.notifyAll(row);
    expect(log.rows.map((r) => [r.channel, r.status])).toEqual([['max', 'ok'], ['topnlab', 'ok']]);
    const tl = got.find((g) => g.url.includes('importClient'))!;
    expect(tl.body).toMatchObject({ appkey: 'test-key', fullname: 'Тест Тестов', phone: '79180000000', action: 1, object_type: 'flat' });
    expect(tl.body.comment).toContain('utm_source=ya');
    const max = got.find((g) => g.url.includes('messages'))!;
    expect(max.auth).toBe('test-token');
    expect(JSON.stringify(max.body)).not.toMatch(/Тест Тестов|0000000/);
  });

  it('CRM лежала и поднялась: заявка уходит сама, один раз', async () => {
    const { svc, log } = make();
    mode = 'down';
    await svc.notifyAll(row);
    expect(log.rows.every((r) => r.status === 'failed')).toBe(true);
    mode = 'up';
    expect(await svc.retryDue(new Date(at(0).getTime() + 30_000))).toBe(0);
    log.tick(at(2));
    expect(await svc.retryDue(at(2))).toBe(2);
    expect(log.rows.every((r) => r.status === 'ok' && r.attempts === 2)).toBe(true);
    expect(await svc.retryDue(at(50))).toBe(0);
    expect(got).toHaveLength(2);
  });

  it('сервер перезапустился посреди отправки: строку «pending» подбирает повтор', async () => {
    const { svc, log } = make();
    await log.api.create({ data: { requestId: 7, channel: 'topnlab', status: 'pending' } });
    expect(await svc.retryDue(at(3))).toBe(0);
    expect(await svc.retryDue(at(6))).toBe(1);
    expect(got).toHaveLength(1);
  });

  it('TopnLab не ответил вовремя: сам не повторяет, чтобы не задвоить заявку', async () => {
    const { svc, log } = make();
    mode = 'hang';
    await svc.notifyAll(row);
    log.rows.splice(0, log.rows.length, ...log.rows.filter((r) => r.channel === 'topnlab'));
    expect(log.rows[0]).toMatchObject({ status: 'failed', error: 'timeout' });
    mode = 'up';
    expect(await svc.retryDue(at(30))).toBe(0);
    expect(got).toHaveLength(0);
    expect(nextAutoRetryAt(log.rows[0])).toBeNull();
    expect(nextAutoRetryAt({ ...log.rows[0], channel: 'max' })).toEqual(at(1));
  });

  it('двойное нажатие «Повторить» не шлёт заявку дважды', async () => {
    const { svc, log } = make();
    mode = 'down';
    await svc.notifyAll(row);
    mode = 'up';
    const id = log.rows.find((r) => r.channel === 'topnlab')!.id;
    const res = await Promise.all([svc.retryDelivery(id), svc.retryDelivery(id)]);
    expect(res.filter((r) => r.ok)).toHaveLength(1);
    expect(got).toHaveLength(1);
  });
});

describe('расписание повторов', () => {
  const d = { channel: 'webhook', status: 'failed', error: 'HTTP 500', attempts: 1, isTest: false, createdAt: at(0), updatedAt: at(0) };
  it('паузы растут, после последней попытки повторов нет', () => {
    const waits = [1, 2, 3, 4, 5, 6].map((attempts) => (retryDueAt({ ...d, attempts }).getTime() - at(0).getTime()) / 60_000);
    expect(waits).toEqual([1, 5, 30, 120, 360, 720]);
    expect(nextAutoRetryAt({ ...d, attempts: MAX_ATTEMPTS })).toBeNull();
    expect(nextAutoRetryAt({ ...d, isTest: true })).toBeNull();
  });
  it('обрыв ответа в CRM не повторяем, отказ в соединении повторяем', () => {
    expect(isAutoRetryable({ channel: 'bitrix24', error: 'TypeError: fetch failed (UND_ERR_SOCKET)' })).toBe(false);
    expect(isAutoRetryable({ channel: 'bitrix24', error: 'TypeError: fetch failed (ECONNREFUSED)' })).toBe(true);
  });
});
