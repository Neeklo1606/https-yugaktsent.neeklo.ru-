import { describe, it, expect } from 'vitest';
import {
  buildApartmentFacts,
  buildApartmentSubtitle,
  buildSameLayoutSummary,
  formatDeadlineQuarter,
  formatFloorList,
  formatPriceDiff,
  formatUpdatedAt,
  pickPriceNeighbors,
  pickSameLayoutPeers,
  resolveBuildingDeadline,
  splitBuildingName,
} from './apartment-page-facts';

const BUILDINGS = [
  { id: 58, name: 'Литер 16.1, секция 3', deadline: '2027-04-01T00:00:00.000Z' },
  { id: 74, name: 'Литер 10.1, секция 5', deadline: '2028-07-01T00:00:00.000Z' },
];

describe('splitBuildingName', () => {
  it('отделяет секцию от корпуса', () => {
    expect(splitBuildingName('Литер 16.1, секция 3')).toEqual({ korpus: 'Литер 16.1', section: '3' });
    expect(splitBuildingName('Корпус 2 секция 1')).toEqual({ korpus: 'Корпус 2', section: '1' });
    expect(splitBuildingName('Литер 19')).toEqual({ korpus: 'Литер 19', section: null });
    expect(splitBuildingName(null)).toEqual({ korpus: null, section: null });
  });
});

describe('срок сдачи', () => {
  it('квартал и год', () => {
    expect(formatDeadlineQuarter('2027-04-01T00:00:00.000Z')).toBe('2 кв. 2027');
    expect(formatDeadlineQuarter('2028-12-31T00:00:00.000Z')).toBe('4 кв. 2028');
    expect(formatDeadlineQuarter(null)).toBeNull();
  });
  it('берёт срок корпуса ЖК по имени, если у квартиры его нет', () => {
    expect(
      resolveBuildingDeadline({ apartmentDeadline: null, buildingId: null, buildingName: 'Литер 16.1, секция 3', buildings: BUILDINGS }),
    ).toBe('2 кв. 2027');
    expect(resolveBuildingDeadline({ buildingId: 74, buildings: BUILDINGS })).toBe('3 кв. 2028');
    expect(resolveBuildingDeadline({ buildingName: 'Нет такого', buildings: BUILDINGS })).toBeNull();
  });
});

describe('подзаголовок квартиры', () => {
  it('собирает все части', () => {
    const facts = buildApartmentFacts({
      apartment: { number: '196', floor: 12, floorsTotal: 12, areaKitchen: '17.8', buildingName: 'Литер 16.1, секция 3' },
      deadline: '2 кв. 2027',
    });
    expect(buildApartmentSubtitle(facts)).toBe('№196 · Литер 16.1 · секция 3 · 12 этаж из 12 · сдача 2 кв. 2027');
    expect(facts.kitchenArea).toBe(17.8);
    expect(facts.livingArea).toBeNull();
  });
  it('пропускает пустые части и не выдумывает секцию 1', () => {
    const facts = buildApartmentFacts({ apartment: { floor: 3, floorsTotal: null, buildingName: 'Литер 19' } });
    expect(buildApartmentSubtitle(facts)).toBe('Литер 19 · 3 этаж');
    expect(facts.section).toBeNull();
    expect(buildApartmentSubtitle(buildApartmentFacts({ apartment: null }))).toBe('');
  });
});

describe('formatUpdatedAt', () => {
  it('«2 декабря в 12:03» по Москве', () => {
    const now = new Date('2026-12-02T15:00:00.000Z');
    expect(formatUpdatedAt('2026-12-02T09:03:48.362Z', now)).toBe('2 декабря в 12:03');
    expect(formatUpdatedAt('2025-03-01T21:30:00.000Z', now)).toBe('2 марта 2025 в 00:30');
    expect(formatUpdatedAt(null, now)).toBeNull();
    expect(formatUpdatedAt('мусор', now)).toBeNull();
  });
});

describe('та же планировка', () => {
  const plan = 'https://bx.sskuban.ru/upload/planers/p/Krylova_l16.1_s3_p3_f2-12_n06.png';
  const row = (id: number, floor: number, area: string, price: number, planUrl = plan, buildingName = 'Литер 16.1, секция 3') => ({
    id,
    price: String(price),
    status: 'ACTIVE',
    blockId: 8,
    buildingId: null,
    apartment: { floor, floorsTotal: 12, areaTotal: area, planUrl, number: String(100 + id), buildingName },
  });

  it('берёт квартиры с той же картинкой планировки и считает разницу в цене', () => {
    const peers = pickSameLayoutPeers({
      currentId: 6000,
      area: 58.7,
      planUrl: plan,
      price: 17_316_500,
      buildings: BUILDINGS,
      rows: [
        row(6000, 12, '58.7', 17_316_500),
        row(5939, 2, '58.7', 17_023_000),
        row(5996, 11, '58.7', 17_316_500),
        row(5949, 4, '58.25', 16_892_500, 'https://bx.sskuban.ru/upload/planers/p/other_n03.png'),
        row(6907, 2, '58.4', 15_768_000, 'https://x/other.png', 'Литер 10.1, секция 6'),
      ],
    });
    expect(peers.map((p) => p.id)).toEqual([5939, 5996]);
    expect(peers[0]).toMatchObject({ floor: 2, korpus: 'Литер 16.1', section: '3', deadline: '2 кв. 2027', priceDiff: -293_500 });
    expect(peers[1].priceDiff).toBe(0);
    expect(formatPriceDiff(peers[0].priceDiff)).toBe('− 293 500 ₽');
    expect(formatPriceDiff(peers[1].priceDiff)).toBe('та же цена');
    expect(formatPriceDiff(1_000)).toBe('+ 1 000 ₽');
  });

  it('без общей картинки — площадь ±0,5 м²', () => {
    const peers = pickSameLayoutPeers({
      currentId: 1,
      area: 40,
      planUrl: null,
      price: 10_000_000,
      rows: [row(2, 3, '40.4', 10_100_000, ''), row(3, 4, '40.6', 9_000_000, ''), row(4, 5, '39.5', 9_500_000, '')],
    });
    expect(peers.map((p) => p.id)).toEqual([2, 4]);
  });

  it('без совпадения картинки — только тот же корпус (литер), а не весь ЖК', () => {
    const peers = pickSameLayoutPeers({
      currentId: 1,
      area: 38.9,
      planUrl: 'https://x/own-unique.png',
      price: 9_530_500,
      korpus: 'Литер 1.1',
      rows: [
        row(2, 3, '38.9', 9_600_000, 'https://x/a.png', 'Литер 1.1, секция 4'),
        row(3, 4, '38.8', 9_700_000, 'https://x/b.png', 'Литер 15.1, секция 2'),
      ],
    });
    expect(peers.map((p) => p.id)).toEqual([2]);
  });

  it('итоговый абзац', () => {
    const base = { area: 58.7, korpus: null, section: null, deadline: null, number: null, floorsTotal: 12, priceDiff: null };
    const text = buildSameLayoutSummary([
      { ...base, id: 1, floor: 2, price: 17_023_000 },
      { ...base, id: 2, floor: 3, price: 17_023_000 },
      { ...base, id: 3, floor: 4, price: 17_023_000 },
      { ...base, id: 4, floor: 8, price: 17_316_500 },
      { ...base, id: 5, floor: 11, price: 17_316_500 },
    ]);
    expect(text).toBe('Такая же планировка свободна ещё в 5 квартирах на этажах 2–4, 8 и 11, от 17 до 17,3 млн ₽.');
    expect(buildSameLayoutSummary([{ ...base, id: 1, floor: 2, price: 12_000_000 }])).toBe(
      'Такая же планировка свободна ещё в 1 квартире на этаже 2, 12 млн ₽.',
    );
    expect(buildSameLayoutSummary([])).toBeNull();
    expect(formatFloorList([5, 2, 3])).toBe('2, 3 и 5');
  });
});

describe('похожие по цене в других ЖК', () => {
  const r = (id: number, blockId: number, price: number, area: number, room = '2-комнатная') => ({
    id,
    blockId,
    price,
    block: { name: `ЖК ${blockId}`, slug: `zk-${blockId}` },
    apartment: { areaTotal: String(area), roomType: { name: room } },
  });

  it('исключает текущий ЖК, дубли и чужую комнатность, держит окно ±20 % / ±15 %', () => {
    const out = pickPriceNeighbors({
      currentId: 6000,
      currentBlockId: 8,
      rooms: 2,
      price: 17_000_000,
      area: 58,
      rows: [
        r(1, 8, 17_000_000, 58), // тот же ЖК
        r(2, 9, 17_100_000, 58), // ок
        r(3, 9, 17_100_000, 58), // дубль ЖК+комнатность+площадь
        r(4, 9, 16_000_000, 55), // третий от ЖК 9 (дальше всех по цене) — лишний
        r(5, 9, 16_500_000, 57), // ок, второй от ЖК 9
        r(6, 10, 21_000_000, 58), // цена > +20 %
        r(7, 11, 17_000_000, 70), // площадь > +15 %
        r(8, 12, 17_200_000, 58, '1-комнатная'), // другая комнатность
        r(9, 13, 14_000_000, 50), // ок
      ],
    });
    expect(out.map((x) => x.id)).toEqual([2, 5, 9]);
  });
});
