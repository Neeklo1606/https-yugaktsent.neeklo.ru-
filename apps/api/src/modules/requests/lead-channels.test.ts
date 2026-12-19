import { describe, expect, it, vi } from 'vitest';
import {
  type LeadInfo,
  MAX_TEXT_LIMIT,
  buildMaxRequest,
  buildMaxText,
  buildTopnlabPayload,
  normalizePhoneRu,
  postJson,
  runLeadChannels,
  sendTopnlabLead,
} from './lead-channels';
import { leadProcessorFlags, parseMaxChatIds } from '../content/lead-processors';

const lead: LeadInfo = {
  id: 42,
  name: 'Иван <Петров>',
  phone: '8 (918) 123-45-67',
  email: null,
  comment: 'Интересует 2-к',
  typeLabel: 'Консультация',
  objectLabel: 'ЖК Солнечный',
  objectUrl: 'https://site/complex/sun',
  sourceUrl: 'https://site/complex/sun',
  adminUrl: 'https://site/admin/requests/42',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const noSleep = () => Promise.resolve();

describe('runLeadChannels', () => {
  it('выключенный канал не вызывается, упавший не мешает остальным', async () => {
    const logger = { warn: vi.fn() };
    const offSend = vi.fn();
    const okSend = vi.fn().mockResolvedValue(undefined);
    const res = await runLeadChannels(
      42,
      [
        { name: 'off', enabled: () => false, send: offSend },
        { name: 'boom', enabled: () => true, send: () => Promise.reject(new Error('down')) },
        { name: 'enabledThrows', enabled: () => Promise.reject(new Error('db')), send: vi.fn() },
        { name: 'ok', enabled: async () => true, send: okSend },
      ],
      logger,
    );
    expect(offSend).not.toHaveBeenCalled();
    expect(okSend).toHaveBeenCalledOnce();
    expect(res).toEqual({ off: 'skipped', boom: 'failed', enabledThrows: 'failed', ok: 'ok' });
    // В логе — номер заявки и канал, без имени и телефона
    const logged = logger.warn.mock.calls.map((c) => c[0]).join('\n');
    expect(logged).toContain('request 42');
    expect(logged).not.toMatch(/Иван|918/);
  });
});

describe('postJson', () => {
  it('повторяет на 5xx с паузой и не больше 2 раз', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json(502, {}));
    const sleep = vi.fn(noSleep);
    await expect(postJson('https://x.test/a', {}, { retries: 5, fetchImpl, sleep })).rejects.toThrow('HTTP 502');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });
  it('не повторяет на 4xx и на сетевой ошибке без retryOnNetworkError', async () => {
    const f4 = vi.fn().mockResolvedValue(json(422, {}));
    await expect(postJson('https://x.test/a', {}, { retries: 2, fetchImpl: f4, sleep: noSleep })).rejects.toThrow('HTTP 422');
    expect(f4).toHaveBeenCalledOnce();
    const fNet = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    await expect(postJson('https://x.test/a', {}, { retries: 2, fetchImpl: fNet, sleep: noSleep })).rejects.toThrow();
    expect(fNet).toHaveBeenCalledOnce();
  });
});

describe('MAX', () => {
  it('без согласия на ПД — только номер заявки, без имени и телефона', () => {
    const t = buildMaxText(lead, false);
    expect(t).toContain('Заявка №42');
    expect(t).not.toMatch(/Иван|918/);
    expect(t).toContain('https://site/admin/requests/42');
  });
  it('с ПД — имя экранировано, длина не больше 4000', () => {
    const t = buildMaxText({ ...lead, comment: 'x'.repeat(10_000) }, true);
    expect(t).toContain('Иван &lt;Петров&gt;');
    expect(t.length).toBeLessThanOrEqual(MAX_TEXT_LIMIT);
  });
  it('запрос: POST /messages?chat_id, токен в заголовке Authorization, format html', () => {
    const r = buildMaxRequest('https://platform-api.max.ru', 'TOKEN', '-100500', 'hi');
    expect(r.url.toString()).toBe('https://platform-api.max.ru/messages?chat_id=-100500&disable_link_preview=true');
    expect(r.url.searchParams.has('access_token')).toBe(false);
    expect(r.headers).toEqual({ Authorization: 'TOKEN' });
    expect(r.body).toEqual({ text: 'hi', format: 'html', notify: true });
  });
  it('chat_id: только числа, через запятую', () => {
    expect(parseMaxChatIds(' 123, -456;abc 789 ')).toEqual(['123', '-456', '789']);
    expect(parseMaxChatIds('')).toEqual([]);
  });
});

describe('TopnLab importClient', () => {
  it('телефон приводится к 7XXXXXXXXXX', () => {
    expect(normalizePhoneRu('8 (918) 123-45-67')).toBe('79181234567');
    expect(normalizePhoneRu('+7 918 123 45 67')).toBe('79181234567');
    expect(normalizePhoneRu('9181234567')).toBe('79181234567');
    expect(normalizePhoneRu('12345')).toBeNull();
  });
  it('тело запроса по спецификации: appkey, fullname, phone, action, object_type, comment ≤ 500', () => {
    const p = buildTopnlabPayload({ ...lead, comment: 'я'.repeat(800) }, { appkey: 'K', action: 1, toNumber: '8 800 000-00-00' });
    expect(p).toMatchObject({ appkey: 'K', fullname: 'Иван <Петров>', phone: '79181234567', action: 1, object_type: 'flat', to_number: '78000000000' });
    expect(p.comment.length).toBeLessThanOrEqual(500);
    expect(p.comment).toContain('Заявка с сайта №42');
  });
  it('без имени и с нестандартным телефоном: fullname-заглушка, телефон в комментарии', () => {
    const p = buildTopnlabPayload({ ...lead, name: null, phone: '+49 30 1234' }, { appkey: 'K', action: 0 });
    expect(p.fullname).toBe('Заявка с сайта №42');
    expect('phone' in p).toBe(false);
    expect(p.comment).toContain('Телефон: +49 30 1234');
    expect('to_number' in p).toBe(false);
  });
  it('ответ ok → insertedId; 422 — без повтора; 500 — один повтор', async () => {
    const payload = buildTopnlabPayload(lead, { appkey: 'K', action: 1 });
    const ok = vi.fn().mockResolvedValue(json(200, { status: 'ok', insertedId: 100500 }));
    await expect(sendTopnlabLead('https://t.test/importClient/', payload, { fetchImpl: ok })).resolves.toEqual({ insertedId: 100500, warnings: 0 });
    expect(JSON.parse(ok.mock.calls[0][1].body)).toMatchObject({ appkey: 'K', action: 1 });

    const bad = vi.fn().mockResolvedValue(json(422, { errors: ['Не указан тип сделки заявки'] }));
    await expect(sendTopnlabLead('https://t.test/', payload, { fetchImpl: bad, sleep: noSleep })).rejects.toThrow('HTTP 422');
    expect(bad).toHaveBeenCalledOnce();

    const down = vi.fn().mockResolvedValue(json(500, {}));
    await expect(sendTopnlabLead('https://t.test/', payload, { fetchImpl: down, sleep: noSleep })).rejects.toThrow('HTTP 500');
    expect(down).toHaveBeenCalledTimes(2);
  });
});

describe('leadProcessorFlags (для политики ПД)', () => {
  it('без настроек — пусто; мессенджеры — только когда им уходят имя и телефон', () => {
    expect(leadProcessorFlags({}, false)).toEqual({});
    expect(leadProcessorFlags({ max_bot_token: 't', max_notify_chat_id: '1' }, true)).toEqual({});
    expect(
      leadProcessorFlags(
        {
          lead_webhook_url: 'https://x',
          topnlab_appkey: 'k',
          topnlab_api_url: 'https://t',
          max_bot_token: 't',
          max_notify_chat_id: '1',
          max_notify_include_pd: '1',
          telegram_notify_include_pd: '1',
        },
        true,
      ),
    ).toEqual({ lead_processor_webhook: '1', lead_processor_topnlab: '1', lead_processor_max: '1', lead_processor_telegram: '1' });
  });

  it('подключённый бот Telegram попадает в политику, даже если сотрудникам ПД не уходят', () => {
    expect(leadProcessorFlags({ telegram_bot_token: 't' }, false)).toEqual({ lead_processor_telegram_bot: '1' });
  });
});
