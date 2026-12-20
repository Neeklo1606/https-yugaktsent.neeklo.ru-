import { describe, expect, it } from 'vitest';
import { feedTotals, noBlockHint, onSiteFlats } from './feed-totals';

const feeds = [
  { id: 1, isEnabled: true, lastSyncStatus: 'ok' },
  { id: 2, isEnabled: true, lastSyncStatus: 'error' },
  { id: 3, isEnabled: false, lastSyncStatus: null },
];
const overview = [
  { feedLinkId: 1, block: { id: 1 }, listings: { active: 295, reserved: 17 } },
  { feedLinkId: 2, block: { id: 2 }, listings: { active: 10, reserved: 0 } },
  { feedLinkId: 3, block: null, listings: { active: 0, reserved: 0 } },
];

describe('сводка фидов в админке', () => {
  it('квартиры считаются как на сайте: свободные и бронь', () => {
    expect(onSiteFlats(overview[0].listings)).toBe(312);
    expect(feedTotals(feeds, overview)).toMatchObject({ feeds: 3, enabled: 2, off: 1, errors: 1, flats: 322, reserved: 17, noBlock: 1, noBlockOff: 1 });
  });
  it('подпись «Без ЖК» отличает выключенные фиды от ожидающих', () => {
    expect(noBlockHint({ noBlock: 4, noBlockOff: 4 })).toBe('фиды выключены');
    expect(noBlockHint({ noBlock: 4, noBlockOff: 3 })).toBe('из них выключены: 3');
    expect(noBlockHint({ noBlock: 1, noBlockOff: 0 })).toBe('ещё не синхронизированы');
    expect(noBlockHint({ noBlock: 0, noBlockOff: 0 })).toBe('все связаны');
  });
});
