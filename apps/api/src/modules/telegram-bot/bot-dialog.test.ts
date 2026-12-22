import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateRequestDto } from '../requests/dto/create-request.dto';
import {
  CB,
  PD_CONSENT_VERSION,
  RateLimiter,
  buildLeadPayload,
  consentHtml,
  decodeFilter,
  encodeFilter,
  filterSummary,
  filterToListingsQuery,
  handoverOptions,
  listingCardHtml,
  monthlyPayment,
  mortgageResultHtml,
  normalizeName,
  normalizeRuPhone,
  parseAmount,
  parseCallback,
  parseMortgagePrograms,
  textIntent,
  withUtm,
  type PickFilter,
} from './bot-dialog';

const f: PickFilter = { region: 'novorossiysk', rooms: '2', budget: '3', handover: 'g2029' };

describe('фильтр подбора', () => {
  it('кодируется в callback_data и обратно', () => {
    expect(encodeFilter(f)).toBe('novorossiysk.2.3.g2029');
    expect(decodeFilter('novorossiysk.2.3.g2029')).toEqual(f);
    expect(decodeFilter('anapa')).toEqual({ region: 'anapa', rooms: 'a', budget: 'a', handover: 'a' });
  });

  it('мусор и подделки не проходят', () => {
    expect(decodeFilter('')).toBeNull();
    expect(decodeFilter('Anapa.1.1.a')).toBeNull();
    expect(decodeFilter('anapa.9.1.a')).toBeNull();
    expect(decodeFilter('anapa.1.99.a')).toBeNull();
    expect(decodeFilter('anapa.1.1.2027;drop')).toBeNull();
    expect(decodeFilter("x'or'1.1.1.a")).toBeNull();
  });

  it('все кнопки укладываются в лимит Telegram 64 байта', () => {
    const longest: PickFilter = { region: 'a'.repeat(20), rooms: '3', budget: '5', handover: 'g2099' };
    const all = [
      CB.pickRooms(longest.region),
      CB.pickBudget(longest),
      CB.pickHandover(longest),
      CB.pickResults(longest, 9999),
      CB.leadPick(longest),
      CB.blocksList(longest.region, 9999),
      CB.blockFlats(2_000_000_000, 9999),
      CB.mortgageResult(500_000_000, 90, 30),
      CB.leadListing(2_000_000_000),
    ];
    for (const d of all) expect(Buffer.byteLength(d, 'utf8')).toBeLessThanOrEqual(64);
  });

  it('переводится в запрос публичного каталога квартир', () => {
    expect(filterToListingsQuery(f, 4, 2, 4)).toEqual({
      region_id: 4,
      kind: 'APARTMENT',
      sort: 'price_asc',
      page: 2,
      per_page: 4,
      rooms: '2',
      price_min: 8_000_000,
      price_max: 12_000_000,
      handover: 'g2029',
    });
    const any = filterToListingsQuery({ region: 'anapa', rooms: '3', budget: '1', handover: 'a' }, 1, 1, 4);
    expect(any).toMatchObject({ rooms: '3,4', price_max: 5_000_000 });
    expect(any).not.toHaveProperty('price_min');
    expect(any).not.toHaveProperty('handover');
  });

  it('варианты срока сдачи считаются от текущей даты', () => {
    const dec = handoverOptions(new Date('2026-12-18T12:00:00Z')).map((o) => o.code);
    expect(dec).toEqual(['r', '2027', '2028', 'g2029', 'a']);
    const may = handoverOptions(new Date('2027-05-01T12:00:00Z')).map((o) => o.code);
    expect(may).toEqual(['r', '2027', '2028', '2029', 'g2030', 'a']);
  });

  it('понятная подпись фильтра', () => {
    expect(filterSummary(f, 'Новороссийск')).toBe('Новороссийск · 2-комнатная · 8–12 млн ₽ · сдача с 2029 года');
    expect(filterSummary({ region: 'anapa', rooms: 'a', budget: 'a', handover: 'r' }, 'Анапа')).toBe('Анапа · дом сдан');
  });
});

describe('разбор кнопок', () => {
  it('шаги подбора', () => {
    expect(parseCallback('pk')).toEqual({ kind: 'pick_start' });
    expect(parseCallback('pr:anapa')).toEqual({ kind: 'pick_rooms', region: 'anapa' });
    expect(parseCallback(`ps:${encodeFilter(f)}:3`)).toEqual({ kind: 'pick_results', filter: f, page: 3 });
    expect(parseCallback(`ps:${encodeFilter(f)}:0`)).toMatchObject({ page: 1 });
    expect(parseCallback('ps:bad..filter:1')).toEqual({ kind: 'menu' });
  });

  it('заявки, ипотека, новостройки', () => {
    expect(parseCallback('ll:123')).toEqual({ kind: 'lead_start', type: 'CONSULTATION', listingId: 123 });
    expect(parseCallback('lb:9')).toEqual({ kind: 'lead_start', type: 'CONSULTATION', blockId: 9 });
    expect(parseCallback(`lp:${encodeFilter(f)}`)).toEqual({ kind: 'lead_start', type: 'SELECTION', filter: f });
    expect(parseCallback('lm')).toMatchObject({ kind: 'lead_start', type: 'MORTGAGE' });
    expect(parseCallback('mr:6500000:20:15')).toEqual({ kind: 'mortgage_result', amount: 6_500_000, downPct: 20, years: 15 });
    expect(parseCallback('mr:6500000:95:15')).toEqual({ kind: 'mortgage_start' });
    expect(parseCallback('bf:77:2')).toEqual({ kind: 'block_flats', blockId: 77, page: 2 });
    expect(parseCallback('ll:-5')).toEqual({ kind: 'menu' });
  });

  it('старые кнопки прошлой версии бота и мусор не ломают диалог', () => {
    for (const d of ['cat|p|2', 'sr|1', 'cs|3', 'ss|1|0|A|0|0|2', '', 'zzz', '💥']) {
      expect(parseCallback(d).kind).toBe('legacy');
    }
  });
});

describe('текстовые команды', () => {
  it('команды, кнопки нижнего меню, обращение к боту в группе', () => {
    expect(textIntent('/start')).toBe('start');
    expect(textIntent('/start@Zayavki_ugakcent_bot')).toBe('start');
    expect(textIntent('🔎 Подобрать квартиру')).toBe('pick');
    expect(textIntent('/search')).toBe('pick');
    expect(textIntent('🏙 Новостройки')).toBe('blocks');
    expect(textIntent('💰 Ипотека')).toBe('mortgage');
    expect(textIntent('📝 Оставить заявку')).toBe('lead');
    expect(textIntent('☎️ Консультация')).toBe('lead');
    expect(textIntent('📍 Контакты')).toBe('contacts');
    expect(textIntent('Отмена')).toBe('cancel');
    expect(textIntent('Анна')).toBeNull();
    expect(textIntent('/unknown')).toBeNull();
  });
});

describe('проверка ввода', () => {
  it('имя', () => {
    expect(normalizeName('  Анна   Мария ')).toBe('Анна Мария');
    expect(normalizeName("Д'Артаньян")).toBe("Д'Артаньян");
    expect(normalizeName('А')).toBeNull();
    expect(normalizeName('12345')).toBeNull();
    expect(normalizeName('<b>x</b>')).toBeNull();
    expect(normalizeName('я'.repeat(101))).toBeNull();
  });

  it('российский телефон из текста и из «Поделиться номером»', () => {
    expect(normalizeRuPhone('8 (918) 123-45-67')).toBe('+79181234567');
    expect(normalizeRuPhone('+7 918 123 45 67')).toBe('+79181234567');
    expect(normalizeRuPhone('79181234567')).toBe('+79181234567'); // контакт Telegram без «+»
    expect(normalizeRuPhone('9181234567')).toBe('+79181234567');
    expect(normalizeRuPhone('+375291234567')).toBeNull();
    expect(normalizeRuPhone('12345')).toBeNull();
    expect(normalizeRuPhone('')).toBeNull();
  });
});

describe('заявка из бота', () => {
  const draft = {
    type: 'CONSULTATION' as const,
    listingId: 55,
    context: 'Квартира: 2-комн. квартира, 54 м², ЖК «Море» (№55)',
    name: 'Анна',
    phone: '+79181234567',
    comment: 'Звонить после 18:00',
  };

  it('согласие на ПД той же редакции, что на сайте', () => {
    const web = readFileSync(
      join(__dirname, '../../../../web/src/shared/lib/privacy-consent.ts'),
      'utf8',
    );
    const m = web.match(/PD_CONSENT_VERSION\s*=\s*'([^']+)'/);
    expect(m?.[1]).toBe(PD_CONSENT_VERSION);
  });

  it('тело заявки проходит ту же проверку, что форма на сайте', () => {
    const p = buildLeadPayload(draft, { siteUrl: 'https://www.ugakcent.ru', telegramUsername: 'anna_tg' })!;
    expect(p).toMatchObject({
      name: 'Анна',
      phone: '+79181234567',
      type: 'CONSULTATION',
      listingId: 55,
      consent: true,
      consentVersion: PD_CONSENT_VERSION,
      utmSource: 'telegram_bot',
    });
    expect(p.comment).toContain('Заявка из Telegram-бота.');
    expect(p.comment).toContain('ЖК «Море»');
    expect(p.comment).toContain('Звонить после 18:00');
    expect(p.comment).toContain('@anna_tg');
    expect(p.sourceUrl).toBe(
      'https://www.ugakcent.ru/apartment/55?utm_source=telegram_bot&utm_medium=messenger&utm_campaign=bot_lead',
    );
    const dto = plainToInstance(CreateRequestDto, p);
    expect(validateSync(dto)).toEqual([]);
  });

  it('без имени или телефона заявка не собирается', () => {
    expect(buildLeadPayload({ ...draft, phone: '123' }, { siteUrl: 'https://x.ru' })).toBeNull();
    expect(buildLeadPayload({ ...draft, name: '' }, { siteUrl: 'https://x.ru' })).toBeNull();
  });

  it('экран согласия: ссылки на текст согласия и политику, данные экранированы', () => {
    const html = consentHtml('https://www.ugakcent.ru', { ...draft, comment: '<script>' });
    expect(html).toContain('https://www.ugakcent.ru/personal-data-consent');
    expect(html).toContain('https://www.ugakcent.ru/privacy');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });
});

describe('карточка квартиры', () => {
  it('цена, площадь, этаж, ЖК, срок; HTML экранирован', () => {
    const html = listingCardHtml(
      {
        id: 1,
        price: '6500000.00',
        block: { name: 'Море & Солнце', slug: 'more' },
        apartment: {
          areaTotal: '54.3',
          floor: 7,
          floorsTotal: 16,
          roomType: { name: '2-комнатная', nameOne: '2' },
          buildingDeadline: '2027-11-30T00:00:00Z',
          blockAddress: 'Анапа, ул. <Морская>',
        },
      },
      new Date('2026-12-18'),
    );
    expect(html).toContain('<b>2-комн. квартира, 54,3 м²</b> · 7/16 этаж');
    expect(html).toContain('ЖК «Море &amp; Солнце»');
    expect(html).toContain('6 500 000 ₽');
    expect(html).toContain('119 705 ₽/м²');
    expect(html).toContain('IV кв. 2027');
    expect(html).toContain('ул. &lt;Морская&gt;');
  });

  it('без цены — «по запросу», сданный дом', () => {
    const html = listingCardHtml(
      { id: 2, price: null, apartment: { roomType: { name: 'Студия' }, buildingDeadline: '2020-01-01' } },
      new Date('2026-12-18'),
    );
    expect(html).toContain('Студия');
    expect(html).toContain('Цена по запросу');
    expect(html).toContain('дом сдан');
  });

  it('UTM для ссылок на сайт', () => {
    expect(withUtm('https://www.ugakcent.ru/apartment/1', 'bot_pick')).toBe(
      'https://www.ugakcent.ru/apartment/1?utm_source=telegram_bot&utm_medium=messenger&utm_campaign=bot_pick',
    );
  });
});

describe('ипотека', () => {
  it('аннуитетный платёж', () => {
    // 5 200 000 ₽ на 20 лет под 10 % — около 50 181 ₽/мес
    expect(Math.round(monthlyPayment(5_200_000, 10, 20))).toBe(50_181);
    expect(monthlyPayment(1_200_000, 0, 10)).toBe(10_000);
    expect(monthlyPayment(0, 10, 10)).toBe(0);
  });

  it('программы из настроек сайта, пусто или битый JSON — по умолчанию', () => {
    expect(parseMortgagePrograms('')[0].name).toBe('Базовая');
    expect(parseMortgagePrograms('{oops')[0].rate).toBe(20);
    expect(parseMortgagePrograms('[{"name":"Семейная","rate":6},{"name":"Стандартная","rate":"18,5"},{"name":"","rate":3},{"name":"X","rate":200}]')).toEqual([
      { name: 'Стандартная', rate: 18.5 },
    ]);
  });

  it('сумма из текста', () => {
    expect(parseAmount('6,5 млн')).toBe(6_500_000);
    expect(parseAmount('6500000')).toBe(6_500_000);
    expect(parseAmount('6 500 000 ₽')).toBe(6_500_000);
    expect(parseAmount('7.2')).toBe(7_200_000);
    expect(parseAmount('850 тыс')).toBe(850_000);
    expect(parseAmount('много')).toBeNull();
    expect(parseAmount('5')).toBe(5_000_000);
    expect(parseAmount('100')).toBe(100_000_000);
    expect(parseAmount('100000000000')).toBeNull();
  });

  it('расчёт по всем программам', () => {
    const html = mortgageResultHtml(6_500_000, 20, 20, [{ name: 'Семейная', rate: 6 }]);
    expect(html).toContain('Первый взнос 20 %: 1 300 000 ₽');
    expect(html).toContain('Кредит: 5 200 000 ₽ на 20 лет');
    expect(html).toContain('Семейная — 6 %: <b>37 254 ₽</b>/мес');
  });
});

describe('ограничение частоты', () => {
  it('не больше N событий за окно на чат', () => {
    const rl = new RateLimiter(3, 1000);
    expect([rl.allow('a', 0), rl.allow('a', 1), rl.allow('a', 2), rl.allow('a', 3)]).toEqual([true, true, true, false]);
    expect(rl.allow('b', 3)).toBe(true);
    expect(rl.allow('a', 1001)).toBe(true);
  });
});
