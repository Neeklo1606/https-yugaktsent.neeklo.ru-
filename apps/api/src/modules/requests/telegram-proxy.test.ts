import { afterEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import * as net from 'node:net';
import { makeAiFetch, makeTelegramFetch, openTelegramTunnel } from './telegram-proxy';

describe('telegram proxy', () => {
  afterEach(() => {
    delete process.env.TELEGRAM_PROXY_URL;
    delete process.env.AI_PROXY_URL;
  });

  it('без прокси и для чужих адресов отдаёт запрос обычному fetch', async () => {
    const base = vi.fn(async () => new Response('{}'));
    const f = makeTelegramFetch(base);
    await f('https://api.telegram.org/botX/getMe');
    process.env.TELEGRAM_PROXY_URL = 'http://127.0.0.1:1';
    await f('https://platform-api.max.ru/me');
    expect(base).toHaveBeenCalledTimes(2);
  });

  it('открывает CONNECT-туннель до api.telegram.org:443', async () => {
    let seen = '';
    let serverSock: net.Socket | null = null;
    const proxy = http.createServer();
    proxy.on('connect', (req, sock: net.Socket) => {
      seen = req.url ?? '';
      serverSock = sock;
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    const port = (proxy.address() as net.AddressInfo).port;
    const socket = await openTelegramTunnel(`http://127.0.0.1:${port}`);
    expect(seen).toBe('api.telegram.org:443');
    socket.destroy();
    (serverSock as net.Socket | null)?.destroy();
    await new Promise((r) => proxy.close(r));
  });

  it('ошибка прокси даёт понятную ошибку', async () => {
    const proxy = http.createServer();
    proxy.on('connect', (_req, sock: net.Socket) => sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'));
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    const port = (proxy.address() as net.AddressInfo).port;
    await expect(openTelegramTunnel(`http://127.0.0.1:${port}`)).rejects.toThrow(/CONNECT 403/);
    await new Promise((r) => proxy.close(r));
  });

  it('нейросети: без AI_PROXY_URL и для российских адресов — обычный fetch', async () => {
    const base = vi.fn(async () => new Response('{}'));
    const f = makeAiFetch(base);
    process.env.TELEGRAM_PROXY_URL = 'http://127.0.0.1:1'; // прокси Telegram нейросети не включает
    await f('https://openrouter.ai/api/v1/models');
    process.env.AI_PROXY_URL = 'http://127.0.0.1:1';
    await f('https://llm.api.cloud.yandex.net/foundationModels/v1/completion');
    await f('https://my-proxy.example.com/v1/chat/completions');
    expect(base).toHaveBeenCalledTimes(3);
  });

  it('нейросети: с AI_PROXY_URL запрос идёт туннелем к нужному хосту', async () => {
    let seen = '';
    const proxy = http.createServer();
    proxy.on('connect', (req, sock: net.Socket) => {
      seen = req.url ?? '';
      sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    process.env.AI_PROXY_URL = `http://127.0.0.1:${(proxy.address() as net.AddressInfo).port}`;
    const base = vi.fn(async () => new Response('{}'));
    await expect(makeAiFetch(base)('https://api.anthropic.com/v1/messages')).rejects.toThrow(/CONNECT 403/);
    expect(seen).toBe('api.anthropic.com:443');
    expect(base).not.toHaveBeenCalled();
    await new Promise((r) => proxy.close(r));
  });
});
