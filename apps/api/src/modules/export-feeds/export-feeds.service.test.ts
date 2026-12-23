import { describe, expect, it, vi } from 'vitest';
import { ExportFeedsService } from './export-feeds.service';

const lot = (id: number) => ({
  id, kind: 'LAND', price: 1_000_000, title: `Участок ${id}`, address: 'Анапа, Морская, 1', region: { name: 'Анапа' },
  land: { areaSotki: 6, photoUrl: '/a.jpg' }, createdAt: new Date(0), updatedAt: new Date(0),
});

function make(scope: string, total = 0) {
  const all = Array.from({ length: total }, (_, i) => lot(total - i));
  const findMany = vi.fn(async ({ where, take }: { where: { AND?: Array<{ id?: { lt: number } }> }; take: number }) => {
    const lt = where.AND?.[1]?.id?.lt ?? Infinity;
    return all.filter((l) => l.id < lt).slice(0, take);
  });
  const prisma = {
    siteSetting: { upsert: vi.fn(), findUnique: vi.fn(async ({ where }: { where: { key: string } }) => ({ value: where.key === 'feed_block_ids' ? '7' : scope })), findMany: vi.fn().mockResolvedValue([{ key: 'phone_main', value: '+79180000000' }]) },
    feedLink: { findMany: vi.fn().mockResolvedValue([{ regionId: 9, name: 'Фид', blockName: ' Корсаков ' }]) },
    block: { findMany: vi.fn().mockResolvedValue([{ id: 11 }]) },
    listing: { findMany },
  };
  return { svc: new ExportFeedsService(prisma as never), prisma, findMany };
}

describe('выгрузка: какие объекты попадают', () => {
  it('«только объекты агентства» не включает квартиры ЖК из фидов, но включает объекты без ЖК', async () => {
    const { svc, prisma, findMany } = make('manual');
    await svc.loadOffers();
    expect(prisma.block.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { OR: [{ regionId: 9, name: 'Корсаков' }] } }));
    // 7 — ЖК удалённого фида: остаётся исключённым, новый 11 добавляется в память
    expect(prisma.siteSetting.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { value: '7,11' } }));
    expect(findMany.mock.calls[0][0].where).toMatchObject({ dataSource: 'MANUAL', OR: [{ blockId: null }, { blockId: { notIn: [7, 11] } }] });
  });
  it('«все» не ограничивает по фидам и выгружает больше 5000 объектов без повторов', async () => {
    const { svc, prisma } = make('all', 7300);
    const offers = await svc.loadOffers();
    expect(prisma.feedLink.findMany).not.toHaveBeenCalled();
    expect(new Set(offers.map((o) => o.id)).size).toBe(7300);
  });
  it('одновременные запросы собирают файл один раз', async () => {
    const { svc, findMany } = make('all', 3);
    const [a, b] = await Promise.all([svc.getFeed('yandex'), svc.getFeed('yandex')]);
    expect(a.included).toBe(3);
    expect(b.xml).toBe(a.xml);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
