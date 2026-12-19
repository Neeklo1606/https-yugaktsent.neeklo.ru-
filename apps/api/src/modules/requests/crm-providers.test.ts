import { describe, expect, it, vi } from 'vitest';
import type { LeadInfo } from './lead-channels';
import {
  amoBaseUrl,
  buildAmoComplexBody,
  buildBitrixLeadRequest,
  crmCommentText,
  humanDeliveryError,
  parseBitrixWebhook,
  pickUtm,
  sendAmoLead,
  sendBitrixLead,
} from './crm-providers';

const lead: LeadInfo = {
  id: 42,
  name: 'Иван',
  phone: '8 (918) 123-45-67',
  email: 'ivan@example.com',
  comment: 'Интересует участок',
  typeLabel: 'Консультация',
  objectLabel: 'Участок 6 сот., Динская',
  objectUrl: 'https://www.ugakcent.ru/listing/5',
  sourceUrl: null,
  adminUrl: 'https://www.ugakcent.ru/admin/requests/42',
};
const utm = pickUtm({ utm_source: 'yandex', utm_campaign: 'land', junk: 'x', utm_term: 5 });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const noSleep = () => Promise.resolve();

describe('общие поля CRM', () => {
  it('UTM: только известные строковые ключи', () => {
    expect(utm).toEqual({ utm_source: 'yandex', utm_campaign: 'land' });
    expect(pickUtm(null)).toEqual({});
  });
  it('комментарий содержит объект, ссылку, комментарий клиента и UTM', () => {
    const t = crmCommentText(lead, utm);
    expect(t).toContain('Участок 6 сот., Динская');
    expect(t).toContain('https://www.ugakcent.ru/listing/5');
    expect(t).toContain('Интересует участок');
    expect(t).toContain('utm_source=yandex');
  });
  it('человеческие ошибки', () => {
    expect(humanDeliveryError('timeout')).toMatch(/5 секунд/);
    expect(humanDeliveryError('HTTP 401')).toMatch(/ключ/);
    expect(humanDeliveryError('HTTP 503')).toMatch(/временно/);
  });
});

describe('Битрикс24', () => {
  it('разбирает адрес входящего вебхука', () => {
    expect(parseBitrixWebhook('https://ug.bitrix24.ru/rest/1/abc123def/')).toEqual({ ok: true, base: 'https://ug.bitrix24.ru/rest/1/abc123def' });
    expect(parseBitrixWebhook('https://ug.bitrix24.ru/rest/1/abc123def/crm.lead.add.json').ok).toBe(true);
    expect(parseBitrixWebhook('http://ug.bitrix24.ru/rest/1/abc/').ok).toBe(false);
    expect(parseBitrixWebhook('https://ug.bitrix24.ru/crm/').ok).toBe(false);
  });

  it('crm.lead.add: имя, телефон, email, источник, комментарий, UTM', () => {
    const r = buildBitrixLeadRequest('https://ug.bitrix24.ru/rest/1/abc', lead, utm);
    expect(r.url).toBe('https://ug.bitrix24.ru/rest/1/abc/crm.lead.add.json');
    const f = r.body.fields as Record<string, unknown>;
    expect(f.NAME).toBe('Иван');
    expect(f.PHONE).toEqual([{ VALUE: '+79181234567', VALUE_TYPE: 'WORK' }]);
    expect(f.EMAIL).toEqual([{ VALUE: 'ivan@example.com', VALUE_TYPE: 'WORK' }]);
    expect(f.SOURCE_ID).toBe('WEB');
    expect(f.UTM_SOURCE).toBe('yandex');
    expect(f.UTM_CAMPAIGN).toBe('land');
    expect(String(f.COMMENTS)).toContain('Интересует участок');
    expect(String(f.TITLE)).toContain('Участок 6 сот.');
  });

  it('ответ с error → понятная ошибка; result → id', async () => {
    const ok = vi.fn().mockResolvedValue(json(200, { result: 777 }));
    await expect(sendBitrixLead('https://ug.bitrix24.ru/rest/1/abc/', lead, utm, { fetchImpl: ok, sleep: noSleep })).resolves.toEqual({ id: 777 });
    const err = vi.fn().mockResolvedValue(json(200, { error: 'ACCESS_DENIED', error_description: 'Нет прав на CRM' }));
    await expect(sendBitrixLead('https://ug.bitrix24.ru/rest/1/abc/', lead, utm, { fetchImpl: err, sleep: noSleep })).rejects.toThrow(/Нет прав на CRM/);
    const denied = vi.fn().mockResolvedValue(json(401, {}));
    await expect(sendBitrixLead('https://ug.bitrix24.ru/rest/1/abc/', lead, utm, { fetchImpl: denied, sleep: noSleep })).rejects.toThrow(/права «CRM»/);
  });
});

describe('amoCRM', () => {
  it('адрес аккаунта', () => {
    expect(amoBaseUrl('company')).toEqual({ ok: true, base: 'https://company.amocrm.ru' });
    expect(amoBaseUrl('https://company.amocrm.ru/leads/')).toEqual({ ok: true, base: 'https://company.amocrm.ru' });
    expect(amoBaseUrl('evil.example.com').ok).toBe(false);
  });

  it('leads/complex: сделка + контакт с телефоном и email, тег «Сайт», воронка', () => {
    const [b] = buildAmoComplexBody(lead, utm, { pipelineId: 55 });
    expect(b.pipeline_id).toBe(55);
    expect(b._embedded.tags).toEqual([{ name: 'Сайт' }, { name: 'utm:yandex' }]);
    const c = b._embedded.contacts[0] as { first_name: string; custom_fields_values: Array<{ field_code: string; values: Array<{ value: string }> }> };
    expect(c.first_name).toBe('Иван');
    expect(c.custom_fields_values.map((f) => f.field_code)).toEqual(['PHONE', 'EMAIL']);
    expect(c.custom_fields_values[0].values[0].value).toBe('+79181234567');
  });

  it('отправляет сделку с токеном в заголовке, затем примечание с комментарием и UTM', async () => {
    const fetchImpl = vi.fn(async (url: string | URL) =>
      String(url).endsWith('/leads/complex') ? json(200, [{ id: 9001, contact_id: 1 }]) : json(200, { _embedded: {} }),
    );
    const r = await sendAmoLead('company', 'TOKEN', lead, utm, { fetchImpl, sleep: noSleep });
    expect(r).toEqual({ id: 9001, noteOk: true });
    const [first, second] = fetchImpl.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(first[0]).toBe('https://company.amocrm.ru/api/v4/leads/complex');
    expect((first[1].headers as Record<string, string>).Authorization).toBe('Bearer TOKEN');
    expect(second[0]).toBe('https://company.amocrm.ru/api/v4/leads/9001/notes');
    expect(String(second[1].body)).toContain('utm_source=yandex');
  });

  it('401 → «токен не подходит»', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json(401, {}));
    await expect(sendAmoLead('company', 'T', lead, utm, { fetchImpl, sleep: noSleep })).rejects.toThrow(/токен/);
  });
});
