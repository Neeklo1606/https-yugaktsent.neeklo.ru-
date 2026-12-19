import { describe, expect, it } from 'vitest';
import { BotSessionStore, type JsonCache } from './bot-session.store';

function fakeRedis() {
  const data = new Map<string, { v: string; ttl: number }>();
  const cache: JsonCache = {
    async getJson<T>(key: string) {
      const r = data.get(key);
      return r ? (JSON.parse(r.v) as T) : null;
    },
    async setJson<T>(key: string, value: T, ttl: number) {
      data.set(key, { v: JSON.stringify(value), ttl });
    },
  };
  return { cache, data };
}

describe('BotSessionStore', () => {
  it('хранит шаг диалога в Redis с TTL', async () => {
    const { cache, data } = fakeRedis();
    let now = 1_000_000;
    const store = new BotSessionStore(cache, 1800, () => now);
    await store.set('42', { step: 'lead_phone', lead: { type: 'CONSULTATION', name: 'Анна' }, updatedAt: 0 });
    expect(data.get('tgbot:session:42')?.ttl).toBe(1800);
    // Другой процесс API (новый стор, общий Redis) видит то же состояние
    const other = new BotSessionStore(cache, 1800, () => now);
    expect((await other.get('42')).step).toBe('lead_phone');
    now += 1801 * 1000;
    expect((await other.get('42')).step).toBe('idle');
  });

  it('без Redis — в памяти; Redis падает — не ломается', async () => {
    const broken: JsonCache = {
      getJson: () => Promise.reject(new Error('down')),
      setJson: () => Promise.reject(new Error('down')),
    };
    for (const cache of [null, broken]) {
      const store = new BotSessionStore(cache);
      await store.set('1', { step: 'lead_name', updatedAt: 0 });
      expect((await store.get('1')).step).toBe('lead_name');
      await store.reset('1');
      expect((await store.get('1')).step).toBe('idle');
      expect((await store.get('unknown')).step).toBe('idle');
    }
  });
});
