/**
 * Ответ нейросети в старом режиме «Переписать» (обычный текст) → заголовок и HTML для сайта.
 * Раньше первая строка становилась заголовком и при этом оставалась в тексте (заголовок дважды),
 * а переносы строк терялись: сайт показывает body как HTML.
 */
import { escapeHtml, plainToSafeHtml } from './news-crosspost.util';

export function rewriteToHtml(
  aiText: string,
  fallbackTitle: string,
  sourceUrl?: string | null,
  sourceName?: string | null,
): { title: string; html: string } {
  const lines = aiText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').replace(/\*\*(.+?)\*\*/g, '$1'));
  const firstIdx = lines.findIndex((l) => l.trim());
  let title = fallbackTitle;
  let rest = lines;
  if (firstIdx >= 0) {
    const first = lines[firstIdx].trim();
    const remaining = lines.slice(firstIdx + 1).join('\n').trim();
    // Первая строка — заголовок, только если она короткая и после неё есть текст
    if (first.length <= 200 && remaining.length > 0 && !/[.!?…]$/.test(first.replace(/[»"]$/, ''))) {
      title = first.replace(/^(заголовок|title)\s*:\s*/i, '');
      rest = lines.slice(firstIdx + 1);
    }
  }
  let html = plainToSafeHtml(rest.join('\n').trim());
  if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
    let name = (sourceName ?? '').trim();
    if (!name || /^(rss|telegram)$/i.test(name)) {
      try {
        name = new URL(sourceUrl).hostname.replace(/^www\./, '');
      } catch {
        name = 'первоисточник';
      }
    }
    html += `\n<p>Источник: <a href="${escapeHtml(sourceUrl)}" target="_blank" rel="nofollow noopener noreferrer">${escapeHtml(name)}</a></p>`;
  }
  return { title: title.slice(0, 250), html };
}
