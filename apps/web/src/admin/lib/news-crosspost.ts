/**
 * Кросспостинг новостей в админке: подписи статусов и текст для Дзена.
 * Сама отправка — на сервере (POST /admin/news/:id/crosspost).
 */
import { newsHtmlToPlain } from './news-form';

export type CrosspostChannel = 'telegram' | 'max' | 'vk';
export const CROSSPOST_CHANNELS: CrosspostChannel[] = ['telegram', 'max', 'vk'];

export type ChannelState = { ok: boolean; at: string; error: string | null; sentAt: string | null };
export type CrosspostSummary = Partial<Record<CrosspostChannel, ChannelState>>;

export type CrosspostStatus = {
  telegram: { enabled: boolean; switchOn: boolean; tokenSet: boolean; ownToken: boolean; chatSet: boolean; chatValid: boolean };
  max: { enabled: boolean; switchOn: boolean; tokenSet: boolean; chatSet: boolean; chatValid: boolean };
  vk: { enabled: boolean; switchOn: boolean; tokenSet: boolean; chatSet: boolean; chatValid: boolean };
  rssUrl: string;
  zenRssUrl: string;
  newsSitemapUrl: string;
};

export type CrosspostResult = { status: 'ok' | 'failed' | 'skipped' | 'already'; error?: string; withPhoto?: boolean };

export const CHANNEL_NAMES: Record<CrosspostChannel, string> = { telegram: 'Telegram', max: 'MAX', vk: 'ВКонтакте' };

const fmt = (iso: string) => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Метка у новости в списке: «Telegram ✓ 09.12, 10:05» или «Telegram: ошибка». */
export function channelChip(ch: CrosspostChannel, st: ChannelState | undefined): { text: string; tone: 'ok' | 'error' | 'none'; title: string } {
  const name = CHANNEL_NAMES[ch];
  if (!st) return { text: `${name}: не отправлялась`, tone: 'none', title: '' };
  if (st.ok) return { text: `${name} ✓ ${fmt(st.at)}`, tone: 'ok', title: `Отправлено ${fmt(st.at)}` };
  const before = st.sentAt ? ` (раньше уже отправлялась ${fmt(st.sentAt)})` : '';
  return { text: `${name}: ошибка`, tone: 'error', title: `${st.error ?? 'Не удалось отправить'}${before}` };
}

/** Итог нажатия «Отправить в каналы» одной строкой для уведомления. */
export function crosspostResultText(res: Partial<Record<CrosspostChannel, CrosspostResult>>): { ok: boolean; text: string } {
  const parts: string[] = [];
  let ok = true;
  for (const ch of CROSSPOST_CHANNELS) {
    const r = res[ch];
    if (!r || (r.status === 'skipped' && !r.error)) continue;
    const name = CHANNEL_NAMES[ch];
    if (r.status === 'ok') {
      parts.push(`${name}: отправлено${r.withPhoto === false ? ' (без фото)' : ''}`);
    } else if (r.status === 'already') parts.push(`${name}: уже отправлена`);
    else if (r.status === 'failed') {
      ok = false;
      parts.push(`${name}: ${r.error ?? 'ошибка'}`);
    } else if (r.status === 'skipped') parts.push(`${name}: не подключён`);
  }
  if (!parts.length) return { ok: false, text: 'Ни один канал не подключён — подключите в «Автоматизации новостей»' };
  return { ok, text: parts.join(' · ') };
}

/** Текст для ручной публикации в Дзене: заголовок, текст, ссылка на сайт. */
export function dzenText(row: { title: string; slug: string; body?: string | null; rewrittenText?: string | null }, origin: string): string {
  const text = newsHtmlToPlain(row.body ?? row.rewrittenText ?? '');
  const url = `${origin.replace(/\/+$/, '')}/news/${encodeURIComponent(row.slug)}`;
  return [row.title.trim(), text, `Подробнее на сайте: ${url}`].filter(Boolean).join('\n\n');
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Старые браузеры / нет https: через скрытое поле
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}
