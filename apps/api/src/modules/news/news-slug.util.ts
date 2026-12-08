/** Адрес страницы новости: латиница из заголовка, без повторов. */

const MAP: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l',
  м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export function slugifyNewsTitle(text: string): string {
  const s = (text ?? '')
    .toLowerCase()
    .replace(/[а-яё]/g, (c) => MAP[c] ?? c)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90)
    .replace(/-+$/g, '');
  return s || 'novost';
}

/** Нормализует введённый вручную адрес; пустой — из заголовка */
export function normalizeNewsSlug(raw: string | null | undefined, title: string): string {
  const typed = (raw ?? '').trim();
  return typed ? slugifyNewsTitle(typed) : slugifyNewsTitle(title);
}

/** base, base-2, base-3 … — первый свободный */
export async function uniqueNewsSlug(base: string, isTaken: (slug: string) => Promise<boolean>): Promise<string> {
  if (!(await isTaken(base))) return base;
  for (let i = 2; i < 200; i += 1) {
    const candidate = `${base}-${i}`;
    if (!(await isTaken(candidate))) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}
