/**
 * Каналы дублирования заявок (CRM-вебхук, Telegram, MAX, TopnLab): чистые функции без Nest и БД,
 * чтобы формат и отказоустойчивость проверялись юнит-тестами.
 *
 * Правила для всех каналов:
 * - канал выключен, пока в «Ключах и подключениях» не заданы его ключи;
 * - ошибка одного канала не мешает остальным и никогда не ломает сохранение заявки;
 * - таймаут запроса 5 с, повторов не больше 2, с паузой;
 * - в лог — только номер заявки, канал и код ответа, без имени/телефона.
 */

export type ChannelResult = 'skipped' | 'ok' | 'failed';

export interface LeadChannel {
  name: string;
  enabled: () => boolean | Promise<boolean>;
  send: () => Promise<void>;
}

type WarnLogger = { warn: (msg: string) => void };

/** Запускает включённые каналы параллельно; падение одного не влияет на другие. */
export async function runLeadChannels(
  requestId: number,
  channels: LeadChannel[],
  logger: WarnLogger,
  /** Для журнала отправок: вызывается по каждому включённому каналу (ошибка — уже без ПД). */
  onResult?: (channel: string, result: Exclude<ChannelResult, 'skipped'>, error?: string) => void,
): Promise<Record<string, ChannelResult>> {
  const entries = await Promise.all(
    channels.map(async (ch): Promise<[string, ChannelResult]> => {
      try {
        if (!(await ch.enabled())) return [ch.name, 'skipped'];
        await ch.send();
        onResult?.(ch.name, 'ok');
        return [ch.name, 'ok'];
      } catch (e) {
        const err = safeError(e);
        logger.warn(`Lead channel ${ch.name} failed for request ${requestId}: ${err}`);
        onResult?.(ch.name, 'failed', err);
        return [ch.name, 'failed'];
      }
    }),
  );
  return Object.fromEntries(entries);
}

/** Сообщение об ошибке без тела ответа и без URL с параметрами — коротко и без ПД. */
export function safeError(e: unknown): string {
  if (e instanceof HttpChannelError) return e.message;
  if (e instanceof Error) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'timeout';
    // Код причины («fetch failed» → ECONNREFUSED) нужен повтору: по нему видно, ушёл ли запрос
    const code = (e.cause as { code?: unknown } | undefined)?.code;
    return e.name + (e.message ? `: ${e.message.slice(0, 120)}` : '') + (typeof code === 'string' ? ` (${code})` : '');
  }
  return 'unknown error';
}

export class HttpChannelError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'HttpChannelError';
  }
}

export type FetchLike = (url: string | URL, init?: RequestInit) => Promise<Response>;

export interface PostJsonOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Сколько раз повторить после первой попытки (0–2). */
  retries?: number;
  /** Повторять ли при сетевой ошибке/таймауте (для неидемпотентных методов — нет: заявка задвоится). */
  retryOnNetworkError?: boolean;
  backoffMs?: number[];
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** POST JSON c таймаутом и ограниченными повторами на 429/5xx. Возвращает разобранный JSON (или null). */
export async function postJson(url: string | URL, body: unknown, opts: PostJsonOptions = {}): Promise<{ status: number; data: unknown }> {
  const {
    headers = {},
    timeoutMs = 5000,
    retries = 0,
    retryOnNetworkError = false,
    backoffMs = [1000, 3000],
    fetchImpl = fetch as FetchLike,
    sleep = defaultSleep,
  } = opts;
  const maxAttempts = 1 + Math.min(Math.max(retries, 0), 2);
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'YugAktsent-Leads/1.0', ...headers },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      lastErr = e;
      if (retryOnNetworkError && attempt < maxAttempts) {
        await sleep(backoffMs[attempt - 1] ?? 3000);
        continue;
      }
      throw e;
    }
    if (res.ok) {
      const text = await res.text().catch(() => '');
      let data: unknown = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      return { status: res.status, data };
    }
    lastErr = new HttpChannelError(`HTTP ${res.status}`, res.status);
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < maxAttempts) {
      await sleep(backoffMs[attempt - 1] ?? 3000);
      continue;
    }
    throw lastErr;
  }
  throw lastErr;
}

/* ─────────────── Общее для текстов уведомлений ─────────────── */

export interface LeadInfo {
  id: number;
  name: string | null;
  phone: string | null;
  email?: string | null;
  comment: string | null;
  typeLabel: string;
  objectLabel: string;
  objectUrl: string | null;
  sourceUrl: string | null;
  adminUrl: string;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* ─────────────── MAX (dev.max.ru/docs-api) ─────────────── */

/** Текст в MAX — до 4000 символов (POST /messages). */
export const MAX_TEXT_LIMIT = 4000;

/**
 * Базовый адрес Bot API MAX. Документация рекомендует platform-api2.max.ru, но его сертификат выпущен
 * НУЦ Минцифры (Russian Trusted Root CA), которому Node.js по умолчанию не доверяет. Поэтому по умолчанию —
 * platform-api.max.ru (публичный сертификат); переключение — переменной MAX_API_BASE после установки
 * сертификата Минцифры через NODE_EXTRA_CA_CERTS.
 */
export function maxApiBase(): string {
  return (process.env.MAX_API_BASE?.trim() || 'https://platform-api.max.ru').replace(/\/+$/, '');
}

export function buildMaxText(lead: LeadInfo, includePd: boolean): string {
  const pd = includePd
    ? [
        `<b>Имя:</b> ${escapeHtml(lead.name || '—')}`,
        `<b>Телефон:</b> ${escapeHtml(lead.phone || '—')}`,
        lead.comment ? `<b>Комментарий:</b> ${escapeHtml(lead.comment.slice(0, 1000))}` : null,
      ]
    : [`<b>Заявка №${lead.id}</b> — контакты в админке`];
  const lines = [
    '<b>Новая заявка с сайта «Южный акцент»</b>',
    '',
    ...pd,
    `<b>Тип заявки:</b> ${escapeHtml(lead.typeLabel)}`,
    `<b>Объект:</b> ${escapeHtml(lead.objectLabel)}`,
    lead.objectUrl ? `<b>Ссылка:</b> ${escapeHtml(lead.objectUrl)}` : null,
    `<b>Открыть:</b> ${escapeHtml(lead.adminUrl)}`,
  ].filter((l): l is string => l != null);
  const text = lines.join('\n');
  return text.length > MAX_TEXT_LIMIT ? `${text.slice(0, MAX_TEXT_LIMIT - 1)}…` : text;
}

/** Тело и адрес запроса POST /messages?chat_id=… (токен — в заголовке Authorization, не в query). */
export function buildMaxRequest(base: string, token: string, chatId: string, text: string) {
  const url = new URL(`${base}/messages`);
  url.searchParams.set('chat_id', chatId);
  url.searchParams.set('disable_link_preview', 'true');
  return {
    url,
    headers: { Authorization: token },
    body: { text, format: 'html' as const, notify: true },
  };
}

export async function sendMaxMessage(
  token: string,
  chatId: string,
  text: string,
  opts: Pick<PostJsonOptions, 'fetchImpl' | 'sleep'> & { base?: string } = {},
): Promise<void> {
  const req = buildMaxRequest(opts.base ?? maxApiBase(), token, chatId, text);
  // Уведомление идемпотентно по смыслу (дубль сообщения не страшен) — повторяем и при сетевой ошибке
  await postJson(req.url, req.body, { headers: req.headers, retries: 2, retryOnNetworkError: true, ...opts });
}

/* ─────────────── TopnLab: API колл-центра, метод importClient ─────────────── */

/** Телефон для TopnLab: 11 цифр, начиная с 7. Иначе null (номер тогда уходит в комментарий). */
export function normalizePhoneRu(raw?: string | null): string | null {
  const d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 11 && (d.startsWith('7') || d.startsWith('8'))) return `7${d.slice(1)}`;
  if (d.length === 10 && d.startsWith('9')) return `7${d}`;
  return null;
}

export const TOPNLAB_COMMENT_LIMIT = 500;

export interface TopnlabOptions {
  appkey: string;
  /** 1 — продажа, 0 — аренда. */
  action: 0 | 1;
  toNumber?: string | null;
}

export function buildTopnlabPayload(lead: LeadInfo, opts: TopnlabOptions) {
  const phone = normalizePhoneRu(lead.phone);
  const parts = [
    `Заявка с сайта №${lead.id}`,
    `Тип: ${lead.typeLabel}`,
    `Объект: ${lead.objectLabel}`,
    lead.objectUrl || lead.sourceUrl ? `Страница: ${lead.objectUrl || lead.sourceUrl}` : null,
    !phone && lead.phone ? `Телефон: ${lead.phone}` : null,
    lead.email ? `Email: ${lead.email}` : null,
    lead.comment ? `Комментарий: ${lead.comment}` : null,
  ].filter((p): p is string => Boolean(p));
  let comment = parts.join('. ');
  if (comment.length > TOPNLAB_COMMENT_LIMIT) comment = `${comment.slice(0, TOPNLAB_COMMENT_LIMIT - 1)}…`;
  const toNumber = normalizePhoneRu(opts.toNumber) ?? (opts.toNumber?.trim() || null);
  return {
    appkey: opts.appkey,
    fullname: (lead.name?.trim() || `Заявка с сайта №${lead.id}`).slice(0, 200),
    ...(phone ? { phone } : {}),
    action: opts.action,
    object_type: 'flat' as const,
    comment,
    ...(toNumber ? { to_number: toNumber } : {}),
  };
}

/**
 * Ответ importClient: 200 {"status":"ok","insertedId":…}; 200 с errors — принято с предупреждениями;
 * 422 — неверные данные; прочее — повторить позже. Метод неидемпотентен: повторяем только на 429/5xx,
 * не на таймаут (иначе заявка может задвоиться в CRM).
 */
export async function sendTopnlabLead(
  apiUrl: string | URL,
  payload: ReturnType<typeof buildTopnlabPayload>,
  opts: Pick<PostJsonOptions, 'fetchImpl' | 'sleep'> = {},
): Promise<{ insertedId: number | null; warnings: number }> {
  const { data } = await postJson(apiUrl, payload, { retries: 1, retryOnNetworkError: false, ...opts });
  const obj = (data && typeof data === 'object' ? data : {}) as { status?: unknown; insertedId?: unknown; errors?: unknown };
  const warnings = Array.isArray(obj.errors) ? obj.errors.length : 0;
  if (obj.status !== 'ok' && warnings === 0) throw new HttpChannelError('TopnLab: неожиданный ответ');
  return { insertedId: typeof obj.insertedId === 'number' ? obj.insertedId : null, warnings };
}
