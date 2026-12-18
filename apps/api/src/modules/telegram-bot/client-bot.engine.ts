import {
  ANY,
  BUDGET_OPTIONS,
  CB,
  MENU_LABELS,
  MORTGAGE_AMOUNTS,
  MORTGAGE_DOWN_PCTS,
  MORTGAGE_YEARS,
  ROOM_OPTIONS,
  RateLimiter,
  absoluteUrl,
  blockCardHtml,
  blockUrl,
  buildLeadPayload,
  consentHtml,
  escapeHtml,
  filterSummary,
  filterToListingsQuery,
  formatRub,
  handoverOptions,
  listingCardHtml,
  listingUrl,
  mortgageResultHtml,
  normalizeName,
  normalizeRuPhone,
  parseAmount,
  parseCallback,
  parseMortgagePrograms,
  plural,
  textIntent,
  withUtm,
  type BotAction,
  type BotBlock,
  type BotListing,
  type BotSession,
  type LeadDraft,
  type LeadPayload,
  type PickFilter,
} from './bot-dialog';
import type { BotSessionStore } from './bot-session.store';

/* ─── Зависимости движка (в Nest — реальные сервисы, в тестах — заглушки) ─── */

export interface TelegramApiResult<T = unknown> {
  ok: boolean;
  result?: T;
  description?: string;
}

export interface BotTransport {
  call<T = unknown>(method: string, body: Record<string, unknown>): Promise<TelegramApiResult<T>>;
}

export interface CatalogPage<T> {
  data: T[];
  meta: { page: number; total: number; total_pages: number };
}

export interface BotRegion {
  id: number;
  code: string;
  name: string;
}

export interface BotCatalog {
  regions(): Promise<BotRegion[]>;
  listings(query: Record<string, unknown>): Promise<CatalogPage<BotListing>>;
  blocks(query: Record<string, unknown>): Promise<CatalogPage<BotBlock>>;
  /** Короткие сведения о ЖК для заголовков и заявки */
  block(id: number): Promise<{ id: number; name: string; slug: string; regionCode: string } | null>;
  /** Короткая подпись квартиры для заявки: «2-комн. квартира, 54 м², ЖК „…“» */
  listingLabel(id: number): Promise<string | null>;
  /** Обложки ЖК (первое фото) — для карточек квартир без планировки */
  blockCovers(blockIds: number[]): Promise<Map<number, string>>;
}

export interface BotLeads {
  create(payload: LeadPayload): Promise<{ id: number; duplicateWarning?: unknown }>;
}

export interface BotSettings {
  get(keys: string[]): Promise<Record<string, string>>;
}

export interface BotLogger {
  log(msg: string): void;
  warn(msg: string): void;
}

export interface ClientBotDeps {
  transport: BotTransport;
  catalog: BotCatalog;
  leads: BotLeads;
  settings: BotSettings;
  sessions: BotSessionStore;
  siteUrl: string;
  logger?: BotLogger;
  now?: () => Date;
  /** Не больше N событий от одного чата за минуту */
  rateLimit?: { limit: number; windowMs: number };
  /** Не больше N заявок от одного чата за час */
  leadLimit?: { limit: number; windowMs: number };
}

/* ─── Разбор входящего обновления ─── */

interface Ctx {
  chatId: string;
  private: boolean;
  fromId: string | null;
  username: string | null;
  firstName: string | null;
  /** Нажатие inline-кнопки */
  callbackId?: string;
  callbackData?: string;
  /** Сообщение с кнопкой (для правки на месте) и есть ли у него текст (у фото — подпись) */
  messageId?: number;
  messageHasText?: boolean;
  text?: string;
  contactPhone?: string;
}

type InlineButton = { text: string; callback_data: string } | { text: string; url: string };
type InlineKeyboard = InlineButton[][];

function str(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return null;
}

export function parseUpdate(update: unknown): Ctx | null {
  if (!update || typeof update !== 'object') return null;
  const u = update as Record<string, unknown>;
  const cq = u.callback_query as Record<string, unknown> | undefined;
  if (cq && typeof cq === 'object') {
    const msg = (cq.message ?? {}) as Record<string, unknown>;
    const chat = (msg.chat ?? {}) as Record<string, unknown>;
    const from = (cq.from ?? {}) as Record<string, unknown>;
    const chatId = str(chat.id);
    const id = str(cq.id);
    if (!chatId || !id) return null;
    return {
      chatId,
      private: chat.type === 'private',
      fromId: str(from.id),
      username: typeof from.username === 'string' ? from.username : null,
      firstName: typeof from.first_name === 'string' ? from.first_name : null,
      callbackId: id,
      callbackData: typeof cq.data === 'string' ? cq.data : '',
      messageId: typeof msg.message_id === 'number' ? msg.message_id : undefined,
      messageHasText: typeof msg.text === 'string',
    };
  }
  const msg = (u.message ?? u.edited_message) as Record<string, unknown> | undefined;
  if (!msg || typeof msg !== 'object') return null;
  const chat = (msg.chat ?? {}) as Record<string, unknown>;
  const from = (msg.from ?? {}) as Record<string, unknown>;
  const chatId = str(chat.id);
  if (!chatId) return null;
  const contact = msg.contact as Record<string, unknown> | undefined;
  return {
    chatId,
    private: chat.type === 'private',
    fromId: str(from.id),
    username: typeof from.username === 'string' ? from.username : null,
    firstName: typeof from.first_name === 'string' ? from.first_name : null,
    text: typeof msg.text === 'string' ? msg.text : undefined,
    contactPhone: contact && typeof contact.phone_number === 'string' ? contact.phone_number : undefined,
  };
}

const PER_PAGE_FLATS = 4;
const PER_PAGE_BLOCKS = 5;

/**
 * Клиентский бот: меню, подбор квартир, новостройки, ипотека, заявка с согласием на ПД, контакты.
 * Каталог и заявки — только через сервисы API (те же, что у сайта); ничего не выдумывает.
 */
export class ClientBotEngine {
  private readonly limiter: RateLimiter;
  private readonly leadLimiter: RateLimiter;
  private readonly now: () => Date;
  private regionsCache: { at: number; rows: BotRegion[] } | null = null;

  constructor(private readonly d: ClientBotDeps) {
    this.limiter = new RateLimiter(d.rateLimit?.limit ?? 30, d.rateLimit?.windowMs ?? 60_000);
    this.leadLimiter = new RateLimiter(d.leadLimit?.limit ?? 3, d.leadLimit?.windowMs ?? 60 * 60_000);
    this.now = d.now ?? (() => new Date());
  }

  /** true — обновление обработано клиентским ботом. Никогда не бросает исключений. */
  async handleUpdate(update: unknown): Promise<boolean> {
    const ctx = parseUpdate(update);
    if (!ctx) return false;
    if (!ctx.private) {
      // В группах клиентский бот молчит (там живут служебные уведомления)
      if (ctx.callbackId) await this.answer(ctx);
      return false;
    }
    if (!this.limiter.allow(ctx.chatId, this.now().getTime())) {
      if (ctx.callbackId) await this.answer(ctx, 'Слишком часто. Подождите минуту 🙏');
      return true;
    }
    try {
      if (ctx.callbackId) await this.onCallback(ctx);
      else await this.onMessage(ctx);
    } catch (e) {
      this.d.logger?.warn(`Client bot error: ${e instanceof Error ? e.message : String(e)}`);
      await this.send(ctx.chatId, 'Что-то пошло не так. Попробуйте ещё раз или откройте меню.', {
        keyboard: [[{ text: '🏠 Меню', callback_data: CB.menu }]],
      }).catch(() => undefined);
    }
    return true;
  }

  /* ─── Входящие ─── */

  private async onCallback(ctx: Ctx) {
    const action = parseCallback(ctx.callbackData ?? '');
    await this.answer(ctx);
    await this.dispatch(ctx, action);
  }

  private async dispatch(ctx: Ctx, action: BotAction) {
    switch (action.kind) {
      case 'menu':
      case 'legacy':
        await this.d.sessions.reset(ctx.chatId);
        return this.sendMenu(ctx, false);
      case 'noop':
        return;
      case 'pick_start':
        return this.showRegions(ctx, 'pick');
      case 'pick_rooms':
        return this.showRooms(ctx, action.region);
      case 'pick_budget':
        return this.showBudget(ctx, action.filter);
      case 'pick_handover':
        return this.showHandover(ctx, action.filter);
      case 'pick_results':
        return this.showResults(ctx, action.filter, action.page);
      case 'blocks_start':
        return this.showRegions(ctx, 'blocks');
      case 'blocks_list':
        return this.showBlocks(ctx, action.region, action.page);
      case 'block_flats':
        return this.showBlockFlats(ctx, action.blockId, action.page);
      case 'mortgage_start':
        return this.showMortgageStart(ctx);
      case 'mortgage_amount':
        return this.showMortgageDown(ctx, action.amount);
      case 'mortgage_down':
        return this.showMortgageYears(ctx, action.amount, action.downPct);
      case 'mortgage_result':
        return this.showMortgageResult(ctx, action.amount, action.downPct, action.years);
      case 'lead_start':
        return this.startLead(ctx, action);
      case 'lead_skip_comment':
        return this.afterComment(ctx, null);
      case 'lead_consent_yes':
        return this.submitLead(ctx);
      case 'lead_cancel':
        return this.cancelLead(ctx);
      case 'contacts':
        return this.showContacts(ctx);
    }
  }

  private async onMessage(ctx: Ctx) {
    const session = await this.d.sessions.get(ctx.chatId);

    if (ctx.contactPhone) {
      if (session.step === 'lead_phone') return this.acceptPhone(ctx, session, ctx.contactPhone);
      await this.send(ctx.chatId, 'Чтобы оставить номер, нажмите «📝 Оставить заявку» — менеджер перезвонит.', {
        keyboard: this.menuKeyboard(),
      });
      return;
    }

    const text = (ctx.text ?? '').trim();
    if (!text) {
      await this.send(ctx.chatId, 'Я понимаю текст и кнопки 🙂 Выберите действие в меню.', {
        keyboard: this.menuKeyboard(),
      });
      return;
    }

    const intent = textIntent(text);
    if (intent) {
      if (session.step !== 'idle') await this.d.sessions.reset(ctx.chatId);
      switch (intent) {
        case 'start':
          return this.sendMenu(ctx, true);
        case 'help':
          return this.sendMenu(ctx, false);
        case 'pick':
          return this.showRegions(ctx, 'pick');
        case 'blocks':
          return this.showRegions(ctx, 'blocks');
        case 'mortgage':
          return this.showMortgageStart(ctx);
        case 'lead':
          return this.startLead(ctx, { kind: 'lead_start', type: 'CONSULTATION' });
        case 'contacts':
          return this.showContacts(ctx);
        case 'cancel':
          return this.cancelLead(ctx);
      }
    }

    switch (session.step) {
      case 'lead_name':
        return this.acceptName(ctx, session, text);
      case 'lead_phone':
        return this.acceptPhone(ctx, session, text);
      case 'lead_comment':
        return this.afterComment(ctx, text);
      case 'lead_consent':
        await this.send(ctx.chatId, 'Чтобы отправить заявку, нажмите «✅ Согласен, отправить» выше или «Отмена».', {});
        return;
      case 'mortgage_amount': {
        const amount = parseAmount(text);
        if (!amount) {
          await this.send(
            ctx.chatId,
            'Не понял сумму. Напишите стоимость квартиры, например: <b>6,5 млн</b> или <b>6500000</b>.',
            { html: true },
          );
          return;
        }
        await this.d.sessions.reset(ctx.chatId);
        return this.showMortgageDown(ctx, amount);
      }
      default:
        await this.send(
          ctx.chatId,
          'Я отвечаю кнопками 🙂 Выберите, что нужно, — или оставьте заявку: менеджер ответит на любой вопрос.',
          { keyboard: this.menuKeyboard() },
        );
    }
  }

  /* ─── Меню ─── */

  private menuKeyboard(): InlineKeyboard {
    return [
      [{ text: MENU_LABELS.pick, callback_data: CB.pickStart }],
      [
        { text: MENU_LABELS.blocks, callback_data: CB.blocksStart },
        { text: MENU_LABELS.mortgage, callback_data: CB.mortgageStart },
      ],
      [
        { text: MENU_LABELS.lead, callback_data: CB.leadGeneral },
        { text: MENU_LABELS.contacts, callback_data: CB.contacts },
      ],
      [{ text: MENU_LABELS.site, url: withUtm(`${this.d.siteUrl}/catalog`, 'bot_menu') }],
    ];
  }

  /** Нижняя клавиатура: всегда под рукой, дублирует главное меню */
  private replyKeyboard() {
    return {
      keyboard: [
        [{ text: MENU_LABELS.pick }, { text: MENU_LABELS.blocks }],
        [{ text: MENU_LABELS.mortgage }, { text: MENU_LABELS.lead }],
        [{ text: MENU_LABELS.contacts }],
      ],
      resize_keyboard: true,
      is_persistent: true,
      input_field_placeholder: 'Выберите действие',
    };
  }

  private async sendMenu(ctx: Ctx, greet: boolean) {
    const regions = await this.regions().catch(() => [] as BotRegion[]);
    const cities = regions.map((r) => r.name).join(', ');
    if (greet) {
      const hello = ctx.firstName ? `Здравствуйте, ${escapeHtml(ctx.firstName.slice(0, 64))}! 👋` : 'Здравствуйте! 👋';
      await this.send(ctx.chatId, hello, { html: true, replyMarkup: this.replyKeyboard() });
    }
    const caption = [
      '<b>Южный акцент</b> — агентство недвижимости.',
      cities ? `Новостройки и квартиры: ${escapeHtml(cities)}.` : null,
      '',
      'Что могу:',
      '🔎 подобрать квартиру по городу, комнатам, бюджету и сроку сдачи',
      '🏙 показать новостройки и квартиры в них',
      '💰 посчитать ипотеку',
      '📝 принять заявку — менеджер перезвонит и всё расскажет',
    ]
      .filter((x) => x !== null)
      .join('\n');
    const keyboard = this.menuKeyboard();
    if (greet) {
      const s = await this.d.settings.get(['og_image']).catch(() => ({}) as Record<string, string>);
      const photo =
        absoluteUrl(this.d.siteUrl, s.og_image?.trim() || null) ?? `${this.d.siteUrl}/og-yugaktsent.jpg`;
      if (await this.sendPhoto(ctx.chatId, photo, caption, keyboard)) return;
    }
    await this.screen(ctx, caption, keyboard);
  }

  /* ─── Подбор ─── */

  async regions(): Promise<BotRegion[]> {
    const t = this.now().getTime();
    if (this.regionsCache && t - this.regionsCache.at < 5 * 60_000) return this.regionsCache.rows;
    const rows = (await this.d.catalog.regions()).map((r) => ({ ...r, code: r.code.toLowerCase() }));
    this.regionsCache = { at: t, rows };
    return rows;
  }

  private async regionByCode(code: string): Promise<BotRegion | null> {
    return (await this.regions()).find((r) => r.code === code) ?? null;
  }

  private async showRegions(ctx: Ctx, mode: 'pick' | 'blocks') {
    await this.d.sessions.reset(ctx.chatId);
    const regions = await this.regions();
    if (!regions.length) {
      await this.screen(ctx, 'Каталог обновляется. Оставьте заявку — менеджер подберёт варианты.', [
        [{ text: MENU_LABELS.lead, callback_data: CB.leadGeneral }],
        [{ text: '🏠 Меню', callback_data: CB.menu }],
      ]);
      return;
    }
    const buttons = regions.map((r) => ({
      text: r.name,
      callback_data: mode === 'pick' ? CB.pickRooms(r.code) : CB.blocksList(r.code, 1),
    }));
    const title =
      mode === 'pick'
        ? '<b>🔎 Подбор квартиры</b>\nШаг 1 из 4. В каком городе ищете?'
        : '<b>🏙 Новостройки</b>\nВыберите город:';
    await this.screen(ctx, title, [...chunk(buttons, 2), [{ text: '🏠 Меню', callback_data: CB.menu }]]);
  }

  private async showRooms(ctx: Ctx, region: string) {
    const r = await this.regionByCode(region);
    if (!r) return this.showRegions(ctx, 'pick');
    const base: PickFilter = { region, rooms: ANY, budget: ANY, handover: ANY };
    const buttons = ROOM_OPTIONS.map((o) => ({ text: o.label, callback_data: CB.pickBudget({ ...base, rooms: o.code }) }));
    await this.screen(ctx, `<b>🔎 ${escapeHtml(r.name)}</b>\nШаг 2 из 4. Сколько комнат?`, [
      ...chunk(buttons, 2),
      [
        { text: '« Город', callback_data: CB.pickStart },
        { text: '🏠 Меню', callback_data: CB.menu },
      ],
    ]);
  }

  private async showBudget(ctx: Ctx, f: PickFilter) {
    const r = await this.regionByCode(f.region);
    if (!r) return this.showRegions(ctx, 'pick');
    const buttons = BUDGET_OPTIONS.map((o) => ({ text: o.label, callback_data: CB.pickHandover({ ...f, budget: o.code }) }));
    await this.screen(ctx, `<b>🔎 ${escapeHtml(filterSummary(f, r.name))}</b>\nШаг 3 из 4. Какой бюджет?`, [
      ...chunk(buttons, 2),
      [
        { text: '« Комнаты', callback_data: CB.pickRooms(f.region) },
        { text: '🏠 Меню', callback_data: CB.menu },
      ],
    ]);
  }

  private async showHandover(ctx: Ctx, f: PickFilter) {
    const r = await this.regionByCode(f.region);
    if (!r) return this.showRegions(ctx, 'pick');
    const buttons = handoverOptions(this.now()).map((o) => ({
      text: o.label,
      callback_data: CB.pickResults({ ...f, handover: o.code }, 1),
    }));
    await this.screen(ctx, `<b>🔎 ${escapeHtml(filterSummary(f, r.name))}</b>\nШаг 4 из 4. Когда нужен дом?`, [
      ...chunk(buttons, 2),
      [
        { text: '« Бюджет', callback_data: CB.pickBudget(f) },
        { text: '🏠 Меню', callback_data: CB.menu },
      ],
    ]);
  }

  private async showResults(ctx: Ctx, f: PickFilter, page: number) {
    const r = await this.regionByCode(f.region);
    if (!r) return this.showRegions(ctx, 'pick');
    const summary = filterSummary(f, r.name);
    const res = await this.d.catalog.listings(filterToListingsQuery(f, r.id, page, PER_PAGE_FLATS));
    const total = res.meta.total;
    if (!total || !res.data.length) {
      await this.screen(
        ctx,
        `<b>🔎 ${escapeHtml(summary)}</b>\n\nСейчас в каталоге нет квартир с такими параметрами 😔\n` +
          'Попробуйте изменить бюджет или срок сдачи — или оставьте заявку: менеджер подберёт варианты, в том числе те, что ещё не на сайте.',
        [
          [
            { text: '💰 Другой бюджет', callback_data: CB.pickBudget(f) },
            { text: '🗓 Другой срок', callback_data: CB.pickHandover(f) },
          ],
          [{ text: '📝 Подберите мне', callback_data: CB.leadPick(f) }],
          [{ text: '🏠 Меню', callback_data: CB.menu }],
        ],
      );
      return;
    }
    if (page === 1) {
      await this.screen(
        ctx,
        `<b>🔎 ${escapeHtml(summary)}</b>\nНашлось ${total} ${plural(total, 'квартира', 'квартиры', 'квартир')} — от недорогих к дорогим 👇`,
        [],
      );
    }
    await this.sendListingCards(ctx.chatId, res.data, 'bot_pick');
    const shownTo = Math.min(total, (res.meta.page - 1) * PER_PAGE_FLATS + res.data.length);
    const kb: InlineKeyboard = [];
    if (res.meta.page < res.meta.total_pages) {
      kb.push([{ text: `Ещё ${Math.min(PER_PAGE_FLATS, total - shownTo)} ▶`, callback_data: CB.pickResults(f, res.meta.page + 1) }]);
    }
    kb.push([
      { text: '🎯 Изменить параметры', callback_data: CB.pickRooms(f.region) },
      { text: '📝 Подберите мне', callback_data: CB.leadPick(f) },
    ]);
    kb.push([
      {
        text: '🌐 Все на сайте',
        url: withUtm(`${this.d.siteUrl}/catalog`, 'bot_pick'),
      },
      { text: '🏠 Меню', callback_data: CB.menu },
    ]);
    await this.send(ctx.chatId, `Показано ${shownTo} из ${total}`, { keyboard: kb });
  }

  private async sendListingCards(chatId: string, rows: BotListing[], campaign: string) {
    const blockIds = rows
      .filter((l) => !l.apartment?.planUrl && !l.apartment?.finishingPhotoUrl)
      .map((l) => (l as { blockId?: number | null }).blockId)
      .filter((x): x is number => typeof x === 'number');
    const covers = blockIds.length ? await this.d.catalog.blockCovers(blockIds).catch(() => new Map<number, string>()) : new Map<number, string>();
    for (const l of rows) {
      const caption = listingCardHtml(l, this.now());
      const kb: InlineKeyboard = [
        [{ text: '🔗 Подробнее на сайте', url: withUtm(listingUrl(this.d.siteUrl, l), campaign) }],
        [{ text: '💬 Хочу консультацию', callback_data: CB.leadListing(l.id) }],
      ];
      const blockId = (l as { blockId?: number | null }).blockId;
      const photo =
        absoluteUrl(this.d.siteUrl, l.apartment?.planUrl) ??
        absoluteUrl(this.d.siteUrl, l.apartment?.finishingPhotoUrl) ??
        (blockId != null ? absoluteUrl(this.d.siteUrl, covers.get(blockId)) : null);
      if (photo && (await this.sendPhoto(chatId, photo, caption, kb))) continue;
      await this.send(chatId, caption, { html: true, keyboard: kb });
    }
  }

  /* ─── Новостройки ─── */

  private async showBlocks(ctx: Ctx, region: string, page: number) {
    const r = await this.regionByCode(region);
    if (!r) return this.showRegions(ctx, 'blocks');
    const res = await this.d.catalog.blocks({ region_id: r.id, page, per_page: PER_PAGE_BLOCKS });
    if (!res.meta.total || !res.data.length) {
      await this.screen(ctx, `В городе ${escapeHtml(r.name)} пока нет новостроек в каталоге.`, [
        [{ text: '« Города', callback_data: CB.blocksStart }],
        [{ text: '🏠 Меню', callback_data: CB.menu }],
      ]);
      return;
    }
    if (page === 1) {
      await this.screen(
        ctx,
        `<b>🏙 Новостройки — ${escapeHtml(r.name)}</b>\nВ каталоге ${res.meta.total} ${plural(res.meta.total, 'жилой комплекс', 'жилых комплекса', 'жилых комплексов')} 👇`,
        [],
      );
    }
    for (const b of res.data) {
      const caption = blockCardHtml(b, this.now());
      const kb: InlineKeyboard = [
        [
          { text: '🏠 Квартиры в ЖК', callback_data: CB.blockFlats(b.id, 1) },
          { text: '🔗 На сайте', url: withUtm(blockUrl(this.d.siteUrl, b), 'bot_blocks') },
        ],
        [{ text: '💬 Консультация по ЖК', callback_data: CB.leadBlock(b.id) }],
      ];
      const photo = absoluteUrl(this.d.siteUrl, b.images?.[0]?.url);
      if (photo && (await this.sendPhoto(ctx.chatId, photo, caption, kb))) continue;
      await this.send(ctx.chatId, caption, { html: true, keyboard: kb });
    }
    const shown = Math.min(res.meta.total, (res.meta.page - 1) * PER_PAGE_BLOCKS + res.data.length);
    const kb: InlineKeyboard = [];
    if (res.meta.page < res.meta.total_pages) {
      kb.push([{ text: 'Ещё ЖК ▶', callback_data: CB.blocksList(region, res.meta.page + 1) }]);
    }
    kb.push([
      { text: '« Города', callback_data: CB.blocksStart },
      { text: '🏠 Меню', callback_data: CB.menu },
    ]);
    await this.send(ctx.chatId, `Показано ${shown} из ${res.meta.total}`, { keyboard: kb });
  }

  private async showBlockFlats(ctx: Ctx, blockId: number, page: number) {
    const block = await this.d.catalog.block(blockId);
    if (!block) {
      await this.send(ctx.chatId, 'Этот ЖК больше не в каталоге.', { keyboard: this.menuKeyboard() });
      return;
    }
    const res = await this.d.catalog.listings({
      block_id: blockId,
      kind: 'APARTMENT',
      sort: 'price_asc',
      page,
      per_page: PER_PAGE_FLATS,
    });
    const back: InlineKeyboard = [
      [{ text: '💬 Консультация по ЖК', callback_data: CB.leadBlock(blockId) }],
      [
        { text: '« Новостройки', callback_data: CB.blocksList(block.regionCode.toLowerCase(), 1) },
        { text: '🏠 Меню', callback_data: CB.menu },
      ],
    ];
    if (!res.meta.total || !res.data.length) {
      await this.send(
        ctx.chatId,
        `В ЖК «${escapeHtml(block.name)}» сейчас нет квартир в открытой продаже. Оставьте заявку — уточним наличие у застройщика.`,
        { html: true, keyboard: back },
      );
      return;
    }
    if (page === 1) {
      await this.send(
        ctx.chatId,
        `<b>🏢 ЖК «${escapeHtml(block.name)}»</b>\nВ продаже ${res.meta.total} ${plural(res.meta.total, 'квартира', 'квартиры', 'квартир')} — от недорогих 👇`,
        { html: true },
      );
    }
    await this.sendListingCards(ctx.chatId, res.data, 'bot_blocks');
    const shown = Math.min(res.meta.total, (res.meta.page - 1) * PER_PAGE_FLATS + res.data.length);
    const kb: InlineKeyboard = [];
    if (res.meta.page < res.meta.total_pages) {
      kb.push([{ text: 'Ещё квартиры ▶', callback_data: CB.blockFlats(blockId, res.meta.page + 1) }]);
    }
    await this.send(ctx.chatId, `Показано ${shown} из ${res.meta.total}`, { keyboard: [...kb, ...back] });
  }

  /* ─── Ипотека ─── */

  private async showMortgageStart(ctx: Ctx) {
    const session = await this.d.sessions.get(ctx.chatId);
    await this.d.sessions.set(ctx.chatId, { ...session, step: 'mortgage_amount', lead: undefined });
    const buttons = MORTGAGE_AMOUNTS.map((a) => ({ text: formatRub(a).replace(' 000 000 ₽', ' млн ₽'), callback_data: CB.mortgageAmount(a) }));
    await this.screen(
      ctx,
      '<b>💰 Расчёт ипотеки</b>\nСколько стоит квартира? Выберите или напишите сумму сообщением, например <b>6,5 млн</b>.',
      [...chunk(buttons, 3), [{ text: '🏠 Меню', callback_data: CB.menu }]],
    );
  }

  private async showMortgageDown(ctx: Ctx, amount: number) {
    await this.d.sessions.reset(ctx.chatId);
    const buttons = MORTGAGE_DOWN_PCTS.map((p) => ({
      text: `${p} % · ${formatRub((amount * p) / 100)}`,
      callback_data: CB.mortgageDown(amount, p),
    }));
    await this.screen(ctx, `<b>💰 Квартира за ${escapeHtml(formatRub(amount))}</b>\nКакой первый взнос?`, [
      ...chunk(buttons, 1),
      [
        { text: '« Сумма', callback_data: CB.mortgageStart },
        { text: '🏠 Меню', callback_data: CB.menu },
      ],
    ]);
  }

  private async showMortgageYears(ctx: Ctx, amount: number, downPct: number) {
    const buttons = MORTGAGE_YEARS.map((y) => ({
      text: `${y} ${plural(y, 'год', 'года', 'лет')}`,
      callback_data: CB.mortgageResult(amount, downPct, y),
    }));
    await this.screen(
      ctx,
      `<b>💰 ${escapeHtml(formatRub(amount))}, взнос ${downPct} %</b>\nНа какой срок?`,
      [
        ...chunk(buttons, 2),
        [
          { text: '« Взнос', callback_data: CB.mortgageAmount(amount) },
          { text: '🏠 Меню', callback_data: CB.menu },
        ],
      ],
    );
  }

  private async showMortgageResult(ctx: Ctx, amount: number, downPct: number, years: number) {
    const s = await this.d.settings.get(['mortgage_programs_json']).catch(() => ({}) as Record<string, string>);
    const programs = parseMortgagePrograms(s.mortgage_programs_json);
    await this.screen(ctx, mortgageResultHtml(amount, downPct, years, programs), [
      [{ text: '📝 Заявка на ипотеку', callback_data: CB.leadMortgage }],
      [
        { text: '🔁 Пересчитать', callback_data: CB.mortgageStart },
        { text: '🔎 Подобрать квартиру', callback_data: CB.pickStart },
      ],
      [
        { text: '🌐 Калькулятор на сайте', url: withUtm(`${this.d.siteUrl}/mortgage`, 'bot_mortgage') },
        { text: '🏠 Меню', callback_data: CB.menu },
      ],
    ]);
  }

  /* ─── Заявка ─── */

  private async startLead(ctx: Ctx, action: Extract<BotAction, { kind: 'lead_start' }>) {
    let context = action.context;
    if (action.listingId) {
      const label = await this.d.catalog.listingLabel(action.listingId).catch(() => null);
      context = label ? `Квартира: ${label} (№${action.listingId})` : `Квартира №${action.listingId}`;
    } else if (action.blockId) {
      const b = await this.d.catalog.block(action.blockId).catch(() => null);
      context = b ? `ЖК «${b.name}»` : undefined;
    } else if (action.filter) {
      const r = await this.regionByCode(action.filter.region).catch(() => null);
      context = `Подбор: ${filterSummary(action.filter, r?.name ?? action.filter.region)}`;
    }
    const lead: LeadDraft = {
      type: action.type,
      ...(action.listingId ? { listingId: action.listingId } : {}),
      ...(action.blockId && !action.listingId ? { blockId: action.blockId } : {}),
      ...(context ? { context } : {}),
    };
    await this.d.sessions.set(ctx.chatId, { step: 'lead_name', lead, updatedAt: Date.now() });
    const intro = [
      '<b>📝 Заявка менеджеру</b>',
      context ? `По объекту: ${escapeHtml(context)}` : 'Подберём квартиру, расскажем про ипотеку и условия застройщиков.',
      '',
      'Шаг 1 из 3. Как к вам обращаться? Напишите имя.',
    ].join('\n');
    const suggested = ctx.firstName ? normalizeName(ctx.firstName) : null;
    await this.send(ctx.chatId, intro, {
      html: true,
      replyMarkup: suggested
        ? { keyboard: [[{ text: suggested }], [{ text: 'Отмена' }]], resize_keyboard: true, one_time_keyboard: true }
        : { keyboard: [[{ text: 'Отмена' }]], resize_keyboard: true, one_time_keyboard: true },
    });
  }

  private async acceptName(ctx: Ctx, session: BotSession, text: string) {
    const name = normalizeName(text);
    if (!name || !session.lead) {
      await this.send(ctx.chatId, 'Напишите, пожалуйста, имя буквами — от 2 до 100 символов.', {});
      return;
    }
    await this.d.sessions.set(ctx.chatId, { ...session, step: 'lead_phone', lead: { ...session.lead, name } });
    await this.send(
      ctx.chatId,
      `Приятно познакомиться, ${escapeHtml(name)}!\n\nШаг 2 из 3. Оставьте номер телефона: нажмите «📱 Поделиться номером» внизу или напишите номер, например <b>+7 900 123-45-67</b>.`,
      {
        html: true,
        replyMarkup: {
          keyboard: [[{ text: '📱 Поделиться номером', request_contact: true }], [{ text: 'Отмена' }]],
          resize_keyboard: true,
          one_time_keyboard: true,
        },
      },
    );
  }

  private async acceptPhone(ctx: Ctx, session: BotSession, raw: string) {
    const phone = normalizeRuPhone(raw);
    if (!phone || !session.lead) {
      await this.send(
        ctx.chatId,
        'Нужен российский номер: +7 и 10 цифр, например <b>+7 900 123-45-67</b>. Попробуйте ещё раз.',
        { html: true },
      );
      return;
    }
    await this.d.sessions.set(ctx.chatId, { ...session, step: 'lead_comment', lead: { ...session.lead, phone } });
    await this.send(ctx.chatId, `Номер ${escapeHtml(phone)} записал ✅`, {
      html: true,
      replyMarkup: { remove_keyboard: true },
    });
    await this.send(
      ctx.chatId,
      'Шаг 3 из 3. Добавьте комментарий — удобное время звонка, бюджет, пожелания. Или нажмите «Пропустить».',
      {
        keyboard: [
          [{ text: 'Пропустить ▶', callback_data: CB.leadSkipComment }],
          [{ text: '✖️ Отмена', callback_data: CB.leadCancel }],
        ],
      },
    );
  }

  private async afterComment(ctx: Ctx, text: string | null) {
    const session = await this.d.sessions.get(ctx.chatId);
    if (!session.lead?.name || !session.lead.phone || (session.step !== 'lead_comment' && session.step !== 'lead_consent')) {
      return this.leadExpired(ctx);
    }
    const comment = text ? text.replace(/\s+/g, ' ').trim().slice(0, 1000) : session.lead.comment;
    const lead: LeadDraft = { ...session.lead, ...(comment ? { comment } : {}) };
    await this.d.sessions.set(ctx.chatId, { ...session, step: 'lead_consent', lead });
    await this.send(ctx.chatId, consentHtml(this.d.siteUrl, lead), {
      html: true,
      keyboard: [
        [{ text: '✅ Согласен, отправить', callback_data: CB.leadConsentYes }],
        [{ text: '✖️ Отмена', callback_data: CB.leadCancel }],
      ],
    });
  }

  private async submitLead(ctx: Ctx) {
    const session = await this.d.sessions.get(ctx.chatId);
    if (session.step !== 'lead_consent' || !session.lead) return this.leadExpired(ctx);
    const payload = buildLeadPayload(session.lead, { siteUrl: this.d.siteUrl, telegramUsername: ctx.username });
    if (!payload) return this.leadExpired(ctx);
    if (!this.leadLimiter.allow(ctx.chatId, this.now().getTime())) {
      await this.send(ctx.chatId, 'Заявка уже у нас — менеджер скоро свяжется. Если срочно, позвоните нам: /contacts', {
        keyboard: this.menuKeyboard(),
      });
      return;
    }
    // Сначала закрываем шаг: повторное нажатие «Согласен» не создаст вторую заявку
    await this.d.sessions.reset(ctx.chatId);
    let created: { id: number; duplicateWarning?: unknown };
    try {
      created = await this.d.leads.create(payload);
    } catch (e) {
      this.d.logger?.warn(`Client bot lead create failed: ${e instanceof Error ? e.message : String(e)}`);
      await this.d.sessions.set(ctx.chatId, session);
      await this.send(ctx.chatId, 'Не получилось отправить заявку. Нажмите «Согласен» ещё раз через минуту или позвоните нам.', {
        keyboard: [
          [{ text: '✅ Отправить ещё раз', callback_data: CB.leadConsentYes }],
          [{ text: MENU_LABELS.contacts, callback_data: CB.contacts }],
        ],
      });
      return;
    }
    this.d.logger?.log(`Client bot lead created: request #${created.id}`);
    const s = await this.d.settings
      .get(['contacts_work_hours', 'work_hours', 'phone_main'])
      .catch(() => ({}) as Record<string, string>);
    const hours = (s.contacts_work_hours || s.work_hours || '').trim();
    const phone = (s.phone_main || '').trim();
    const text = [
      `<b>✅ Заявка №${created.id} принята!</b>`,
      '',
      `Менеджер «Южный акцент» перезвонит${hours ? ` в рабочее время (${escapeHtml(hours)})` : ' в ближайшее рабочее время'}.`,
      created.duplicateWarning ? 'Видим, что вы уже обращались — передали менеджеру, он свяжется с вами.' : null,
      phone ? `Если срочно — звоните: ${escapeHtml(phone)}` : null,
    ]
      .filter((x) => x !== null)
      .join('\n');
    await this.send(ctx.chatId, text, { html: true, replyMarkup: this.replyKeyboard() });
    await this.send(ctx.chatId, 'Пока ждёте звонка — посмотрите ещё варианты:', { keyboard: this.menuKeyboard() });
  }

  private async cancelLead(ctx: Ctx) {
    await this.d.sessions.reset(ctx.chatId);
    await this.send(ctx.chatId, 'Хорошо, отменил. Чем ещё помочь?', { replyMarkup: this.replyKeyboard() });
    await this.send(ctx.chatId, 'Главное меню:', { keyboard: this.menuKeyboard() });
  }

  private async leadExpired(ctx: Ctx) {
    await this.d.sessions.reset(ctx.chatId);
    await this.send(ctx.chatId, 'Эта заявка устарела. Начните заново — это займёт минуту.', {
      keyboard: [[{ text: MENU_LABELS.lead, callback_data: CB.leadGeneral }], [{ text: '🏠 Меню', callback_data: CB.menu }]],
    });
  }

  /* ─── Контакты ─── */

  private async showContacts(ctx: Ctx) {
    const s = await this.d.settings.get([
      'phone_main',
      'phone_secondary',
      'contacts_email',
      'email',
      'contacts_address',
      'address',
      'contacts_work_hours',
      'work_hours',
      'office_lat',
      'office_lng',
      'telegram_url',
      'vk_url',
      'max_url',
      'dzen_url',
      'youtube_url',
    ]);
    const v = (k: string) => (s[k] ?? '').trim();
    const email = v('contacts_email') || v('email');
    const address = v('contacts_address') || v('address');
    const hours = v('contacts_work_hours') || v('work_hours');
    const text = [
      '<b>📍 Агентство недвижимости «Южный акцент»</b>',
      '',
      v('phone_main') ? `📞 ${escapeHtml(v('phone_main'))}` : null,
      v('phone_secondary') ? `📞 ${escapeHtml(v('phone_secondary'))}` : null,
      email ? `✉️ ${escapeHtml(email)}` : null,
      address ? `🏢 ${escapeHtml(address)}` : null,
      hours ? `🕘 ${escapeHtml(hours)}` : null,
    ]
      .filter((x) => x !== null)
      .join('\n');
    const kb: InlineKeyboard = [];
    const lat = Number(v('office_lat').replace(',', '.'));
    const lng = Number(v('office_lng').replace(',', '.'));
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
      kb.push([{ text: '🗺 Офис на карте', url: `https://yandex.ru/maps/?pt=${lng},${lat}&z=16&l=map` }]);
    }
    kb.push([{ text: '🌐 Контакты на сайте', url: withUtm(`${this.d.siteUrl}/contacts`, 'bot_contacts') }]);
    const socials = [
      { key: 'telegram_url', label: 'Telegram-канал' },
      { key: 'vk_url', label: 'ВКонтакте' },
      { key: 'max_url', label: 'MAX' },
      { key: 'dzen_url', label: 'Дзен' },
      { key: 'youtube_url', label: 'YouTube' },
    ]
      .filter((x) => /^https:\/\/[^\s]+$/i.test(v(x.key)))
      .map((x) => ({ text: x.label, url: v(x.key) }));
    kb.push(...chunk(socials, 3));
    kb.push([
      { text: MENU_LABELS.lead, callback_data: CB.leadGeneral },
      { text: '🏠 Меню', callback_data: CB.menu },
    ]);
    await this.screen(ctx, text, kb);
  }

  /* ─── Отправка ─── */

  private async answer(ctx: Ctx, text?: string) {
    if (!ctx.callbackId) return;
    await this.d.transport
      .call('answerCallbackQuery', { callback_query_id: ctx.callbackId, ...(text ? { text } : {}) })
      .catch(() => undefined);
  }

  /** Экран шага: правим сообщение с нажатой кнопкой, если это текст; иначе отправляем новое. */
  private async screen(ctx: Ctx, html: string, keyboard: InlineKeyboard) {
    const markup = keyboard.length ? { inline_keyboard: keyboard } : undefined;
    if (ctx.callbackId && ctx.messageId && ctx.messageHasText) {
      const r = await this.d.transport.call('editMessageText', {
        chat_id: ctx.chatId,
        message_id: ctx.messageId,
        text: html,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(markup ? { reply_markup: markup } : {}),
      });
      // Правим только один раз за нажатие: дальше — новые сообщения (карточки)
      ctx.messageHasText = false;
      if (r.ok || /not modified/i.test(r.description ?? '')) return;
    }
    await this.send(ctx.chatId, html, { html: true, ...(keyboard.length ? { keyboard } : {}) });
  }

  private async send(
    chatId: string,
    text: string,
    opts: { html?: boolean; keyboard?: InlineKeyboard; replyMarkup?: Record<string, unknown> },
  ): Promise<boolean> {
    const markup = opts.replyMarkup ?? (opts.keyboard?.length ? { inline_keyboard: opts.keyboard } : undefined);
    const r = await this.d.transport.call('sendMessage', {
      chat_id: chatId,
      text,
      ...(opts.html !== false ? { parse_mode: 'HTML' } : {}),
      disable_web_page_preview: true,
      ...(markup ? { reply_markup: markup } : {}),
    });
    if (!r.ok) this.d.logger?.warn(`Client bot sendMessage failed: ${r.description ?? 'unknown'}`);
    return r.ok;
  }

  private async sendPhoto(chatId: string, photo: string, caption: string, keyboard: InlineKeyboard): Promise<boolean> {
    if (caption.length > 1024) return false;
    const r = await this.d.transport.call('sendPhoto', {
      chat_id: chatId,
      photo,
      caption,
      parse_mode: 'HTML',
      ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    });
    return r.ok;
  }
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

