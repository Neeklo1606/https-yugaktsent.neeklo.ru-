import type { Prisma } from '@prisma/client';

/**
 * Фильтр «срок сдачи» для квартир (параметр handover в GET /listings и в Telegram-боте):
 *  - `r`      — дом уже сдан (срок сдачи в прошлом или ЖК отмечен как сданный);
 *  - `2027`   — сдача в указанном году;
 *  - `g2029`  — сдача в указанном году или позже.
 * Срок берётся из квартиры (building_deadline из фида) или из корпуса (deadline_key).
 */
export const HANDOVER_PATTERN = /^(r|\d{4}|g\d{4})$/;

export function isHandoverToken(raw: string | undefined | null): raw is string {
  return typeof raw === 'string' && HANDOVER_PATTERN.test(raw);
}

export function handoverWhere(raw: string | undefined | null, now = new Date()): Prisma.ListingWhereInput | null {
  if (!isHandoverToken(raw)) return null;
  if (raw === 'r') {
    return {
      OR: [
        { apartment: { buildingDeadline: { lte: now } } },
        { building: { deadlineKey: { lte: now } } },
        { block: { status: 'COMPLETED' } },
      ],
    };
  }
  const orLater = raw.startsWith('g');
  const year = Number(orLater ? raw.slice(1) : raw);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  const from = new Date(Date.UTC(year, 0, 1));
  const range = orLater ? { gte: from } : { gte: from, lt: new Date(Date.UTC(year + 1, 0, 1)) };
  return {
    OR: [{ apartment: { buildingDeadline: range } }, { building: { deadlineKey: range } }],
  };
}
