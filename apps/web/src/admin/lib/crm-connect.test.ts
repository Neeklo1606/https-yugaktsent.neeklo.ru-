import { describe, expect, it } from 'vitest';
import { CRM_OPTIONS, crmKeysOf, deliveryChannelLabel, formatDeliveryTime, isCrmFilled } from './crm-connect';

describe('crm-connect', () => {
  it('ключи полей не повторяются между CRM', () => {
    const keys = CRM_OPTIONS.flatMap((o) => crmKeysOf(o.id));
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('необязательные поля не мешают считать CRM заполненной', () => {
    expect(isCrmFilled('amocrm', { amocrm_domain: 'a.amocrm.ru', amocrm_token: 't' })).toBe(true);
    expect(isCrmFilled('amocrm', { amocrm_domain: 'a.amocrm.ru', amocrm_token: '  ' })).toBe(false);
    expect(isCrmFilled('bitrix24', {})).toBe(false);
  });
  it('подписи каналов и время по Москве', () => {
    expect(deliveryChannelLabel('bitrix24')).toBe('Битрикс24');
    expect(deliveryChannelLabel('new')).toBe('new');
    expect(formatDeliveryTime('2026-12-19T11:05:00Z')).toContain('14:05');
    expect(formatDeliveryTime('мусор')).toBe('—');
  });
});
