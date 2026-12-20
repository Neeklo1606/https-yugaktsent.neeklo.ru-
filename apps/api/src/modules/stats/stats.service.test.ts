import { describe, expect, it, vi } from 'vitest';
import { StatsService } from './stats.service';

describe('StatsService.getCounters', () => {
  it('считает только ЖК с опубликованными квартирами — как каталог', async () => {
    const blockCount = vi.fn().mockResolvedValue(23);
    const listingCount = vi.fn().mockResolvedValue(18291);
    const prisma = {
      block: { count: blockCount },
      listing: { count: listingCount },
      builder: { count: vi.fn().mockResolvedValue(5) },
      feedRegion: { count: vi.fn().mockResolvedValue(1), findMany: vi.fn().mockResolvedValue([{ name: 'Анапа' }]) },
    };
    const svc = new (StatsService as unknown as new (p: unknown) => StatsService)(prisma);
    expect(await svc.getCounters()).toMatchObject({ blocks: 23, apartments: 18291, regionNames: ['Анапа'] });
    // Условие по квартирам у ЖК и у счётчика квартир одно и то же
    expect(blockCount.mock.calls[0][0].where.listings.some).toEqual(listingCount.mock.calls[0][0].where);
  });
});
