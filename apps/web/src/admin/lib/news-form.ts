/**
 * Форма новости в админке: редактор пишет обычный текст, сайт хранит HTML.
 * Абзацы — через пустую строку, ссылки https://… становятся кликабельными.
 */

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const linkify = (escaped: string) =>
  escaped.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)»"]/g, (url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);

export function plainToNewsHtml(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${linkify(escapeHtml(p)).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

export function newsHtmlToPlain(html: string | null | undefined): string {
  if (!html) return '';
  if (!/<[a-z][^>]*>/i.test(html)) return html.trim();
  return html
    .replace(/\r\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|blockquote)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Подсказка под SEO-полем: сколько символов и укладывается ли в выдачу */
export function seoLengthHint(kind: 'title' | 'description', value: string, fallback: string): { text: string; warn: boolean } {
  const v = value.trim();
  if (!v) {
    return {
      text: kind === 'title' ? `Пусто — в поиске будет заголовок новости («${fallback.slice(0, 60)}»)` : 'Пусто — поисковик возьмёт начало текста новости',
      warn: false,
    };
  }
  const n = v.length;
  if (kind === 'title') return { text: `${n} симв. ${n > 60 ? '— длинновато, поисковик обрежет после ~60' : '— хорошо'}`, warn: n > 60 };
  if (n < 70) return { text: `${n} симв. — коротковато, лучше 120–160`, warn: true };
  return { text: `${n} симв. ${n > 160 ? '— длинновато, поисковик обрежет после ~160' : '— хорошо'}`, warn: n > 160 };
}

export type NewsStatusView = { label: string; tone: 'live' | 'draft' | 'error' };

export function newsStatusView(row: { isPublished: boolean; workflowStatus?: string | null }): NewsStatusView {
  if (row.isPublished) return { label: 'На сайте', tone: 'live' };
  if (row.workflowStatus === 'ERROR') return { label: 'Ошибка', tone: 'error' };
  return { label: 'Черновик', tone: 'draft' };
}
