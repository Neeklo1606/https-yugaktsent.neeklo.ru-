import { describe, expect, it } from 'vitest';
import type { ChessboardBuildingMatrix } from './chessboard-api';
import {
  buildChessRows,
  countChessCells,
  inferSoldGaps,
  mergeLiteralMatrix,
  planFloors,
  riserFloors,
} from './chessboard-layout';
import prod from './__fixtures__/chessboard-prod-2026-12-08.json';

/**
 * Целиком проданные этажи. Фиды ССК отдают только квартиры в продаже, и этаж, где продано всё,
 * в выгрузке отсутствует. Раньше такие этажи рисовались пунктиром «нет в продаже» или не рисовались
 * вовсе — шахматка выглядела так, будто в доме меньше этажей. Данные — ответ прода 08.12.2026.
 */

type Fixture = Record<'fontany' | 'nvb' | 'traditions' | 'rezidencia', ChessboardBuildingMatrix[]>;
const data = prod as unknown as Fixture;
const byName = (list: ChessboardBuildingMatrix[], name: string) => list.find((b) => b.name === name)!;

/** Как в Chessboard.tsx: литер целиком, окна вне этажей своей секции не считаются */
function board(boards: ChessboardBuildingMatrix[], id: string) {
  const merged = mergeLiteralMatrix(boards, id)!;
  const rows = buildChessRows(merged.matrix);
  const secs = merged.sections;
  const isOutside = (floor: number, col: number) => {
    const s = secs.find((x) => col >= x.colStart && col < x.colStart + x.colCount);
    return Boolean(s && secs.length > 1 && (floor > s.maxFloor || floor < s.minFloor));
  };
  const risers = riserFloors(merged.matrix);
  return { merged, rows, isOutside, counts: countChessCells(rows, isOutside, risers), gaps: inferSoldGaps(rows, isOutside, risers) };
}

describe('planFloors — этажи планировки из имени файла застройщика', () => {
  it('диапазон, список и одиночный этаж', () => {
    expect(planFloors('https://bx.sskuban.ru/upload/planers/p/fnt_l21_p1_f3-18_n03.png')).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 3),
    );
    expect(planFloors('/p/cors_l2_s1_p1_f3,5,7_n02.png')).toEqual([3, 5, 7]);
    expect(planFloors('/p/yab_l1_s3_p3_f1_n07.png')).toEqual([1]);
    // Запятая в секции не мешает: берётся только кусок `_f…_n…`
    expect(planFloors('/p/srd_l1_s4,1_p6_f7-12_n04.png')).toEqual([7, 8, 9, 10, 11, 12]);
    expect(planFloors('/p/room-layout_jk6397_literГ_sectionГ1_entrance1_floor-number2-9_room-number02_propertyh_cats0.png')).toEqual(
      [2, 3, 4, 5, 6, 7, 8, 9],
    );
  });
  it('без диапазона или со странным диапазоном — null', () => {
    expect(planFloors('https://img.example/6afadd5ad358c.jpg')).toBeNull();
    expect(planFloors(null)).toBeNull();
    expect(planFloors('/p/x_l1_s1_f9-2_n01.png')).toBeNull();
    expect(planFloors('/p/x_l1_s1_f2-999_n01.png')).toBeNull();
  });
});

describe('целиком проданные этажи (прод 08.12.2026)', () => {
  it('«Фонтаны», литер 21: в фиде только 16–18 этажи, планировка f3-18 — сетка с 3-го по 18-й, ниже 16-го всё продано', () => {
    const b = byName(data.fontany, 'Литер 21');
    expect(b.floors).toEqual([18, 17, 16]);
    const { rows, counts, gaps } = board(data.fontany, b.id);
    expect(rows[0].floor).toBe(18);
    expect(rows.at(-1)!.floor).toBe(3);
    expect(rows).toHaveLength(16);
    expect(gaps.has('10:0')).toBe(true);
    expect(counts).toMatchObject({ available: 9, reserved: 0, sold: 55, closed: 0, total: 64 });
  });

  it('«Фонтаны», литер 23: этажи 3–15 без квартир — проданы, а не «нет в продаже»', () => {
    const b = byName(data.fontany, 'Литер 23');
    const { counts, gaps } = board(data.fontany, b.id);
    expect(gaps.has('9:1')).toBe(true);
    // 17 окон «нет в продаже» — один стояк, по которому в выгрузке нет ни одной квартиры
    expect(counts).toMatchObject({ available: 16, sold: 120, closed: 17, total: 153 });
  });

  it('«Традиции», литер 1: 9 квартир в продаже на 16 этажах — пустые этажи между ними проданы', () => {
    const b = byName(data.traditions, 'Литер 1');
    const { rows, counts } = board(data.traditions, b.id);
    expect(rows.map((r) => r.floor)).toEqual(Array.from({ length: 16 }, (_, i) => 16 - i));
    expect(counts).toMatchObject({ available: 9, closed: 0, total: 112 });
    expect(counts.sold).toBe(103);
  });

  it('«Резиденция морей», литер И: этажи 14–15 без квартир между 13-м и 16-м — проданы', () => {
    const b = byName(data.rezidencia, 'Литер И');
    expect(b.floors).not.toContain(14);
    const { counts, gaps } = board(data.rezidencia, b.id);
    for (let c = 0; c < b.shaftCount; c++) {
      expect(gaps.has(`14:${c}`)).toBe(true);
      expect(gaps.has(`15:${c}`)).toBe(true);
    }
    expect(counts.closed).toBe(0);
  });

  it('«На высоком берегу», литер 1.1: секция 1 по планировке f2-9 — 8 этажей, а не один; секция 2 — до 12-го', () => {
    const s1 = byName(data.nvb, 'Литер 1.1, секция 1');
    const s2 = byName(data.nvb, 'Литер 1.1, секция 2');
    expect(s1.floors).toEqual([2]);
    expect(Math.max(...s2.floors)).toBe(6);
    const { merged, rows, gaps, isOutside } = board(data.nvb, s1.id);
    const sec = (id: string) => merged.sections.find((s) => s.id === id)!;
    expect(sec(s1.id)).toMatchObject({ minFloor: 2, maxFloor: 9 });
    expect(sec(s2.id)).toMatchObject({ minFloor: 2, maxFloor: 12 });
    expect(rows[0].floor).toBe(12);
    // Секция 1: окно на 9-м этаже продано, на 10-м — выше секции
    expect(gaps.has(`9:${sec(s1.id).colStart}`)).toBe(true);
    expect(isOutside(10, sec(s1.id).colStart)).toBe(true);
    // Секция 2: 7–12 этажи проданы
    expect(gaps.has(`12:${sec(s2.id).colStart + 1}`)).toBe(true);
  });

  it('без диапазонов планировок пустой этаж ниже всех квартир стояка не выдумываем', () => {
    const apt = (id: string, floor: number) => ({
      id, number: '', floor, rooms: 1, roomLabel: '', area: 40, layoutFingerprint: '', price: 5e6, pricePerMeter: 0,
      finishing: '', status: 'available' as const, section: 1, planImage: 'https://img.example/6afadd5ad358c.jpg',
    });
    const m = {
      floors: [4, 2], shaftCount: 1,
      grid: [[{ floor: 4, shaftIndex: 1, apartment: apt('1', 4) }], [{ floor: 2, shaftIndex: 1, apartment: apt('2', 2) }]],
    } as never as ChessboardBuildingMatrix;
    const rows = buildChessRows(m);
    expect(rows.map((r) => r.floor)).toEqual([4, 3, 2]);
    expect([...inferSoldGaps(rows, undefined, riserFloors(m))]).toEqual(['3:0']);
  });
});
