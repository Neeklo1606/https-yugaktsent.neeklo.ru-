import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_KNOWN_CHATS, applyMaxEvent, parseMaxState, readMaxUpdate, type MaxChat } from './max-chats';
import { MaxChatsService } from './max-chats.service';

const started = (chat_id: number, first_name = 'Влад') => ({ update_type: 'bot_started', timestamp: 1798000000000, chat_id, user: { first_name } });

describe('события MAX', () => {
  it('«Начать» даёт личный чат с именем', () => {
    expect(readMaxUpdate(started(15))).toMatchObject({ type: 'seen', chat: { chatId: '15', kind: 'dialog', title: 'Влад' } });
  });
  it('сообщение: chat_id берётся из получателя, группа отличается от канала', () => {
    const msg = (chat_type: string) => ({ update_type: 'message_created', timestamp: 1, message: { sender: { first_name: 'Нина' }, recipient: { chat_id: -7, chat_type } } });
    expect(readMaxUpdate(msg('chat'))).toMatchObject({ chat: { chatId: '-7', kind: 'chat', title: 'Группа' } });
    expect(readMaxUpdate(msg('channel'))).toMatchObject({ chat: { kind: 'channel' } });
    expect(readMaxUpdate(msg('dialog'))).toMatchObject({ chat: { kind: 'dialog', title: 'Нина' } });
  });
  it('мусор и чужие события не ломают разбор', () => {
    for (const u of [null, 5, {}, { update_type: 'bot_started' }, { update_type: 'user_added', chat_id: 1 }]) expect(readMaxUpdate(u)).toBeNull();
  });
  it('название группы не затирается, остановка бота убирает чат, список ограничен', () => {
    const group: MaxChat = { chatId: '-7', kind: 'chat', title: 'Отдел продаж', seenAt: '' };
    const again = applyMaxEvent([group], { type: 'seen', chat: { ...group, title: 'Группа' } });
    expect(again).toMatchObject({ added: null, chats: [{ title: 'Отдел продаж' }] });
    expect(applyMaxEvent([group], { type: 'gone', chatId: '-7' }).chats).toEqual([]);
    let chats: MaxChat[] = [];
    for (let i = 1; i <= MAX_KNOWN_CHATS + 5; i++) chats = applyMaxEvent(chats, readMaxUpdate(started(i))).chats;
    expect(chats).toHaveLength(MAX_KNOWN_CHATS);
    let kept: MaxChat[] = [];
    for (let i = 1; i <= MAX_KNOWN_CHATS + 5; i++) kept = applyMaxEvent(kept, readMaxUpdate(started(i)), new Set(['1'])).chats;
    expect(kept.some((c) => c.chatId === '1')).toBe(true);
  });
  it('состояние другого бота не используется', () => {
    const raw = JSON.stringify({ bot: 'a', marker: 9, chats: [] });
    expect(parseMaxState(raw, 'a').marker).toBe(9);
    expect(parseMaxState(raw, 'b').marker).toBeNull();
    expect(parseMaxState('{битый', 'a').chats).toEqual([]);
  });
});

function make(settings: Record<string, string>, updates: unknown[] = [], sendStatus = 200) {
  const store = new Map(Object.entries(settings));
  const prisma = {
    siteSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => (store.has(where.key) ? { value: store.get(where.key) } : null)),
      upsert: vi.fn(async ({ where, update }: { where: { key: string }; update: { value: string } }) => store.set(where.key, update.value)),
      update: vi.fn(async ({ where, data }: { where: { key: string }; data: { value: string } }) => store.set(where.key, data.value)),
    },
    request: { count: vi.fn().mockResolvedValue(2) },
  };
  const svc = new MaxChatsService(prisma as never);
  const calls: Array<{ url: string; body?: string }> = [];
  svc.fetchImpl = async (url, init) => {
    calls.push({ url: String(url), body: init?.body as string | undefined });
    if (String(url).includes('/updates')) return new Response(JSON.stringify({ updates, marker: 42 }));
    if (String(url).includes('/chats/')) return new Response(JSON.stringify({ title: 'Отдел продаж' }));
    return new Response('{}', { status: sendStatus });
  };
  return { svc, store, calls };
}

describe('MaxChatsService', () => {
  afterEach(() => vi.restoreAllMocks());

  it('без токена MAX не опрашивается', async () => {
    const { svc, calls } = make({});
    expect(await svc.pollOnce()).toBe(false);
    expect(calls).toEqual([]);
  });

  it('находит чаты, помнит маркер, здоровается один раз и молчит в канале', async () => {
    const { svc, calls } = make({ max_bot_token: 't', max_notify_chat_id: '' }, [
      started(15),
      { update_type: 'bot_added', timestamp: 1, chat_id: -7, is_channel: false },
      { update_type: 'bot_added', timestamp: 1, chat_id: -8, is_channel: true },
    ]);
    await svc.pollOnce();
    expect((await svc.list()).map((c) => [c.chatId, c.title, c.connected])).toEqual([
      ['-8', 'Отдел продаж', false],
      ['-7', 'Отдел продаж', false],
      ['15', 'Влад', false],
    ]);
    const sent = () => calls.filter((c) => c.url.includes('/messages'));
    expect(sent()).toHaveLength(2);
    const code = (await svc.list()).find((c) => c.chatId === '15')?.code;
    expect(code).toMatch(/^\d{4}$/);
    expect(sent()[0].body).toContain(code);
    expect(sent().some((c) => c.url.includes('chat_id=-8'))).toBe(false);
    await svc.pollOnce();
    expect(sent()).toHaveLength(2);
    expect(calls.filter((c) => c.url.includes('/updates'))[1].url).toContain('marker=42');
  });

  it('подключение добавляет чат к уже подключённым и сообщает о заявках без ответа', async () => {
    const { svc, store, calls } = make({ max_bot_token: 't', max_notify_chat_id: '99' }, [started(15)]);
    await svc.pollOnce();
    await svc.connect('15');
    expect(store.get('max_notify_chat_id')).toBe('99, 15');
    expect(calls.at(-1)?.body).toContain('без ответа заявок: 2');
    expect((await svc.list())[0]).toMatchObject({ chatId: '99', kind: 'unknown', connected: true });
    await svc.disconnect('99');
    expect(store.get('max_notify_chat_id')).toBe('15');
  });

  it('не подключает чужой чат, канал и чат, куда бот не может писать', async () => {
    const { svc, store } = make({ max_bot_token: 't', max_notify_chat_id: '' }, [started(15), { update_type: 'bot_added', timestamp: 1, chat_id: -8, is_channel: true }], 403);
    await svc.pollOnce();
    await expect(svc.connect('777')).rejects.toThrow('Чат не найден');
    await expect(svc.connect('-8')).rejects.toThrow('канал');
    await expect(svc.connect('15')).rejects.toThrow('HTTP 403');
    expect(store.get('max_notify_chat_id')).toBe('');
  });
});
