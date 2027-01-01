import * as http from 'node:http';
import * as https from 'node:https';
import * as tls from 'node:tls';
import type { Socket } from 'node:net';
import type { FetchLike } from './lead-channels';

/**
 * Доступ к api.telegram.org с сервера в РФ: прямое соединение закрыто,
 * поэтому при заданном TELEGRAM_PROXY_URL (http://[user:pass@]host:port)
 * запросы идут HTTP CONNECT-туннелем через этот прокси. Только к Telegram —
 * остальные внешние сервисы (MAX, CRM, вебхуки) ходят напрямую.
 * Тот же туннель использует makeAiFetch для зарубежных нейросетей (AI_PROXY_URL).
 */
const TG_HOST = 'api.telegram.org';

export function telegramProxyUrl(): string {
  return process.env.TELEGRAM_PROXY_URL?.trim() ?? '';
}

export function openTelegramTunnel(proxyUrl: string, timeoutMs = 10_000, host = TG_HOST): Promise<Socket> {
  const proxy = new URL(proxyUrl);
  return new Promise<Socket>((resolve, reject) => {
    const headers: Record<string, string> = { Host: `${host}:443` };
    if (proxy.username) {
      const cred = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
      headers['Proxy-Authorization'] = `Basic ${Buffer.from(cred).toString('base64')}`;
    }
    const req = http.request({
      host: proxy.hostname,
      port: Number(proxy.port) || 80,
      method: 'CONNECT',
      path: `${host}:443`,
      headers,
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Proxy timeout')));
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`${host === TG_HOST ? 'Telegram' : host} proxy CONNECT ${res.statusCode}`));
        return;
      }
      resolve(socket);
    });
    req.on('error', reject);
    req.end();
  });
}

/** Опции https.request для работы через туннель (пусто, если прокси не задан). */
export async function telegramRequestOptions(): Promise<https.RequestOptions> {
  const proxyUrl = telegramProxyUrl();
  return proxyUrl ? tunnelOptions(proxyUrl, TG_HOST) : {};
}

async function tunnelOptions(proxyUrl: string, host: string): Promise<https.RequestOptions> {
  const socket = await openTelegramTunnel(proxyUrl, 10_000, host);
  // Без agent: только тогда https.request вызывает createConnection (с agent:false Node создаёт свой Agent).
  return {
    agent: undefined,
    createConnection: () => tls.connect({ socket, servername: host }),
  };
}

/** Зарубежные нейросети, которые отвечают серверу в РФ 403. YandexGPT, GigaChat и свой baseUrl идут напрямую. */
const AI_HOSTS = new Set(['openrouter.ai', 'api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com']);

export function aiProxyUrl(): string {
  return process.env.AI_PROXY_URL?.trim() ?? '';
}

/**
 * fetch через HTTP CONNECT-прокси только для перечисленных хостов; остальные адреса и случай без прокси —
 * обычный fetch. Поддерживает то, что нужно API: метод, заголовки, строковое тело, signal.
 */
function makeProxiedFetch(
  hosts: Set<string>,
  proxyUrlOf: () => string,
  base: FetchLike,
  idleTimeoutMs: number,
): FetchLike {
  return async (url, init) => {
    const u = new URL(String(url));
    const proxyUrl = proxyUrlOf();
    if (u.protocol !== 'https:' || !hosts.has(u.hostname) || !proxyUrl) return base(url, init);
    const opts = await tunnelOptions(proxyUrl, u.hostname);
    const body = typeof init?.body === 'string' ? init.body : undefined;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    if (body != null) headers['content-length'] = String(Buffer.byteLength(body));
    return new Promise<Response>((resolve, reject) => {
      const req = https.request(
        {
          ...opts,
          protocol: 'https:',
          hostname: u.hostname,
          path: `${u.pathname}${u.search}`,
          method: init?.method ?? 'GET',
          headers,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () =>
            resolve(
              new Response(Buffer.concat(chunks), {
                status: res.statusCode ?? 500,
                headers: { 'content-type': String(res.headers['content-type'] ?? 'application/json') },
              }),
            ),
          );
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.setTimeout(idleTimeoutMs, () => req.destroy(new Error('API timeout')));
      const signal = init?.signal;
      if (signal) {
        if (signal.aborted) req.destroy(new Error('aborted'));
        else signal.addEventListener('abort', () => req.destroy(new Error('aborted')), { once: true });
      }
      if (body != null) req.write(body);
      req.end();
    });
  };
}

/** fetch для api.telegram.org с учётом TELEGRAM_PROXY_URL. */
export function makeTelegramFetch(base: FetchLike = (u, i) => fetch(u, i)): FetchLike {
  return makeProxiedFetch(new Set([TG_HOST]), telegramProxyUrl, base, 15_000);
}

/**
 * fetch для зарубежных нейросетей с учётом AI_PROXY_URL (включается отдельно от Telegram).
 * Общий таймаут задаёт вызывающий через signal; здесь — только предел молчания соединения.
 */
export function makeAiFetch(base: FetchLike = (u, i) => fetch(u, i)): FetchLike {
  return makeProxiedFetch(AI_HOSTS, aiProxyUrl, base, 180_000);
}
