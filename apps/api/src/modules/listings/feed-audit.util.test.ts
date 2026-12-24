import { describe, expect, it } from 'vitest';
import { feedAuditEntry } from './feed-audit.util';

describe('журнал синхронизации фидов', () => {
  it('ничего не изменилось — записи нет, даже если цена пришла другим типом', () => {
    expect(feedAuditEntry({ price: '5000000.00', status: 'ACTIVE', isPublished: true }, { price: 5000000, status: 'ACTIVE', isPublished: true })).toBeNull();
  });
  it('изменилась цена или статус — короткая запись без всей карточки', () => {
    const before = { price: '5000000', status: 'ACTIVE', isPublished: true, block: { name: 'ЖК' } };
    expect(feedAuditEntry(before, { price: '5100000', status: 'SOLD', isPublished: false })).toEqual({
      oldData: { price: 5000000, status: 'ACTIVE', isPublished: true, source: 'feed' },
      newData: { price: 5100000, status: 'SOLD', isPublished: false, source: 'feed' },
    });
  });
});
