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
 */
const TG_HOST = 'api.telegram.org';

export function telegramProxyUrl(): string {
  return process.env.TELEGRAM_PROXY_URL?.trim() ?? '';
}

export function openTelegramTunnel(proxyUrl: string, timeoutMs = 10_000): Promise<Socket> {
  const proxy = new URL(proxyUrl);
  return new Promise<Socket>((resolve, reject) => {
    const headers: Record<string, string> = { Host: `${TG_HOST}:443` };
    if (proxy.username) {
      const cred = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
      headers['Proxy-Authorization'] = `Basic ${Buffer.from(cred).toString('base64')}`;
    }
    const req = http.request({
      host: proxy.hostname,
      port: Number(proxy.port) || 80,
      method: 'CONNECT',
      path: `${TG_HOST}:443`,
      headers,
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Telegram proxy timeout')));
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`Telegram proxy CONNECT ${res.statusCode}`));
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
  if (!proxyUrl) return {};
  const socket = await openTelegramTunnel(proxyUrl);
  // Без agent: только тогда https.request вызывает createConnection (с agent:false Node создаёт свой Agent).
  return {
    agent: undefined,
    createConnection: () => tls.connect({ socket, servername: TG_HOST }),
  };
}

/**
 * fetch для api.telegram.org с учётом прокси; другие адреса и случай без прокси —
 * обычный fetch. Поддерживает то, что нужно Bot API: метод, заголовки, строковое тело, signal.
 */
export function makeTelegramFetch(base: FetchLike = (u, i) => fetch(u, i)): FetchLike {
  return async (url, init) => {
    const u = new URL(String(url));
    if (u.hostname !== TG_HOST || !telegramProxyUrl()) return base(url, init);
    const opts = await telegramRequestOptions();
    const body = typeof init?.body === 'string' ? init.body : undefined;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    if (body != null) headers['content-length'] = String(Buffer.byteLength(body));
    return new Promise<Response>((resolve, reject) => {
      const req = https.request(
        {
          ...opts,
          protocol: 'https:',
          hostname: TG_HOST,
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
      req.setTimeout(15_000, () => req.destroy(new Error('Telegram API timeout')));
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
