import { createHash, createHmac } from 'node:crypto';
import { BadRequestException, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { SiteSettingFieldType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { INTEGRATIONS_SITE_SETTINGS_GROUP, MAX_KNOWN_CHATS_SETTING } from '../content/content-defaults';
import { parseMaxChatIds } from '../content/lead-processors';
import { type FetchLike, HttpChannelError, maxApiBase, safeError, sendMaxMessage } from './lead-channels';
import {
  MAX_UPDATE_TYPES,
  type MaxChat,
  type MaxChatsState,
  applyMaxEvent,
  parseMaxState,
  readMaxUpdate,
} from './max-chats';

const STATE_KEY = MAX_KNOWN_CHATS_SETTING;
const TOKEN_KEY = 'max_bot_token';
const NOTIFY_KEY = 'max_notify_chat_id';
const LONG_POLL_SEC = 30;

export type MaxChatRow = Omit<MaxChat, 'kind' | 'seenAt'> & {
  kind: MaxChat['kind'] | 'unknown';
  seenAt: string | null;
  connected: boolean;
  code: string | null;
};

/**
 * Находит чаты бота MAX, чтобы администратор подключал их кнопкой, а не искал chat_id.
 * Опрос GET /updates с сохранённым маркером: без маркера MAX отдаёт только последнее событие.
 * Выключается переменной MAX_POLLING=0 (второй экземпляр API с той же базой, вебхук).
 */
@Injectable()
export class MaxChatsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MaxChatsService.name);
  private readonly siteUrl = process.env.PUBLIC_SITE_URL?.trim().replace(/\/+$/, '') || 'https://www.ugakcent.ru';
  private readonly stop = new AbortController();
  fetchImpl: FetchLike = (url, init) => fetch(url, init);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    if (process.env.MAX_POLLING?.trim() !== '0') void this.loop();
  }

  onModuleDestroy(): void {
    this.stop.abort();
  }

  private async loop(): Promise<void> {
    while (!this.stop.signal.aborted) {
      try {
        const startedAt = Date.now();
        if (!(await this.pollOnce())) await this.sleep(30_000);
        // MAX сам держит запрос до 30 с; если ответил сразу, не долбим его подряд
        else if (Date.now() - startedAt < 5000) await this.sleep(3000);
      } catch (e) {
        if (this.stop.signal.aborted) return;
        this.logger.warn(`MAX polling error: ${safeError(e)}`);
        await this.sleep(30_000);
      }
    }
  }

  /** Один запрос событий. false — токена нет, опрашивать нечего. */
  async pollOnce(): Promise<boolean> {
    const token = await this.setting(TOKEN_KEY);
    if (!token) return false;
    const state = await this.loadState(token);
    const url = new URL(`${maxApiBase()}/updates`);
    url.searchParams.set('timeout', String(LONG_POLL_SEC));
    url.searchParams.set('types', MAX_UPDATE_TYPES.join(','));
    if (state.marker != null) url.searchParams.set('marker', String(state.marker));
    const data = (await this.get(token, url, (LONG_POLL_SEC + 15) * 1000)) as { updates?: unknown[]; marker?: unknown };

    const connected = new Set(parseMaxChatIds(await this.setting(NOTIFY_KEY)));
    let chats = state.chats;
    const added: MaxChat[] = [];
    for (const update of Array.isArray(data?.updates) ? data.updates : []) {
      const r = applyMaxEvent(chats, readMaxUpdate(update), connected);
      chats = r.chats;
      if (r.added) added.push(r.added);
    }
    for (const chat of added) {
      if (chat.kind === 'dialog') continue;
      const title = await this.chatTitle(token, chat.chatId);
      if (title) chats = chats.map((c) => (c.chatId === chat.chatId ? { ...c, title } : c));
    }
    const marker = typeof data?.marker === 'number' ? data.marker : state.marker;
    if (marker !== state.marker || chats !== state.chats) await this.saveState({ bot: state.bot, marker, chats });

    // В канал не пишем: сообщение увидели бы подписчики
    for (const chat of added.filter((c) => c.kind !== 'channel' && chats.some((x) => x.chatId === c.chatId))) {
      await sendMaxMessage(
        token,
        chat.chatId,
        `Здравствуйте! Это служебный бот сайта «Южный акцент». Код этого чата: ${this.code(token, chat.chatId)}. Он нужен только сотрудникам агентства. По вопросам о квартирах: ${this.siteUrl}/contacts`,
        { fetchImpl: this.fetchImpl },
      ).catch((e) => this.logger.warn(`MAX greeting failed: ${safeError(e)}`));
    }
    return true;
  }

  async list(): Promise<MaxChatRow[]> {
    const token = await this.setting(TOKEN_KEY);
    if (!token) return [];
    const connected = new Set(parseMaxChatIds(await this.setting(NOTIFY_KEY)));
    const chats = (await this.loadState(token)).chats;
    const rows: MaxChatRow[] = chats.map((c) => ({ ...c, connected: connected.has(c.chatId), code: this.code(token, c.chatId) }));
    // Получатель, которого бот не видит (остановил бота, вписан вручную): без строки его нельзя было бы отключить
    for (const chatId of connected) {
      if (!chats.some((c) => c.chatId === chatId)) rows.unshift({ chatId, kind: 'unknown', title: `Чат ${chatId}`, seenAt: null, connected: true, code: null });
    }
    return rows;
  }

  /** Сначала проверочное сообщение, потом сохранение: чат, куда бот не может писать, не подключаем. */
  async connect(chatId: string): Promise<{ ok: true }> {
    const { token, chat } = await this.known(chatId);
    if (chat.kind === 'channel') throw new BadRequestException('Это канал: заявки в нём увидят подписчики. Подключите личный чат или группу.');
    const waiting = await this.prisma.request.count({ where: { status: 'NEW' } });
    try {
      await sendMaxMessage(
        token,
        chatId,
        [
          'Готово: сюда будут приходить заявки с сайта «Южный акцент».',
          waiting ? `Сейчас без ответа заявок: ${waiting}. Открыть: ${this.siteUrl}/admin/requests` : null,
        ]
          .filter(Boolean)
          .join('\n'),
        { fetchImpl: this.fetchImpl },
      );
    } catch (e) {
      throw new BadRequestException(`MAX не принял сообщение (${safeError(e)}). Откройте бота, нажмите «Начать» и повторите.`);
    }
    const ids = parseMaxChatIds(await this.setting(NOTIFY_KEY));
    if (!ids.includes(chatId)) await this.saveNotify([...ids, chatId]);
    return { ok: true };
  }

  async disconnect(chatId: string): Promise<{ ok: true }> {
    const ids = parseMaxChatIds(await this.setting(NOTIFY_KEY));
    await this.saveNotify(ids.filter((id) => id !== chatId));
    return { ok: true };
  }

  /** Код виден в самом чате и в админке: по нему администратор отличает сотрудника от тёзки. */
  private code(token: string, chatId: string): string {
    return String(createHmac('sha256', token).update(chatId).digest().readUInt32BE(0) % 10_000).padStart(4, '0');
  }

  private async known(chatId: string) {
    const token = await this.setting(TOKEN_KEY);
    const chat = token ? (await this.loadState(token)).chats.find((c) => c.chatId === chatId) : undefined;
    if (!chat) throw new NotFoundException('Чат не найден. Напишите боту любое сообщение и обновите список.');
    return { token, chat };
  }

  private async saveNotify(ids: string[]): Promise<void> {
    await this.prisma.siteSetting.update({ where: { key: NOTIFY_KEY }, data: { value: ids.join(', ') } });
  }

  private async setting(key: string): Promise<string> {
    const row = await this.prisma.siteSetting.findUnique({ where: { key }, select: { value: true } });
    return (row?.value ?? '').trim();
  }

  private async loadState(token: string): Promise<MaxChatsState> {
    const bot = createHash('sha256').update(token).digest('hex').slice(0, 12);
    return parseMaxState(await this.setting(STATE_KEY), bot);
  }

  private async saveState(state: MaxChatsState): Promise<void> {
    const value = JSON.stringify(state);
    await this.prisma.siteSetting.upsert({
      where: { key: STATE_KEY },
      update: { value },
      create: {
        key: STATE_KEY,
        value,
        groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
        label: 'MAX: чаты, где есть бот (заполняется само)',
        fieldType: SiteSettingFieldType.TEXT,
        sortOrder: 23,
      },
    });
  }

  private async chatTitle(token: string, chatId: string): Promise<string> {
    try {
      const data = (await this.get(token, new URL(`${maxApiBase()}/chats/${chatId}`), 5000)) as { title?: unknown };
      return typeof data?.title === 'string' ? data.title.trim().slice(0, 80) : '';
    } catch {
      return '';
    }
  }

  private async get(token: string, url: URL, timeoutMs: number): Promise<unknown> {
    const res = await this.fetchImpl(url, {
      headers: { Authorization: token },
      redirect: 'error',
      signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(timeoutMs)]),
    });
    if (!res.ok) throw new HttpChannelError(`HTTP ${res.status}`, res.status);
    return res.json();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(t);
        this.stop.signal.removeEventListener('abort', done);
        resolve();
      };
      const t = setTimeout(done, ms);
      this.stop.signal.addEventListener('abort', done);
    });
  }
}
