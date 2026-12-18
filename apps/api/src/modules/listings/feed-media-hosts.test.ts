import { describe, expect, it } from 'vitest';
import { isTrustedFeedMediaUrl } from './listings.service';

describe('isTrustedFeedMediaUrl', () => {
  it('пускает планировки поставщиков фидов, включая ГК «Точно»', () => {
    expect(isTrustedFeedMediaUrl('https://pb19399.profitbase.ru/uploads/a.png')).toBe(true);
    expect(isTrustedFeedMediaUrl('https://tochno.life/upload/photo/plan.png')).toBe(true);
    expect(isTrustedFeedMediaUrl('https://feed.tw1.ru/plans/1.png')).toBe(true);
  });
  it('не пускает чужие хосты и http', () => {
    expect(isTrustedFeedMediaUrl('https://evil-tochno.life/x.png')).toBe(false);
    expect(isTrustedFeedMediaUrl('http://tochno.life/x.png')).toBe(false);
    expect(isTrustedFeedMediaUrl('https://example.com/x.png')).toBe(false);
  });
});
