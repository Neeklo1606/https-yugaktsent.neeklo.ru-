import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { QueryListingsDto } from './dto/query-listings.dto';
import { handoverWhere } from './listing-handover.util';

describe('фильтр «срок сдачи» (handover)', () => {
  const now = new Date('2026-12-18T00:00:00Z');

  it('сдан: срок квартиры или корпуса в прошлом, либо ЖК сдан', () => {
    expect(handoverWhere('r', now)).toEqual({
      OR: [
        { apartment: { buildingDeadline: { lte: now } } },
        { building: { deadlineKey: { lte: now } } },
        { block: { status: 'COMPLETED' } },
      ],
    });
  });

  it('конкретный год и «год и позже»', () => {
    const y2027 = { gte: new Date('2027-01-01T00:00:00Z'), lt: new Date('2028-01-01T00:00:00Z') };
    expect(handoverWhere('2027')).toEqual({
      OR: [{ apartment: { buildingDeadline: y2027 } }, { building: { deadlineKey: y2027 } }],
    });
    const from2029 = { gte: new Date('2029-01-01T00:00:00Z') };
    expect(handoverWhere('g2029')).toEqual({
      OR: [{ apartment: { buildingDeadline: from2029 } }, { building: { deadlineKey: from2029 } }],
    });
  });

  it('пусто и мусор — без фильтра; DTO отклоняет неверное значение', () => {
    expect(handoverWhere(undefined)).toBeNull();
    expect(handoverWhere('')).toBeNull();
    expect(handoverWhere('1999x')).toBeNull();
    expect(handoverWhere('3000')).toBeNull();
    expect(validateSync(plainToInstance(QueryListingsDto, { handover: 'g2029' }))).toEqual([]);
    expect(validateSync(plainToInstance(QueryListingsDto, { handover: 'soon' }))).not.toEqual([]);
  });
});
