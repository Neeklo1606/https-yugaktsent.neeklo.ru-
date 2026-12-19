import { type BotSession, SESSION_TTL_SECONDS, emptySession } from './bot-dialog';

/** Минимум от CacheService (Redis): так стор проверяется в тестах без Redis. */
export interface JsonCache {
  getJson<T>(key: string): Promise<T | null>;
  setJson<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
}

/**
 * Состояние диалога с клиентом: Redis (переживает перезапуск и работает при нескольких процессах API)
 * плюс копия в памяти на случай, если Redis недоступен. Живёт SESSION_TTL_SECONDS с последнего действия.
 */
export class BotSessionStore {
  private readonly memory = new Map<string, BotSession>();
  private static readonly MAX_MEMORY = 5_000;

  constructor(
    private readonly cache: JsonCache | null,
    private readonly ttlSeconds = SESSION_TTL_SECONDS,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  private key(chatId: string) {
    return `tgbot:session:${chatId}`;
  }

  private fresh(s: BotSession | null | undefined): s is BotSession {
    return Boolean(s && typeof s === 'object' && this.clock() - Number(s.updatedAt ?? 0) <= this.ttlSeconds * 1000);
  }

  async get(chatId: string): Promise<BotSession> {
    let fromCache: BotSession | null = null;
    if (this.cache) {
      try {
        fromCache = await this.cache.getJson<BotSession>(this.key(chatId));
      } catch {
        fromCache = null;
      }
    }
    if (this.fresh(fromCache)) return fromCache;
    const mem = this.memory.get(chatId);
    if (this.fresh(mem)) return mem;
    this.memory.delete(chatId);
    return emptySession(this.clock());
  }

  async set(chatId: string, session: BotSession): Promise<void> {
    const value: BotSession = { ...session, updatedAt: this.clock() };
    this.memory.set(chatId, value);
    if (this.memory.size > BotSessionStore.MAX_MEMORY) {
      const oldest = this.memory.keys().next().value;
      if (oldest !== undefined) this.memory.delete(oldest);
    }
    if (this.cache) {
      try {
        await this.cache.setJson(this.key(chatId), value, this.ttlSeconds);
      } catch {
        // Redis недоступен — остаётся копия в памяти
      }
    }
  }

  async reset(chatId: string): Promise<void> {
    await this.set(chatId, emptySession(this.clock()));
  }
}
