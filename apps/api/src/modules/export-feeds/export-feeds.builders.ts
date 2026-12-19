/**
 * Выгрузка объектов на площадки: Яндекс Недвижимость (realty-feed), Авито (Autoload, formatVersion 3),
 * ЦИАН (feed_version 2). Чистые функции: на вход — нормализованные объекты, на выход — XML.
 *
 * Объект, который площадка гарантированно отклонит (нет обязательного поля), в XML не попадает —
 * вместо этого возвращается причина, чтобы показать её в админке человеческим языком.
 */

export type ExportKind = 'flat' | 'room' | 'house' | 'land' | 'commercial' | 'garage';

export type ExportOffer = {
  id: number;
  kind: ExportKind;
  /** Новостройка (квартира в ЖК от застройщика). */
  isNewBuilding: boolean;
  url: string;
  price: number;
  title: string;
  description: string;
  address: string;
  locality: string;
  lat: number | null;
  lng: number | null;
  images: string[];
  createdAt: Date;
  updatedAt: Date;
  /** Квартира / комната */
  rooms?: number | null;
  studio?: boolean;
  area?: number | null;
  kitchenArea?: number | null;
  livingArea?: number | null;
  floor?: number | null;
  floorsTotal?: number | null;
  /** ЖК */
  complexName?: string | null;
  buildYear?: number | null;
  buildQuarter?: number | null;
  isBuilt?: boolean | null;
  avitoDevelopmentId?: string | null;
  cianJkId?: string | null;
  yandexBuildingId?: string | null;
  /** Дом / участок, сотки */
  lotAreaSotki?: number | null;
  wallMaterial?: string | null;
  landCategory?: string | null;
  permittedUse?: string | null;
  communications?: string[];
  /** Коммерция: OFFICE | RETAIL | WAREHOUSE | RESTAURANT | OTHER */
  commercialType?: string | null;
};

export type ExportAgent = {
  organization: string;
  phone: string;
  email?: string | null;
  siteUrl: string;
};

export type FeedBuildResult = { xml: string; included: number; skipped: Array<{ id: number; reason: string }> };

export const REGION_NAME = 'Краснодарский край';

/* ─────────────── XML-утилиты ─────────────── */

/** Экранирование текста и атрибутов XML + удаление управляющих символов, недопустимых в XML 1.0. */
export function xmlEscape(v: unknown): string {
  return String(v ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function tag(name: string, value: unknown, indent = '    '): string {
  if (value === null || value === undefined || value === '') return '';
  return `${indent}<${name}>${xmlEscape(value)}</${name}>\n`;
}

/** CDATA для описаний: «]]>» внутри текста разбиваем, чтобы не закрыть блок раньше времени. */
function cdata(name: string, value: string, indent = '    '): string {
  if (!value) return '';
  const safe = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/]]>/g, ']]]]><![CDATA[>');
  return `${indent}<${name}><![CDATA[${safe}]]></${name}>\n`;
}

const fmt = (n: number | null | undefined, digits = 2) =>
  n == null || !Number.isFinite(n) ? '' : String(Number(n.toFixed(digits)));

/** ISO-дата с московским смещением (+03:00) — так её ждут Яндекс и ЦИАН. */
export function moscowIso(d: Date): string {
  const t = new Date(d.getTime() + 3 * 3600 * 1000);
  return `${t.toISOString().slice(0, 19)}+03:00`;
}

/** Телефон в виде 79991234567 (без «+»), иначе пустая строка. */
export function phoneDigits(raw: string): string {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 11 && (d.startsWith('7') || d.startsWith('8'))) return `7${d.slice(1)}`;
  if (d.length === 10) return `7${d}`;
  return '';
}

function baseCheck(o: ExportOffer): string | null {
  if (!(o.price > 0)) return 'нет цены';
  if (!o.address.trim()) return 'нет адреса';
  if (!o.images.length) return 'нет фото';
  return null;
}

/** «ИЖС», «ЛПХ», «СНТ»… → группы, которые понимают площадки. */
export function landUseGroup(o: Pick<ExportOffer, 'permittedUse' | 'landCategory'>): 'izhs' | 'lph' | 'garden' | 'dnp' | 'agro' | 'industrial' | 'commercial' | 'settlement' {
  const s = `${o.permittedUse ?? ''} ${o.landCategory ?? ''}`.toLowerCase();
  if (/ижс|индивидуальн|малоэтажн|многоэтажн/.test(s)) return 'izhs';
  if (/лпх|подсобн/.test(s)) return 'lph';
  if (/снт|садов/.test(s)) return 'garden';
  if (/днп|дач/.test(s)) return 'dnp';
  if (/сельхоз|сельскохоз/.test(s)) return 'agro';
  if (/пром/.test(s)) return 'industrial';
  if (/коммер/.test(s)) return 'commercial';
  return 'settlement';
}

/* ─────────────── Яндекс Недвижимость ─────────────── */

const YANDEX_CATEGORY: Record<ExportKind, string> = {
  flat: 'квартира',
  room: 'комната',
  house: 'дом',
  land: 'участок',
  commercial: 'коммерческая',
  garage: 'гараж',
};

const YANDEX_COMMERCIAL: Record<string, string> = {
  OFFICE: 'office',
  RETAIL: 'retail',
  WAREHOUSE: 'warehouse',
  RESTAURANT: 'public catering',
  OTHER: 'free purpose',
};

const YANDEX_LOT_TYPE: Record<ReturnType<typeof landUseGroup>, string> = {
  izhs: 'ИЖС',
  lph: 'ЛПХ',
  garden: 'садоводство',
  dnp: 'ДНП',
  agro: 'сельхозназначения',
  industrial: 'промназначения',
  commercial: 'коммерческого назначения',
  settlement: 'ИЖС',
};

export function buildYandexRealtyFeed(offers: ExportOffer[], agent: ExportAgent, now = new Date()): FeedBuildResult {
  const skipped: FeedBuildResult['skipped'] = [];
  let body = '';
  let included = 0;
  for (const o of offers) {
    const bad = baseCheck(o) ?? (o.kind !== 'land' && o.kind !== 'garage' && !(o.area && o.area > 0) ? 'нет площади' : null);
    if (bad) {
      skipped.push({ id: o.id, reason: bad });
      continue;
    }
    included += 1;
    let x = `  <offer internal-id="${o.id}">\n`;
    x += tag('type', 'продажа');
    if (o.kind !== 'commercial') x += tag('property-type', 'жилая');
    x += tag('category', YANDEX_CATEGORY[o.kind]);
    if (o.kind === 'commercial') x += tag('commercial-type', YANDEX_COMMERCIAL[o.commercialType ?? 'OTHER'] ?? 'free purpose');
    if (o.kind === 'garage') x += tag('garage-type', 'машиноместо');
    x += tag('url', o.url);
    x += tag('creation-date', moscowIso(o.createdAt));
    x += tag('last-update-date', moscowIso(o.updatedAt));
    x += '    <location>\n';
    x += tag('country', 'Россия', '      ');
    x += tag('region', REGION_NAME, '      ');
    x += tag('locality-name', o.locality, '      ');
    x += tag('address', o.address, '      ');
    if (o.lat != null && o.lng != null) {
      x += tag('latitude', fmt(o.lat, 6), '      ');
      x += tag('longitude', fmt(o.lng, 6), '      ');
    }
    x += '    </location>\n';
    x += '    <sales-agent>\n';
    x += tag('phone', agent.phone, '      ');
    x += tag('category', 'агентство', '      ');
    x += tag('organization', agent.organization, '      ');
    x += tag('url', agent.siteUrl, '      ');
    x += tag('email', agent.email, '      ');
    x += '    </sales-agent>\n';
    x += `    <price>\n${tag('value', Math.round(o.price), '      ')}${tag('currency', 'RUR', '      ')}    </price>\n`;
    if (o.kind === 'flat' || o.kind === 'room') x += tag('deal-status', o.isNewBuilding ? 'первичная продажа' : 'прямая продажа');
    for (const img of o.images.slice(0, 40)) x += tag('image', img);
    x += cdata('description', o.description);
    if (o.area) x += `    <area>\n${tag('value', fmt(o.area), '      ')}${tag('unit', 'кв. м', '      ')}    </area>\n`;
    if (o.livingArea) x += `    <living-space>\n${tag('value', fmt(o.livingArea), '      ')}${tag('unit', 'кв. м', '      ')}    </living-space>\n`;
    if (o.kitchenArea) x += `    <kitchen-space>\n${tag('value', fmt(o.kitchenArea), '      ')}${tag('unit', 'кв. м', '      ')}    </kitchen-space>\n`;
    if (o.lotAreaSotki) {
      x += `    <lot-area>\n${tag('value', fmt(o.lotAreaSotki), '      ')}${tag('unit', 'сотка', '      ')}    </lot-area>\n`;
      if (o.kind === 'land') x += tag('lot-type', YANDEX_LOT_TYPE[landUseGroup(o)]);
    }
    if (o.kind === 'flat' || o.kind === 'room') {
      if (o.studio) x += tag('studio', '1');
      else if (o.rooms) x += tag('rooms', o.rooms);
      if (o.isNewBuilding) {
        x += tag('new-flat', '1');
        x += tag('building-name', o.complexName);
        x += tag('yandex-building-id', o.yandexBuildingId);
        if (o.isBuilt != null) x += tag('building-state', o.isBuilt ? 'hand-over' : 'unfinished');
        if (!o.isBuilt) {
          x += tag('built-year', o.buildYear);
          x += tag('ready-quarter', o.buildQuarter);
        }
      }
    }
    x += tag('floor', o.floor);
    x += tag('floors-total', o.floorsTotal);
    x += '  </offer>\n';
    body += x;
  }
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<realty-feed xmlns="http://webmaster.yandex.ru/schemas/feed/realty/2010-06">\n' +
    `  <generation-date>${moscowIso(now)}</generation-date>\n` +
    body +
    '</realty-feed>\n';
  return { xml, included, skipped };
}

/* ─────────────── Авито Autoload ─────────────── */

const AVITO_CATEGORY: Record<ExportKind, string> = {
  flat: 'Квартиры',
  room: 'Комнаты',
  house: 'Дома, дачи, коттеджи',
  land: 'Земельные участки',
  commercial: 'Коммерческая недвижимость',
  garage: 'Гаражи и машиноместа',
};

const AVITO_COMMERCIAL: Record<string, string> = {
  OFFICE: 'Офисное помещение',
  RETAIL: 'Торговое помещение',
  WAREHOUSE: 'Складское помещение',
  RESTAURANT: 'Помещение общественного питания',
  OTHER: 'Помещение свободного назначения',
};

const AVITO_LAND: Record<ReturnType<typeof landUseGroup>, string> = {
  izhs: 'Поселений (ИЖС)',
  lph: 'Поселений (ИЖС)',
  settlement: 'Поселений (ИЖС)',
  garden: 'Сельхозназначения (СНТ, ДНП)',
  dnp: 'Сельхозназначения (СНТ, ДНП)',
  agro: 'Сельхозназначения (СНТ, ДНП)',
  industrial: 'Промназначения',
  commercial: 'Промназначения',
};

/** Материал стен дома → справочник Авито. */
function avitoWalls(m?: string | null): string | null {
  const s = (m ?? '').toLowerCase();
  if (!s) return null;
  if (s.includes('кирпич')) return 'Кирпич';
  if (s.includes('брус')) return 'Брус';
  if (s.includes('бревн') || s.includes('дерев')) return 'Бревно';
  if (s.includes('газо') || s.includes('блок')) return 'Газоблоки';
  if (s.includes('пено')) return 'Пеноблоки';
  if (s.includes('металл')) return 'Металл';
  if (s.includes('панел') || s.includes('бетон') || s.includes('монолит')) return 'Ж/б панели';
  return null;
}

export function buildAvitoFeed(offers: ExportOffer[], agent: ExportAgent): FeedBuildResult {
  const skipped: FeedBuildResult['skipped'] = [];
  let body = '';
  let included = 0;
  for (const o of offers) {
    let bad = baseCheck(o);
    if (!bad && (o.kind === 'flat' || o.kind === 'room') && !(o.area && o.area > 0)) bad = 'нет площади';
    if (!bad && o.kind === 'flat' && !o.studio && !o.rooms) bad = 'не указана комнатность';
    if (!bad && o.kind === 'flat' && o.floor == null) bad = 'не указан этаж';
    if (!bad && o.kind === 'flat' && o.isNewBuilding && !o.avitoDevelopmentId) bad = 'новостройка без ID ЖК Авито (заполните в карточке ЖК)';
    if (!bad && o.kind === 'land' && !o.lotAreaSotki) bad = 'нет площади участка';
    if (bad) {
      skipped.push({ id: o.id, reason: bad });
      continue;
    }
    included += 1;
    let x = '  <Ad>\n';
    x += tag('Id', o.id);
    x += tag('DateBegin', o.createdAt.toISOString().slice(0, 10));
    x += tag('ContactPhone', agent.phone);
    x += tag('Address', `${REGION_NAME}, ${o.address}`);
    if (o.lat != null && o.lng != null) {
      x += tag('Latitude', fmt(o.lat, 6));
      x += tag('Longitude', fmt(o.lng, 6));
    }
    x += tag('Category', AVITO_CATEGORY[o.kind]);
    x += tag('OperationType', 'Продам');
    x += tag('Price', Math.round(o.price));
    x += cdata('Description', o.description || o.title);
    x += '    <Images>\n';
    for (const img of o.images.slice(0, 40)) x += `      <Image url="${xmlEscape(img)}"/>\n`;
    x += '    </Images>\n';
    if (o.kind === 'flat') {
      x += tag('Status', 'Квартира');
      x += tag('PropertyRights', 'Посредник');
      x += tag('Rooms', o.studio ? 'Студия' : o.rooms! >= 10 ? '10 и более' : o.rooms);
      x += tag('Square', fmt(o.area));
      x += tag('KitchenSpace', fmt(o.kitchenArea));
      x += tag('LivingSpace', fmt(o.livingArea));
      x += tag('Floor', o.floor);
      x += tag('Floors', o.floorsTotal);
      x += tag('MarketType', o.isNewBuilding ? 'Новостройка' : 'Вторичка');
      if (o.isNewBuilding) x += tag('NewDevelopmentId', o.avitoDevelopmentId);
    } else if (o.kind === 'room') {
      x += tag('Square', fmt(o.area));
      x += tag('Floor', o.floor);
      x += tag('Floors', o.floorsTotal);
      x += tag('PropertyRights', 'Посредник');
    } else if (o.kind === 'house') {
      x += tag('ObjectType', 'Дом');
      x += tag('Square', fmt(o.area));
      x += tag('LandArea', fmt(o.lotAreaSotki));
      x += tag('Floors', o.floorsTotal);
      x += tag('WallsType', avitoWalls(o.wallMaterial));
      x += tag('PropertyRights', 'Посредник');
    } else if (o.kind === 'land') {
      x += tag('ObjectType', AVITO_LAND[landUseGroup(o)]);
      x += tag('LandArea', fmt(o.lotAreaSotki));
      x += tag('PropertyRights', 'Посредник');
    } else if (o.kind === 'commercial') {
      x += tag('ObjectType', AVITO_COMMERCIAL[o.commercialType ?? 'OTHER'] ?? AVITO_COMMERCIAL.OTHER);
      x += tag('Square', fmt(o.area));
      x += tag('Floor', o.floor);
      x += tag('PropertyRights', 'Посредник');
    } else if (o.kind === 'garage') {
      x += tag('ObjectType', 'Машиноместо');
      x += tag('Square', fmt(o.area));
    }
    x += '  </Ad>\n';
    body += x;
  }
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<Ads formatVersion="3" target="Avito.ru">\n' + body + '</Ads>\n';
  return { xml, included, skipped };
}

/* ─────────────── ЦИАН, feed_version 2 ─────────────── */

const CIAN_COMMERCIAL: Record<string, string> = {
  OFFICE: 'officeSale',
  RETAIL: 'shoppingAreaSale',
  WAREHOUSE: 'warehouseSale',
  RESTAURANT: 'freeAppointmentObjectSale',
  OTHER: 'freeAppointmentObjectSale',
};

const CIAN_LAND_STATUS: Record<ReturnType<typeof landUseGroup>, string> = {
  izhs: 'individualHousingConstruction',
  settlement: 'individualHousingConstruction',
  lph: 'privateFarm',
  garden: 'gardening',
  dnp: 'suburbanNonProfitPartnership',
  agro: 'forAgriculturalPurposes',
  industrial: 'industrialLand',
  commercial: 'industrialLand',
};

export function cianCategory(o: ExportOffer): string {
  switch (o.kind) {
    case 'flat':
      return o.isNewBuilding ? 'newBuildingFlatSale' : 'flatSale';
    case 'room':
      return 'roomSale';
    case 'house':
      return 'houseSale';
    case 'land':
      return 'landSale';
    case 'garage':
      return 'garageSale';
    case 'commercial':
      return CIAN_COMMERCIAL[o.commercialType ?? 'OTHER'] ?? 'freeAppointmentObjectSale';
  }
}

export function buildCianFeed(offers: ExportOffer[], agent: ExportAgent): FeedBuildResult {
  const skipped: FeedBuildResult['skipped'] = [];
  let body = '';
  let included = 0;
  const phone = phoneDigits(agent.phone);
  for (const o of offers) {
    let bad = baseCheck(o);
    if (!bad && !phone) bad = 'на сайте не указан телефон агентства';
    if (!bad && o.kind !== 'land' && !(o.area && o.area > 0)) bad = 'нет площади';
    if (!bad && o.kind === 'flat' && o.isNewBuilding && !o.cianJkId) bad = 'новостройка без ID ЖК ЦИАН (заполните в карточке ЖК)';
    if (!bad && o.kind === 'land' && !o.lotAreaSotki) bad = 'нет площади участка';
    if (bad) {
      skipped.push({ id: o.id, reason: bad });
      continue;
    }
    included += 1;
    let x = '  <object>\n';
    x += tag('Category', cianCategory(o));
    x += tag('ExternalId', o.id);
    x += cdata('Description', o.description || o.title);
    x += tag('Address', `${REGION_NAME}, ${o.address}`);
    if (o.lat != null && o.lng != null) x += `    <Coordinates>\n${tag('Lat', fmt(o.lat, 6), '      ')}${tag('Lng', fmt(o.lng, 6), '      ')}    </Coordinates>\n`;
    x += `    <Phones>\n      <PhoneSchema>\n${tag('CountryCode', '+7', '        ')}${tag('Number', phone.slice(1), '        ')}      </PhoneSchema>\n    </Phones>\n`;
    x += '    <Photos>\n';
    o.images.slice(0, 40).forEach((img, i) => {
      x += `      <PhotoSchema>\n${tag('FullUrl', img, '        ')}${tag('IsDefault', i === 0 ? 'true' : 'false', '        ')}      </PhotoSchema>\n`;
    });
    x += '    </Photos>\n';
    if (o.kind === 'flat' || o.kind === 'room') {
      x += tag('FlatRoomsCount', o.studio ? 9 : o.rooms);
      x += tag('TotalArea', fmt(o.area));
      x += tag('LivingArea', fmt(o.livingArea));
      x += tag('KitchenArea', fmt(o.kitchenArea));
      x += tag('FloorNumber', o.floor);
      if (o.floorsTotal) x += `    <Building>\n${tag('FloorsCount', o.floorsTotal, '      ')}    </Building>\n`;
      if (o.isNewBuilding && o.cianJkId) x += `    <JKSchema>\n${tag('Id', o.cianJkId, '      ')}${tag('Name', o.complexName, '      ')}    </JKSchema>\n`;
    } else if (o.kind === 'house') {
      x += tag('TotalArea', fmt(o.area));
      if (o.floorsTotal) x += `    <Building>\n${tag('FloorsCount', o.floorsTotal, '      ')}    </Building>\n`;
      if (o.lotAreaSotki) x += `    <Land>\n${tag('Area', fmt(o.lotAreaSotki), '      ')}${tag('AreaUnitType', 'sotka', '      ')}    </Land>\n`;
    } else if (o.kind === 'land') {
      x += `    <Land>\n${tag('Area', fmt(o.lotAreaSotki), '      ')}${tag('AreaUnitType', 'sotka', '      ')}${tag('Status', CIAN_LAND_STATUS[landUseGroup(o)], '      ')}    </Land>\n`;
    } else {
      x += tag('TotalArea', fmt(o.area));
      x += tag('FloorNumber', o.floor);
    }
    x += `    <BargainTerms>\n${tag('Price', Math.round(o.price), '      ')}${tag('Currency', 'rur', '      ')}    </BargainTerms>\n`;
    x += '  </object>\n';
    body += x;
  }
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<feed>\n  <feed_version>2</feed_version>\n' + body + '</feed>\n';
  return { xml, included, skipped };
}
