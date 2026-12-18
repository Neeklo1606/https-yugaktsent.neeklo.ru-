import { useId, useMemo, useState } from 'react';
import { Maximize2, Play, Plus, Search, Send } from 'lucide-react';
import { btnClass } from '@/redesign/lib/button-styles';
import { bestFaqAnswer, faqChipLabel, searchFaq } from '@/redesign/lib/complex-about';
import { cn } from '@/lib/utils';
import { videoEmbed } from '@/redesign/lib/complex-content';

/**
 * Генплан: интерактивный 3D, если застройщик дал ссылку на него, иначе картинка.
 * 3D грузим по нажатию — тяжёлый iframe не должен тормозить страницу.
 */
export function ComplexMasterplan({ name, imageUrl, url3d }: { name: string; imageUrl: string | null; url3d: string | null }) {
  const [show3d, setShow3d] = useState(false);
  if (url3d && (show3d || !imageUrl)) {
    return show3d ? (
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-muted">
        <iframe
          title={`Генплан ЖК «${name}» в 3D`}
          src={url3d}
          className="aspect-[16/10] w-full border-0"
          loading="lazy"
          allow="fullscreen; xr-spatial-tracking"
          referrerPolicy="no-referrer-when-downgrade"
        />
      </div>
    ) : (
      <button
        type="button"
        onClick={() => setShow3d(true)}
        className="flex aspect-[16/10] w-full flex-col items-center justify-center gap-2 rounded-2xl border border-border/70 bg-brand-soft text-[15px] font-semibold text-primary"
      >
        <Maximize2 className="h-6 w-6" aria-hidden />
        Открыть 3D-генплан
      </button>
    );
  }
  if (!imageUrl) return null;
  return (
    <figure className="space-y-2">
      <a
        href={imageUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="group relative block overflow-hidden rounded-2xl border border-border/70 bg-muted"
        aria-label="Открыть генплан крупно"
      >
        <img src={imageUrl} alt={`Генеральный план ЖК «${name}»`} loading="lazy" decoding="async" className="max-h-[560px] w-full object-contain" />
        <span className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-background/90 px-3 py-1.5 text-[12px] font-medium shadow-sm">
          <Maximize2 className="h-3.5 w-3.5" aria-hidden /> Крупно
        </span>
      </a>
      {url3d ? (
        <button type="button" onClick={() => setShow3d(true)} className="text-[13px] font-medium text-primary hover:underline">
          Открыть 3D-генплан
        </button>
      ) : null}
    </figure>
  );
}

/** Видеообзоры: плеер VK / YouTube / Rutube по нажатию, остальное — ссылкой */
export function ComplexVideos({ name, videos }: { name: string; videos: string[] }) {
  const [playing, setPlaying] = useState<number | null>(null);
  const items = videos.map((url) => ({ url, embed: videoEmbed(url) }));
  if (!items.length) return null;
  return (
    <div className={cn('grid gap-4', items.length > 1 && 'md:grid-cols-2')}>
      {items.map((v, i) =>
        v.embed ? (
          <div key={v.url} className="overflow-hidden rounded-2xl border border-border/70 bg-black">
            {playing === i ? (
              <iframe
                title={`Видеообзор ЖК «${name}»${items.length > 1 ? ` — ${i + 1}` : ''}`}
                src={`${v.embed.embedUrl}${v.embed.embedUrl.includes('?') ? '&' : '?'}autoplay=1`}
                className="aspect-video w-full border-0"
                allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <button
                type="button"
                onClick={() => setPlaying(i)}
                className="flex aspect-video w-full flex-col items-center justify-center gap-3 bg-neutral-900 text-white transition-colors hover:bg-neutral-800"
                aria-label={`Смотреть видеообзор ЖК «${name}»`}
              >
                <span className="flex h-16 w-16 items-center justify-center rounded-full border border-white/40">
                  <Play className="ml-1 h-7 w-7 fill-white" aria-hidden />
                </span>
                <span className="text-[14px] font-medium">
                  Видеообзор{items.length > 1 ? ` ${i + 1}` : ''} ·{' '}
                  {v.embed.provider === 'vk' ? 'VK Видео' : v.embed.provider === 'youtube' ? 'YouTube' : 'Rutube'}
                </span>
              </button>
            )}
          </div>
        ) : (
          <a
            key={v.url}
            href={v.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-4 text-[15px] font-medium hover:border-primary/50"
          >
            <Play className="h-5 w-5 text-primary" aria-hidden /> Смотреть видеообзор
          </a>
        ),
      )}
    </div>
  );
}

const FAQ_VISIBLE = 6;
const FAQ_CHIPS = 5;

function FaqRow({ item, open, onToggle, id }: { item: { q: string; a: string }; open: boolean; onToggle: () => void; id: string }) {
  return (
    <li className="border-b border-border/70 last:border-b-0">
      <h3>
        <button
          type="button"
          id={`${id}-q`}
          aria-expanded={open}
          aria-controls={`${id}-a`}
          onClick={onToggle}
          className="group flex w-full items-start justify-between gap-6 py-5 text-left text-[16px] font-medium leading-snug text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40"
        >
          <span>{item.q}</span>
          <Plus
            className={cn(
              'mt-0.5 h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-300 ease-out group-hover:text-primary motion-reduce:transition-none',
              open && 'rotate-45 text-primary',
            )}
            strokeWidth={1.5}
            aria-hidden
          />
        </button>
      </h3>
      {/* Плавное раскрытие: строка сетки 0fr → 1fr, без замера высоты */}
      <div
        id={`${id}-a`}
        role="region"
        aria-labelledby={`${id}-q`}
        className={cn(
          'grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="overflow-hidden" aria-hidden={!open}>
          <p className="max-w-[65ch] pb-5 pr-10 text-[15px] leading-relaxed text-foreground/75">{item.a}</p>
        </div>
      </div>
    </li>
  );
}

/**
 * Частые вопросы: поиск, быстрые ответы чипами и аккордеон с плавным раскрытием.
 * «Ассистент» отвечает только готовыми ответами из этого же списка; не нашёл — предлагает
 * спросить менеджера (заявка на странице) или написать в Telegram.
 */
export function ComplexFaq({
  items,
  onAskManager,
  telegramUrl,
  emptyHint = 'Менеджер ответит по этому комплексу — обычно в течение рабочего дня.',
}: {
  items: { q: string; a: string }[];
  onAskManager?: () => void;
  telegramUrl?: string | null;
  /** Подсказка, когда готового ответа нет */
  emptyHint?: string;
}) {
  const uid = useId();
  const [query, setQuery] = useState('');
  const [openSet, setOpenSet] = useState<Set<number>>(() => new Set());
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);

  const indexed = useMemo(() => items.map((item, index) => ({ ...item, index })), [items]);
  const results = useMemo(() => {
    if (!query.trim()) return indexed;
    const found = searchFaq(items, query);
    return found.map((f) => indexed[items.indexOf(f)]);
  }, [items, indexed, query]);

  const searching = query.trim().length > 0;
  // Прятать меньше трёх вопросов за кнопкой «Ещё» нет смысла — показываем всё сразу
  const collapsible = !searching && results.length - FAQ_VISIBLE >= 3;
  const visible = showAll || !collapsible ? results : results.slice(0, FAQ_VISIBLE);
  const chips = items.slice(0, FAQ_CHIPS).map((x, i) => ({ i, label: faqChipLabel(x.q) }));
  const answer = picked != null ? items[picked] : null;

  const toggle = (i: number) =>
    setOpenSet((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const askButtons = (
    <div className="flex flex-wrap gap-2">
      {onAskManager ? (
        <button type="button" onClick={onAskManager} className={btnClass('primary', { className: 'min-h-11' })}>
          Спросить менеджера
        </button>
      ) : null}
      {telegramUrl ? (
        <a
          href={telegramUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-background px-4 text-[14px] font-medium text-foreground transition-colors hover:border-foreground/30"
        >
          <Send className="h-4 w-4" strokeWidth={1.5} aria-hidden />
          Telegram
        </a>
      ) : null}
    </div>
  );

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-14">
      <div className="min-w-0">
        <label htmlFor={`${uid}-search`} className="sr-only">
          Поиск по вопросам
        </label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          <input
            id={`${uid}-search`}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowAll(false);
            }}
            placeholder="Найти ответ: ипотека, сдача, отделка"
            autoComplete="off"
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              // Enter — раскрываем самый похожий готовый ответ, если он есть
              const best = bestFaqAnswer(items, query);
              if (best) setOpenSet((prev) => new Set(prev).add(items.indexOf(best)));
            }}
            className="h-12 w-full rounded-xl border border-input bg-background pl-10 pr-4 text-[15px] text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-focus/40"
          />
        </div>
        <p className="sr-only" aria-live="polite">
          {searching ? `Найдено вопросов: ${results.length}` : ''}
        </p>

        {results.length ? (
          <ul className="mt-2 border-t border-border/70">
            {visible.map((x) => (
              <FaqRow
                key={x.index}
                id={`${uid}-${x.index}`}
                item={x}
                open={openSet.has(x.index) || (searching && results.length === 1)}
                onToggle={() => toggle(x.index)}
              />
            ))}
          </ul>
        ) : (
          <div className="mt-6 border-t border-border/70 pt-6">
            <p className="text-[16px] font-medium text-foreground">Готового ответа на «{query.trim()}» нет</p>
            <p className="mt-1 text-[14px] text-muted-foreground">{emptyHint}</p>
            <div className="mt-4">{askButtons}</div>
          </div>
        )}

        {results.length > visible.length ? (
          <button type="button" onClick={() => setShowAll(true)} className="mt-4 inline-flex min-h-11 items-center text-[14px] font-medium text-primary hover:underline">
            Ещё вопросы ({results.length - visible.length})
          </button>
        ) : null}
      </div>

      <aside className="lg:sticky lg:top-36 lg:self-start" aria-labelledby={`${uid}-quick`}>
        <h3 id={`${uid}-quick`} className="text-[15px] font-semibold text-foreground">
          Быстрые ответы
        </h3>
        <p className="mt-1 text-[13px] text-muted-foreground">Ответы из этого раздела — нажмите на вопрос.</p>
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Готовые вопросы">
          {chips.map((c) => (
            <button
              key={c.i}
              type="button"
              aria-pressed={picked === c.i}
              onClick={() => setPicked((p) => (p === c.i ? null : c.i))}
              className={cn(
                'inline-flex min-h-10 items-center rounded-full border px-3.5 text-left text-[14px] leading-tight transition-colors',
                picked === c.i
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-background text-foreground hover:border-foreground/40',
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div aria-live="polite">
          {answer ? (
            <div key={picked} className="mt-5 border-l-2 border-primary pl-4 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
              <p className="text-[14px] font-medium text-foreground">{answer.q}</p>
              <p className="mt-2 text-[14px] leading-relaxed text-foreground/75">{answer.a}</p>
            </div>
          ) : null}
        </div>
        {onAskManager || telegramUrl ? (
          <div className="mt-8 border-t border-border/70 pt-5">
            <p className="mb-3 text-[14px] text-foreground">Не нашли ответ?</p>
            {askButtons}
          </div>
        ) : null}
      </aside>
    </div>
  );
}
