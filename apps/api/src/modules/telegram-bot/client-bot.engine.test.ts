import { describe, expect, it, vi } from 'vitest';
import { CB, PD_CONSENT_VERSION, encodeFilter, type BotListing, type LeadPayload } from './bot-dialog';
import { BotSessionStore } from './bot-session.store';
import { ClientBotEngine, type BotCatalog, type CatalogPage } from './client-bot.engine';

const SITE = 'https://www.ugakcent.ru';
const CHAT = 1001;

function flat(id: number, extra: Partial<BotListing> = {}): BotListing & { blockId: number } {
  return {
    id,
    blockId: 7,
    price: 5_000_000 + id,
    block: { name: 'Море', slug: 'more' },
    apartment: { areaTotal: 40, floor: 3, floorsTotal: 9, roomType: { name: '1-комнатная' }, planUrl: `/uploads/plan-${id}.jpg` },
    ...extra,
  };
}

function setup(opts: { listings?: CatalogPage<BotListing>; leadFails?: boolean; photoOk?: boolean } = {}) {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  const transport = {
    call: vi.fn(async (method: string, body: Record<string, unknown>) => {
      calls.push({ method, body });
      if (method === 'sendPhoto') return { ok: opts.photoOk ?? true };
      return { ok: true, result: {} };
    }),
  };
  const listingsPage: CatalogPage<BotListing> = opts.listings ?? {
    data: [flat(1), flat(2), flat(3), flat(4)],
    meta: { page: 1, total: 6, total_pages: 2 },
  };
  const catalog: BotCatalog = {
    regions: vi.fn(async () => [
      { id: 1, code: 'ANAPA', name: 'Анапа' },
      { id: 4, code: 'KRASNODAR', name: 'Краснодар' },
    ]),
    listings: vi.fn(async () => listingsPage),
    blocks: vi.fn(async () => ({
      data: [{ id: 7, name: 'Море', slug: 'more', images: [{ url: '/uploads/b7.jpg' }], listingPriceMin: 4_900_000, _count: { listings: 12 } }],
      meta: { page: 1, total: 1, total_pages: 1 },
    })),
    block: vi.fn(async (id: number) => (id === 7 ? { id: 7, name: 'Море', slug: 'more', regionCode: 'anapa' } : null)),
    listingLabel: vi.fn(async () => '1-комн. квартира, 40 м², ЖК «Море»'),
    blockCovers: vi.fn(async () => new Map<number, string>()),
  };
  const created: LeadPayload[] = [];
  const leads = {
    create: vi.fn(async (p: LeadPayload) => {
      if (opts.leadFails) throw new Error('db down');
      created.push(p);
      return { id: 500 + created.length };
    }),
  };
  const settings = {
    get: vi.fn(async () => ({
      phone_main: '+7 (904) 539-34-34',
      contacts_work_hours: 'пн–пт 9:00–18:00',
      contacts_address: 'Анапа, ул. Крымская, 1',
      office_lat: '44.8956',
      office_lng: '37.3163',
      telegram_url: 'https://t.me/ug_akcent',
      vk_url: 'https://vk.ru/ug_novostroyki',
      dzen_url: 'javascript:alert(1)',
    })),
  };
  const engine = new ClientBotEngine({
    transport,
    catalog,
    leads,
    settings,
    sessions: new BotSessionStore(null),
    siteUrl: SITE,
    now: () => new Date('2026-12-18T10:00:00Z'),
  });
  let updateId = 0;
  const msg = (text: string, extra: Record<string, unknown> = {}) =>
    engine.handleUpdate({
      update_id: ++updateId,
      message: {
        message_id: updateId,
        chat: { id: CHAT, type: 'private' },
        from: { id: CHAT, first_name: 'Анна', username: 'anna_tg' },
        text,
        ...extra,
      },
    });
  const contact = (phone: string) =>
    engine.handleUpdate({
      update_id: ++updateId,
      message: {
        message_id: updateId,
        chat: { id: CHAT, type: 'private' },
        from: { id: CHAT, first_name: 'Анна' },
        contact: { phone_number: phone, first_name: 'Анна', user_id: CHAT },
      },
    });
  const press = (data: string, messageText = true) =>
    engine.handleUpdate({
      update_id: ++updateId,
      callback_query: {
        id: `cb${updateId}`,
        data,
        from: { id: CHAT, first_name: 'Анна', username: 'anna_tg' },
        message: { message_id: 10, chat: { id: CHAT, type: 'private' }, ...(messageText ? { text: 'x' } : { caption: 'x' }) },
      },
    });
  const texts = () => calls.map((c) => String(c.body.text ?? c.body.caption ?? '')).join('\n---\n');
  const reset = () => {
    calls.length = 0;
  };
  return { engine, calls, catalog, leads, created, settings, msg, contact, press, texts, reset };
}

function buttons(body: Record<string, unknown>): Array<{ text: string; callback_data?: string; url?: string }> {
  const kb = (body.reply_markup as { inline_keyboard?: Array<Array<{ text: string; callback_data?: string; url?: string }>> })
    ?.inline_keyboard;
  return (kb ?? []).flat();
}

describe('клиентский бот: /start и меню', () => {
  it('приветствие с фото, нижним меню и кнопками разделов', async () => {
    const t = setup();
    await t.msg('/start');
    expect(t.calls[0].method).toBe('sendMessage');
    expect(String(t.calls[0].body.text)).toContain('Здравствуйте, Анна');
    const reply = t.calls[0].body.reply_markup as { keyboard: Array<Array<{ text: string }>> };
    expect(reply.keyboard.flat().map((b) => b.text)).toContain('🔎 Подобрать квартиру');

    const photo = t.calls[1];
    expect(photo.method).toBe('sendPhoto');
    expect(photo.body.photo).toBe(`${SITE}/og-yugaktsent.jpg`);
    expect(String(photo.body.caption)).toContain('Южный акцент');
    expect(String(photo.body.caption)).toContain('Анапа, Краснодар');
    const labels = buttons(photo.body).map((b) => b.text);
    expect(labels).toEqual([
      '🔎 Подобрать квартиру',
      '🏙 Новостройки',
      '💰 Ипотека',
      '📝 Оставить заявку',
      '📍 Контакты',
      '🌐 Открыть сайт',
    ]);
    expect(buttons(photo.body).find((b) => b.url)?.url).toContain('utm_source=telegram_bot');
  });

  it('если фото не отправилось — меню текстом', async () => {
    const t = setup({ photoOk: false });
    await t.msg('/start');
    expect(t.calls.map((c) => c.method)).toEqual(['sendMessage', 'sendPhoto', 'sendMessage']);
    expect(buttons(t.calls[2].body)).toHaveLength(6);
  });

  it('в группах клиентский бот молчит', async () => {
    const t = setup();
    const handled = await t.engine.handleUpdate({
      message: { chat: { id: -100, type: 'supergroup' }, from: { id: 5 }, text: '/start' },
    });
    expect(handled).toBe(false);
    expect(t.calls).toHaveLength(0);
  });

  it('стикер, голосовое, неизвестный текст и мусор не роняют бота', async () => {
    const t = setup();
    await t.msg('', { text: undefined, sticker: { file_id: 'x' } });
    await t.msg('привет, есть что-нибудь у моря?');
    await t.engine.handleUpdate(null);
    await t.engine.handleUpdate({ weird: true });
    await t.press('cat|p|2'); // кнопка прошлой версии бота
    expect(t.texts()).toContain('Я понимаю текст и кнопки');
    expect(t.texts()).toContain('Я отвечаю кнопками');
    expect(t.calls.filter((c) => c.method === 'answerCallbackQuery')).toHaveLength(1);
  });

  it('ошибка каталога — понятное сообщение, а не падение', async () => {
    const t = setup();
    (t.catalog.listings as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('db down'));
    await expect(t.press(CB.pickResults({ region: 'anapa', rooms: '1', budget: 'a', handover: 'a' }))).resolves.toBe(true);
    expect(t.texts()).toContain('Что-то пошло не так');
  });

  it('ограничение частоты на чат', async () => {
    const t = setup();
    for (let i = 0; i < 35; i++) await t.press(CB.noop);
    const answers = t.calls.filter((c) => c.method === 'answerCallbackQuery');
    expect(answers.filter((a) => String(a.body.text ?? '').includes('Слишком часто'))).toHaveLength(5);
  });
});

describe('клиентский бот: подбор', () => {
  it('город → комнаты → бюджет → срок → карточки из каталога', async () => {
    const t = setup();
    await t.press(CB.pickStart);
    const regionsScreen = t.calls.find((c) => c.method === 'editMessageText')!;
    expect(String(regionsScreen.body.text)).toContain('Шаг 1 из 4');
    expect(buttons(regionsScreen.body).map((b) => b.callback_data)).toContain('pr:anapa');

    t.reset();
    await t.press('pr:anapa');
    const rooms = buttons(t.calls.find((c) => c.method === 'editMessageText')!.body);
    expect(rooms.map((b) => b.callback_data)).toContain('pb:anapa.2.a.a');

    t.reset();
    await t.press('pb:anapa.2.a.a');
    const budget = buttons(t.calls.find((c) => c.method === 'editMessageText')!.body);
    expect(budget.map((b) => b.callback_data)).toContain('ph:anapa.2.2.a');

    t.reset();
    await t.press('ph:anapa.2.2.a');
    const handover = buttons(t.calls.find((c) => c.method === 'editMessageText')!.body);
    expect(handover.map((b) => b.callback_data)).toContain('ps:anapa.2.2.2027:1');

    t.reset();
    await t.press('ps:anapa.2.2.2027:1');
    expect(t.catalog.listings).toHaveBeenCalledWith({
      region_id: 1,
      kind: 'APARTMENT',
      sort: 'price_asc',
      page: 1,
      per_page: 4,
      rooms: '2',
      price_min: 5_000_000,
      price_max: 8_000_000,
      handover: '2027',
    });
    const header = t.calls.find((c) => c.method === 'editMessageText')!;
    expect(String(header.body.text)).toContain('Нашлось 6 квартир');
    const cards = t.calls.filter((c) => c.method === 'sendPhoto');
    expect(cards).toHaveLength(4);
    expect(cards[0].body.photo).toBe(`${SITE}/uploads/plan-1.jpg`);
    const cardButtons = buttons(cards[0].body);
    expect(cardButtons[0]).toEqual({
      text: '🔗 Подробнее на сайте',
      url: `${SITE}/apartment/1?utm_source=telegram_bot&utm_medium=messenger&utm_campaign=bot_pick`,
    });
    expect(cardButtons[1]).toEqual({ text: '💬 Хочу консультацию', callback_data: 'll:1' });
    const footer = t.calls[t.calls.length - 1];
    expect(footer.body.text).toBe('Показано 4 из 6');
    expect(buttons(footer.body)[0]).toEqual({ text: 'Ещё 2 ▶', callback_data: 'ps:anapa.2.2.2027:2' });
  });

  it('«Ещё» — следующая страница без повторного заголовка', async () => {
    const t = setup({ listings: { data: [flat(5), flat(6)], meta: { page: 2, total: 6, total_pages: 2 } } });
    await t.press('ps:anapa.2.2.2027:2');
    expect(t.calls.some((c) => c.method === 'editMessageText')).toBe(false);
    const footer = t.calls[t.calls.length - 1];
    expect(footer.body.text).toBe('Показано 6 из 6');
    expect(buttons(footer.body).some((b) => b.text.startsWith('Ещё'))).toBe(false);
  });

  it('пусто — предлагает другой бюджет, срок и подбор менеджером', async () => {
    const t = setup({ listings: { data: [], meta: { page: 1, total: 0, total_pages: 0 } } });
    await t.press('ps:anapa.0.1.r:1');
    const screen = t.calls.find((c) => c.method === 'editMessageText')!;
    expect(String(screen.body.text)).toContain('нет квартир с такими параметрами');
    expect(buttons(screen.body).map((b) => b.callback_data)).toContain(`lp:${encodeFilter({ region: 'anapa', rooms: '0', budget: '1', handover: 'r' })}`);
  });

  it('неизвестный город — снова выбор города', async () => {
    const t = setup();
    await t.press('pr:moscow');
    expect(String(t.calls.find((c) => c.method === 'editMessageText')!.body.text)).toContain('Шаг 1 из 4');
  });
});

describe('клиентский бот: новостройки и ипотека', () => {
  it('список ЖК по городу и переход к квартирам ЖК', async () => {
    const t = setup();
    await t.press('bl:anapa:1');
    expect(t.catalog.blocks).toHaveBeenCalledWith({ region_id: 1, page: 1, per_page: 5 });
    const card = t.calls.find((c) => c.method === 'sendPhoto')!;
    expect(String(card.body.caption)).toContain('ЖК «Море»');
    expect(String(card.body.caption)).toContain('от <b>4,9 млн ₽</b>');
    expect(buttons(card.body).map((b) => b.callback_data ?? b.url)).toEqual([
      'bf:7:1',
      `${SITE}/complex/more?utm_source=telegram_bot&utm_medium=messenger&utm_campaign=bot_blocks`,
      'lb:7',
    ]);

    t.reset();
    await t.press('bf:7:1');
    expect(t.catalog.listings).toHaveBeenCalledWith({ block_id: 7, kind: 'APARTMENT', sort: 'price_asc', page: 1, per_page: 4 });
    expect(t.texts()).toContain('ЖК «Море»</b>\nВ продаже 6 квартир');
  });

  it('ипотека: сумма → взнос → срок → платёж по программам из настроек', async () => {
    const t = setup();
    (t.settings.get as ReturnType<typeof vi.fn>).mockResolvedValue({
      mortgage_programs_json: '[{"name":"Семейная","rate":6},{"name":"Базовая","rate":20}]',
    });
    await t.press(CB.mortgageStart);
    // сумма текстом
    t.reset();
    await t.msg('6,5 млн');
    expect(buttons(t.calls[0].body).map((b) => b.callback_data)).toContain('md:6500000:20');
    t.reset();
    await t.press('md:6500000:20');
    expect(buttons(t.calls.find((c) => c.method === 'editMessageText')!.body).map((b) => b.callback_data)).toContain('mr:6500000:20:20');
    t.reset();
    await t.press('mr:6500000:20:20');
    const res = String(t.calls.find((c) => c.method === 'editMessageText')!.body.text);
    expect(res).toContain('Семейная — 6 %: <b>37 254 ₽</b>/мес');
    expect(res).toContain('Базовая — 20 %');
    expect(buttons(t.calls.find((c) => c.method === 'editMessageText')!.body)[0]).toEqual({
      text: '📝 Заявка на ипотеку',
      callback_data: 'lm',
    });
  });

  it('контакты из настроек сайта: только https-ссылки', async () => {
    const t = setup();
    await t.press(CB.contacts);
    const screen = t.calls.find((c) => c.method === 'editMessageText')!;
    expect(String(screen.body.text)).toContain('+7 (904) 539-34-34');
    expect(String(screen.body.text)).toContain('Анапа, ул. Крымская, 1');
    const urls = buttons(screen.body).map((b) => b.url).filter(Boolean);
    expect(urls).toContain('https://yandex.ru/maps/?pt=37.3163,44.8956&z=16&l=map');
    expect(urls).toContain('https://t.me/ug_akcent');
    expect(urls.some((u) => String(u).startsWith('javascript'))).toBe(false);
  });
});

describe('клиентский бот: заявка', () => {
  it('из карточки квартиры: имя → «Поделиться номером» → комментарий → согласие → заявка в CRM', async () => {
    const t = setup();
    await t.press('ll:42');
    expect(t.texts()).toContain('По объекту: Квартира: 1-комн. квартира, 40 м², ЖК «Море» (№42)');
    // кнопка с именем из профиля Telegram
    const nameKb = t.calls[t.calls.length - 1].body.reply_markup as { keyboard: Array<Array<{ text: string }>> };
    expect(nameKb.keyboard[0][0].text).toBe('Анна');

    await t.msg('Анна');
    const phoneKb = t.calls[t.calls.length - 1].body.reply_markup as {
      keyboard: Array<Array<{ text: string; request_contact?: boolean }>>;
    };
    expect(phoneKb.keyboard[0][0]).toEqual({ text: '📱 Поделиться номером', request_contact: true });

    await t.contact('79181234567');
    expect(t.texts()).toContain('Номер +79181234567 записал');

    await t.msg('Звонить после 18');
    const consent = t.calls[t.calls.length - 1];
    expect(String(consent.body.text)).toContain('/personal-data-consent');
    expect(buttons(consent.body)[0]).toEqual({ text: '✅ Согласен, отправить', callback_data: 'ly' });
    expect(t.leads.create).not.toHaveBeenCalled();

    await t.press('ly');
    expect(t.leads.create).toHaveBeenCalledOnce();
    expect(t.created[0]).toMatchObject({
      name: 'Анна',
      phone: '+79181234567',
      type: 'CONSULTATION',
      listingId: 42,
      consent: true,
      consentVersion: PD_CONSENT_VERSION,
      utmSource: 'telegram_bot',
    });
    expect(t.created[0].comment).toContain('Звонить после 18');
    expect(t.created[0].comment).toContain('ЖК «Море»');
    expect(t.created[0].comment).toContain('@anna_tg');
    expect(t.texts()).toContain('Заявка №501 принята');
    expect(t.texts()).toContain('пн–пт 9:00–18:00');

    // повторное нажатие «Согласен» вторую заявку не создаёт
    await t.press('ly');
    expect(t.leads.create).toHaveBeenCalledOnce();
    expect(t.texts()).toContain('Эта заявка устарела');
  });

  it('общая заявка: телефон текстом, пропуск комментария, неверный ввод переспрашивается', async () => {
    const t = setup();
    await t.msg('📝 Оставить заявку');
    await t.msg('1');
    expect(t.texts()).toContain('имя буквами');
    await t.msg('Иван Петров');
    await t.msg('12345');
    expect(t.texts()).toContain('Нужен российский номер');
    await t.msg('8 (918) 765-43-21');
    await t.press('ls');
    await t.msg('ещё текст до согласия');
    expect(t.texts()).toContain('нажмите «✅ Согласен, отправить»');
    await t.press('ly');
    expect(t.created[0]).toMatchObject({ name: 'Иван Петров', phone: '+79187654321', type: 'CONSULTATION' });
    expect(t.created[0]).not.toHaveProperty('listingId');
  });

  it('подбор менеджером переносит фильтр в комментарий', async () => {
    const t = setup();
    await t.press('lp:anapa.2.2.2027');
    await t.msg('Анна');
    await t.msg('+7 918 000 00 00');
    await t.press('ls');
    await t.press('ly');
    expect(t.created[0].type).toBe('SELECTION');
    expect(t.created[0].comment).toContain('Подбор: Анапа · 2-комнатная · 5–8 млн ₽ · сдача в 2027 году');
  });

  it('отмена на любом шаге', async () => {
    const t = setup();
    await t.press(CB.leadGeneral);
    await t.msg('Анна');
    await t.msg('Отмена');
    await t.msg('+79181234567');
    expect(t.leads.create).not.toHaveBeenCalled();
    expect(t.texts()).toContain('Хорошо, отменил');
  });

  it('согласие без начатой заявки не создаёт заявку', async () => {
    const t = setup();
    await t.press('ly');
    expect(t.leads.create).not.toHaveBeenCalled();
    expect(t.texts()).toContain('Эта заявка устарела');
  });

  it('сбой сохранения — предлагает отправить ещё раз, данные не теряются', async () => {
    const t = setup({ leadFails: true });
    await t.press(CB.leadGeneral);
    await t.msg('Анна');
    await t.msg('+79181234567');
    await t.press('ls');
    await t.press('ly');
    expect(t.texts()).toContain('Не получилось отправить заявку');
    const retry = buttons(t.calls[t.calls.length - 1].body)[0];
    expect(retry.callback_data).toBe('ly');
  });

  it('не больше 3 заявок в час с одного чата', async () => {
    const t = setup();
    for (let i = 0; i < 4; i++) {
      await t.press(CB.leadGeneral);
      await t.msg('Анна');
      await t.msg('+79181234567');
      await t.press('ls');
      await t.press('ly');
    }
    expect(t.leads.create).toHaveBeenCalledTimes(3);
    expect(t.texts()).toContain('Заявка уже у нас');
  });
});
