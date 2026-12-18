import { describe, expect, it } from 'vitest';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  type ExportAgent,
  type ExportOffer,
  buildAvitoFeed,
  buildCianFeed,
  buildYandexRealtyFeed,
  landUseGroup,
  moscowIso,
  phoneDigits,
  xmlEscape,
} from './export-feeds.builders';
import { roomsFromName } from './export-feeds.service';

const agent: ExportAgent = { organization: 'Агентство «Южный акцент»', phone: '+7 (918) 000-11-22', siteUrl: 'https://www.ugakcent.ru' };
const d = new Date('2026-12-01T09:00:00Z');

const base: ExportOffer = {
  id: 1,
  kind: 'flat',
  isNewBuilding: false,
  url: 'https://www.ugakcent.ru/listing/1',
  price: 7_500_000,
  title: '2-к квартира',
  description: 'Светлая квартира <рядом> с парком & школой ]]> конец',
  address: 'Краснодар, ул. Красная, 1',
  locality: 'Краснодар',
  lat: 45.035,
  lng: 38.975,
  images: ['https://www.ugakcent.ru/uploads/a.jpg', 'https://www.ugakcent.ru/uploads/b.jpg'],
  createdAt: d,
  updatedAt: d,
  rooms: 2,
  area: 56.4,
  kitchenArea: 10,
  floor: 5,
  floorsTotal: 9,
};

const land: ExportOffer = {
  ...base,
  id: 2,
  kind: 'land',
  url: 'https://www.ugakcent.ru/listing/2',
  rooms: null,
  area: null,
  floor: null,
  floorsTotal: null,
  lotAreaSotki: 6,
  permittedUse: 'ИЖС',
  landCategory: 'Земли населённых пунктов',
  description: 'Участок',
};

const newFlat: ExportOffer = { ...base, id: 3, isNewBuilding: true, complexName: 'ЖК «Точно»', buildYear: 2027, buildQuarter: 2, isBuilt: false };

const parser = new XMLParser({ ignoreAttributes: false, cdataPropName: '__cdata' });

describe('xml-утилиты', () => {
  it('экранирует спецсимволы и выбрасывает управляющие', () => {
    expect(xmlEscape('a & b <c> "d" \u0001')).toBe('a &amp; b &lt;c&gt; &quot;d&quot; ');
  });
  it('телефон в формате 7XXXXXXXXXX', () => {
    expect(phoneDigits('8 (918) 000-11-22')).toBe('79180001122');
    expect(phoneDigits('123')).toBe('');
  });
  it('дата с московским смещением', () => {
    expect(moscowIso(d)).toBe('2026-12-01T12:00:00+03:00');
  });
  it('ВРИ → группа площадки', () => {
    expect(landUseGroup({ permittedUse: 'ЛПХ' })).toBe('lph');
    expect(landUseGroup({ permittedUse: 'СНТ' })).toBe('garden');
    expect(landUseGroup({ landCategory: 'Земли сельскохозяйственного назначения' })).toBe('agro');
    expect(landUseGroup({ permittedUse: 'Коммерция' })).toBe('commercial');
  });
  it('комнатность из справочника', () => {
    expect(roomsFromName('2-комнатная')).toEqual({ rooms: 2, studio: false });
    expect(roomsFromName('Студия')).toEqual({ rooms: null, studio: true });
    expect(roomsFromName(null)).toEqual({ rooms: null, studio: false });
  });
});

describe('Яндекс Недвижимость', () => {
  it('валидный realty-feed с квартирой, участком и новостройкой', () => {
    const r = buildYandexRealtyFeed([base, land, newFlat], agent, d);
    expect(XMLValidator.validate(r.xml)).toBe(true);
    expect(r.included).toBe(3);
    const doc = parser.parse(r.xml)['realty-feed'];
    expect(doc['@_xmlns']).toBe('http://webmaster.yandex.ru/schemas/feed/realty/2010-06');
    const [flat, lot, nf] = doc.offer;
    expect(flat['@_internal-id']).toBe('1');
    expect(flat.category).toBe('квартира');
    expect(flat.price.value).toBe(7500000);
    expect(flat.location.region).toBe('Краснодарский край');
    expect(flat['sales-agent'].category).toBe('агентство');
    expect(flat.image).toHaveLength(2);
    // «]]>» в тексте разбивает CDATA на части — после склейки текст совпадает с исходным
    expect([flat.description.__cdata].flat().join('')).toBe('Светлая квартира <рядом> с парком & школой ]]> конец');
    expect(lot.category).toBe('участок');
    expect(lot['lot-area']).toEqual({ value: 6, unit: 'сотка' });
    expect(lot['lot-type']).toBe('ИЖС');
    expect(nf['new-flat']).toBe(1);
    expect(nf['building-state']).toBe('unfinished');
    expect(nf['ready-quarter']).toBe(2);
  });

  it('объекты без фото, цены или площади не попадают в фид, причина возвращается', () => {
    const r = buildYandexRealtyFeed([{ ...base, images: [] }, { ...base, id: 9, price: 0 }, { ...base, id: 10, area: null }], agent);
    expect(r.included).toBe(0);
    expect(r.skipped.map((s) => s.reason)).toEqual(['нет фото', 'нет цены', 'нет площади']);
    expect(XMLValidator.validate(r.xml)).toBe(true);
  });
});

describe('Авито Autoload', () => {
  it('квартира и участок в формате v3', () => {
    const r = buildAvitoFeed([base, land], agent);
    expect(XMLValidator.validate(r.xml)).toBe(true);
    const ads = parser.parse(r.xml).Ads;
    expect(ads['@_formatVersion']).toBe('3');
    const [flat, lot] = ads.Ad;
    expect(flat.Category).toBe('Квартиры');
    expect(flat.OperationType).toBe('Продам');
    expect(flat.Rooms).toBe(2);
    expect(flat.MarketType).toBe('Вторичка');
    expect(flat.Address).toBe('Краснодарский край, Краснодар, ул. Красная, 1');
    expect(flat.Images.Image).toHaveLength(2);
    expect(lot.Category).toBe('Земельные участки');
    expect(lot.ObjectType).toBe('Поселений (ИЖС)');
    expect(lot.LandArea).toBe(6);
  });

  it('новостройка без ID ЖК Авито пропускается с понятной причиной; с ID — уходит', () => {
    const r1 = buildAvitoFeed([newFlat], agent);
    expect(r1.included).toBe(0);
    expect(r1.skipped[0].reason).toMatch(/ID ЖК Авито/);
    const r2 = buildAvitoFeed([{ ...newFlat, avitoDevelopmentId: '123456' }], agent);
    expect(r2.included).toBe(1);
    expect(parser.parse(r2.xml).Ads.Ad.NewDevelopmentId).toBe(123456);
  });
});

describe('ЦИАН feed_version 2', () => {
  it('категории, телефон и фото', () => {
    const r = buildCianFeed([base, land], agent);
    expect(XMLValidator.validate(r.xml)).toBe(true);
    const feed = parser.parse(r.xml).feed;
    expect(feed.feed_version).toBe(2);
    const [flat, lot] = feed.object;
    expect(flat.Category).toBe('flatSale');
    expect(flat.FlatRoomsCount).toBe(2);
    expect(flat.Phones.PhoneSchema).toEqual({ CountryCode: 7, Number: 9180001122 }); expect(r.xml).toContain('<CountryCode>+7</CountryCode>');
    expect(flat.Photos.PhotoSchema[0].IsDefault).toBe(true);
    expect(flat.BargainTerms).toEqual({ Price: 7500000, Currency: 'rur' });
    expect(lot.Category).toBe('landSale');
    expect(lot.Land).toEqual({ Area: 6, AreaUnitType: 'sotka', Status: 'individualHousingConstruction' });
  });

  it('без телефона агентства ничего не выгружается', () => {
    const r = buildCianFeed([base], { ...agent, phone: '' });
    expect(r.included).toBe(0);
    expect(r.skipped[0].reason).toMatch(/телефон/);
  });

  it('новостройка уходит в newBuildingFlatSale только с ID ЖК ЦИАН', () => {
    expect(buildCianFeed([newFlat], agent).included).toBe(0);
    const r = buildCianFeed([{ ...newFlat, cianJkId: '777' }], agent);
    const obj = parser.parse(r.xml).feed.object;
    expect(obj.Category).toBe('newBuildingFlatSale');
    expect(obj.JKSchema.Id).toBe(777);
  });
});
