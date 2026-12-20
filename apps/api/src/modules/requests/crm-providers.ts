/**
 * Отправка заявок в CRM заказчика: Битрикс24 (входящий вебхук, crm.lead.add) и amoCRM (leads/complex
 * с долгосрочным токеном). Чистые функции без Nest и БД — формат проверяется юнит-тестами.
 *
 * В CRM уходят: имя, телефон, email, комментарий, источник (сайт и тип заявки), объект и ссылка, UTM-метки.
 * Подключение — только настройками в админке («CRM и уведомления»), код под конкретного заказчика не нужен.
 */
import { HttpChannelError, type LeadInfo, type PostJsonOptions, normalizePhoneRu, postJson } from './lead-channels';

export type UtmTags = Partial<Record<'utm_source' | 'utm_medium' | 'utm_campaign' | 'utm_content' | 'utm_term', string>>;

export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

/** UTM из JSON заявки: только известные ключи, строки до 200 символов. */
export function pickUtm(raw: unknown): UtmTags {
  if (!raw || typeof raw !== 'object') return {};
  const out: UtmTags = {};
  for (const k of UTM_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 200);
  }
  return out;
}

export function utmLine(utm: UtmTags): string | null {
  const parts = UTM_KEYS.filter((k) => utm[k]).map((k) => `${k}=${utm[k]}`);
  return parts.length ? `UTM: ${parts.join(', ')}` : null;
}

export const SOURCE_NAME = 'Сайт ugakcent.ru';

/** Текст для поля «комментарий» в CRM: всё, для чего у CRM нет отдельного поля. */
export function crmCommentText(lead: LeadInfo, utm: UtmTags): string {
  return [
    `Заявка с сайта №${lead.id} (${lead.typeLabel})`,
    `Объект: ${lead.objectLabel}`,
    lead.objectUrl || lead.sourceUrl ? `Страница: ${lead.objectUrl || lead.sourceUrl}` : null,
    lead.comment ? `Комментарий клиента: ${lead.comment.slice(0, 2000)}` : null,
    utmLine(utm),
    `Карточка в админке: ${lead.adminUrl}`,
  ]
    .filter((l): l is string => Boolean(l))
    .join('\n');
}

export function leadTitle(lead: LeadInfo): string {
  const obj = lead.objectLabel && lead.objectLabel !== 'Не указан' ? ` — ${lead.objectLabel}` : '';
  return `${lead.typeLabel}${obj} (сайт №${lead.id})`.slice(0, 250);
}

/* ─────────────── Битрикс24: входящий вебхук ─────────────── */

/**
 * Адрес входящего вебхука Битрикс24: https://<портал>/rest/<id пользователя>/<код>/
 * (Разработчикам → Другое → Входящий вебхук, права «CRM»). Метод дописываем сами.
 */
export function parseBitrixWebhook(raw: string): { ok: true; base: string } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    return { ok: false, error: 'Неверный адрес вебхука' };
  }
  if (url.protocol !== 'https:') return { ok: false, error: 'Нужен адрес https://' };
  const m = url.pathname.match(/^\/rest\/(\d+)\/([A-Za-z0-9]+)(?:\/.*)?$/);
  if (!m) return { ok: false, error: 'Адрес должен выглядеть так: https://портал.bitrix24.ru/rest/1/код/' };
  return { ok: true, base: `${url.origin}/rest/${m[1]}/${m[2]}` };
}

export function buildBitrixLeadRequest(base: string, lead: LeadInfo, utm: UtmTags) {
  const phone = normalizePhoneRu(lead.phone);
  const fields: Record<string, unknown> = {
    TITLE: leadTitle(lead),
    NAME: (lead.name?.trim() || 'Без имени').slice(0, 100),
    SOURCE_ID: 'WEB',
    SOURCE_DESCRIPTION: `${SOURCE_NAME}: ${lead.objectUrl || lead.sourceUrl || 'главная'}`.slice(0, 250),
    COMMENTS: crmCommentText(lead, utm),
    OPENED: 'Y',
  };
  if (lead.phone) fields.PHONE = [{ VALUE: phone ? `+${phone}` : lead.phone, VALUE_TYPE: 'WORK' }];
  if (lead.email) fields.EMAIL = [{ VALUE: lead.email, VALUE_TYPE: 'WORK' }];
  for (const k of UTM_KEYS) if (utm[k]) fields[k.toUpperCase()] = utm[k];
  return {
    url: `${base}/crm.lead.add.json`,
    body: { fields, params: { REGISTER_SONET_EVENT: 'Y' } },
  };
}

/** Ответ: {"result": 123} — id лида; {"error": "...", "error_description": "..."} — ошибка. */
export async function sendBitrixLead(
  webhookUrl: string,
  lead: LeadInfo,
  utm: UtmTags,
  opts: Pick<PostJsonOptions, 'fetchImpl' | 'sleep'> = {},
): Promise<{ id: number | null }> {
  const parsed = parseBitrixWebhook(webhookUrl);
  if (!parsed.ok) throw new HttpChannelError(`Битрикс24: ${parsed.error}`);
  const req = buildBitrixLeadRequest(parsed.base, lead, utm);
  let data: unknown;
  try {
    ({ data } = await postJson(req.url, req.body, { retries: 1, retryOnNetworkError: false, ...opts }));
  } catch (e) {
    if (e instanceof HttpChannelError && (e.status === 401 || e.status === 403)) {
      throw new HttpChannelError('Битрикс24: вебхук отклонён — проверьте адрес и права «CRM»', e.status);
    }
    throw e;
  }
  const obj = (data && typeof data === 'object' ? data : {}) as { result?: unknown; error?: unknown; error_description?: unknown };
  if (obj.error) throw new HttpChannelError(`Битрикс24: ${String(obj.error_description || obj.error).slice(0, 150)}`);
  const id = typeof obj.result === 'number' ? obj.result : Number(obj.result);
  if (!Number.isFinite(id)) throw new HttpChannelError('Битрикс24: неожиданный ответ');
  return { id };
}

/* ─────────────── amoCRM: POST /api/v4/leads/complex ─────────────── */

/** Домен аккаунта: «company» → company.amocrm.ru; полный домен (amocrm.ru, amocrm.com, kommo.com) — как есть. */
export function amoBaseUrl(raw: string): { ok: true; base: string } | { ok: false; error: string } {
  let host = String(raw ?? '').trim().toLowerCase();
  host = host.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!host) return { ok: false, error: 'Не указан адрес аккаунта amoCRM' };
  if (/^[a-z0-9-]+$/.test(host)) host = `${host}.amocrm.ru`;
  if (!/^[a-z0-9-]+\.(amocrm\.(ru|com)|kommo\.com)$/.test(host)) {
    return { ok: false, error: 'Адрес аккаунта должен быть вида company.amocrm.ru' };
  }
  return { ok: true, base: `https://${host}` };
}

export function buildAmoComplexBody(lead: LeadInfo, utm: UtmTags, opts: { pipelineId?: number | null } = {}) {
  const phone = normalizePhoneRu(lead.phone);
  const contactFields: Array<Record<string, unknown>> = [];
  if (lead.phone) contactFields.push({ field_code: 'PHONE', values: [{ value: phone ? `+${phone}` : lead.phone, enum_code: 'WORK' }] });
  if (lead.email) contactFields.push({ field_code: 'EMAIL', values: [{ value: lead.email, enum_code: 'WORK' }] });
  return [
    {
      name: leadTitle(lead),
      ...(opts.pipelineId ? { pipeline_id: opts.pipelineId } : {}),
      _embedded: {
        tags: [{ name: 'Сайт' }, ...(utm.utm_source ? [{ name: `utm:${utm.utm_source}`.slice(0, 50) }] : [])],
        contacts: [
          {
            first_name: (lead.name?.trim() || 'Без имени').slice(0, 100),
            ...(contactFields.length ? { custom_fields_values: contactFields } : {}),
          },
        ],
      },
    },
  ];
}

/**
 * amoCRM: сделка + контакт одним запросом (leads/complex), затем примечание с комментарием, объектом и UTM
 * (у complex нет поля для текста). Ошибка примечания не делает заявку «неотправленной» — сделка уже есть.
 */
export async function sendAmoLead(
  account: string,
  token: string,
  lead: LeadInfo,
  utm: UtmTags,
  opts: Pick<PostJsonOptions, 'fetchImpl' | 'sleep'> & { pipelineId?: number | null } = {},
): Promise<{ id: number; noteOk: boolean }> {
  const b = amoBaseUrl(account);
  if (!b.ok) throw new HttpChannelError(`amoCRM: ${b.error}`);
  if (!token.trim()) throw new HttpChannelError('amoCRM: не задан долгосрочный токен');
  const headers = { Authorization: `Bearer ${token.trim()}` };
  let data: unknown;
  try {
    ({ data } = await postJson(`${b.base}/api/v4/leads/complex`, buildAmoComplexBody(lead, utm, opts), {
      headers,
      retries: 1,
      retryOnNetworkError: false,
      ...opts,
    }));
  } catch (e) {
    if (e instanceof HttpChannelError && e.status === 401) {
      throw new HttpChannelError('amoCRM: токен не подходит или истёк — выпустите новый долгосрочный токен', 401);
    }
    if (e instanceof HttpChannelError && e.status === 400) {
      throw new HttpChannelError('amoCRM: данные не приняты (проверьте номер воронки)', 400);
    }
    throw e;
  }
  const first = Array.isArray(data) ? (data[0] as { id?: unknown }) : null;
  const id = typeof first?.id === 'number' ? first.id : NaN;
  if (!Number.isFinite(id)) throw new HttpChannelError('amoCRM: неожиданный ответ');
  let noteOk = true;
  try {
    await postJson(
      `${b.base}/api/v4/leads/${id}/notes`,
      [{ note_type: 'common', params: { text: crmCommentText(lead, utm) } }],
      { headers, retries: 0, ...opts },
    );
  } catch {
    noteOk = false;
  }
  return { id, noteOk };
}

/* ─────────────── Человеческие тексты ошибок ─────────────── */

/** Причина неудачи понятными словами для журнала в админке (без ПД). */
export function humanDeliveryError(raw: string | null | undefined): string {
  const s = String(raw ?? '').trim();
  if (!s) return 'Неизвестная ошибка';
  if (/timeout/i.test(s)) return 'Нет ответа за 5 секунд. Проверьте, пришла ли заявка, и повторите';
  if (/HTTP 401|HTTP 403/.test(s)) return 'Доступ запрещён — проверьте ключ или токен';
  if (/HTTP 404/.test(s)) return 'Адрес не найден — проверьте ссылку подключения';
  if (/HTTP 429/.test(s)) return 'CRM ограничила частоту запросов — повторите через минуту';
  if (/HTTP 5\d\d/.test(s)) return 'CRM временно недоступна — повторите позже';
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|недоступен/i.test(s)) return 'Нет связи с CRM — проверьте адрес';
  return s.slice(0, 200);
}
