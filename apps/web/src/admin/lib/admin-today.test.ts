import { describe, expect, it } from 'vitest';
import { feedsSummary, type TodayFeed } from './admin-today';

const feed = (id: number, health: TodayFeed['health'], error: string | null = null): TodayFeed => ({
  id, name: `Фид ${id}`, blockName: null, isEnabled: health !== 'off', total: 1, health, error,
});

describe('feedsSummary', () => {
  it('выключенные не считаются, проблемы объясняются словами', () => {
    const s = feedsSummary([feed(1, 'ok'), feed(2, 'off'), feed(3, 'error', 'Ссылка не работает'), feed(4, 'stale'), feed(5, 'pending')]);
    expect(s).toMatchObject({ enabled: 4, ok: 1, pending: 1 });
    expect(s.problems.map((p) => p.text)).toEqual(['Ссылка не работает', 'не обновлялся больше двух суток.']);
  });
});
