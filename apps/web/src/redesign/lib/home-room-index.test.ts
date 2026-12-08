import { describe, expect, it } from 'vitest';
import { ROOM_INDEX, firstPositivePrice, roomIndexHref, visibleRoomIndex } from './home-room-index';

describe('указатель по комнатности на главной', () => {
  it('ведёт в каталог новостроек с выбранной комнатностью и городом', () => {
    const href = roomIndexHref(2, 7);
    expect(href.startsWith('/catalog?')).toBe(true);
    const sp = new URLSearchParams(href.split('?')[1]);
    expect(sp.get('rooms')).toBe('2');
    expect(sp.get('region_id')).toBe('7');
  });

  it('без города ссылка остаётся рабочей', () => {
    const sp = new URLSearchParams(roomIndexHref(0, null).split('?')[1]);
    expect(sp.get('rooms')).toBe('0');
    expect(sp.has('region_id')).toBe(false);
  });

  it('цена «от» — первая положительная', () => {
    expect(firstPositivePrice([{ price: null }, { price: '0' }, { price: '8274750' }, { price: 9_000_000 }])).toBe('8274750');
    expect(firstPositivePrice([])).toBeNull();
    expect(firstPositivePrice(undefined)).toBeNull();
  });

  it('пустые и незагруженные ячейки не показываем, порядок сохраняем', () => {
    const cells = visibleRoomIndex([
      { ...ROOM_INDEX[0], total: 122, minPrice: 1 },
      undefined,
      { ...ROOM_INDEX[2], total: 0, minPrice: null },
      { ...ROOM_INDEX[3], total: 5, minPrice: 2 },
    ]);
    expect(cells.map((c) => c.rooms)).toEqual([0, 3]);
  });
});
