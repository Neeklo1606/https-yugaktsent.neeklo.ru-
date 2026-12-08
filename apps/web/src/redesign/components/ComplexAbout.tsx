import { useId, useState } from 'react';
import {
  Baby,
  Building2,
  CalendarCheck,
  Car,
  Footprints,
  LandPlot,
  Mountain,
  School,
  ShieldCheck,
  Star,
  Store,
  Trees,
  Umbrella,
  Waves,
  type LucideIcon,
} from 'lucide-react';
import DOMPurify from 'dompurify';
import { cn } from '@/lib/utils';
import { highlightIcon, splitDescription, type ComplexStat, type HighlightIcon } from '@/redesign/lib/complex-about';

const ICONS: Record<HighlightIcon, LucideIcon> = {
  pool: Waves,
  beach: Umbrella,
  area: LandPlot,
  star: Star,
  calendar: CalendarCheck,
  parking: Car,
  kids: Baby,
  school: School,
  shop: Store,
  park: Trees,
  security: ShieldCheck,
  mountain: Mountain,
  walk: Footprints,
  home: Building2,
};

type Props = {
  stats: ComplexStat[];
  builder?: string | null;
  address?: string | null;
  tagline?: string | null;
  description?: string | null;
  highlights: string[];
};

/**
 * «О комплексе»: ключевые цифры сеткой (крупно — значение, мелко — подпись), короткое описание
 * с «Читать полностью» и преимущества с тонкими иконками. Всё — из данных ЖК, без добавлений.
 */
export default function ComplexAbout({ stats, builder, address, tagline, description, highlights }: Props) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const text = description?.trim() ?? '';
  const isHtml = text.includes('<');
  const { paragraphs, previewCount } = splitDescription(isHtml ? '' : text);
  const plainLong = !isHtml && paragraphs.length > previewCount;
  const htmlLong = isHtml && text.replace(/<[^>]+>/g, '').length > 700;
  const shown = open || !plainLong ? paragraphs : paragraphs.slice(0, previewCount);
  const details = [
    builder ? { label: 'Застройщик', value: builder } : null,
    address ? { label: 'Адрес', value: address } : null,
  ].filter((x): x is { label: string; value: string } => x != null);

  return (
    <div>
      {stats.length ? (
        // Линии между цифрами: у каждой ячейки левая граница, у первой в ряду её срезает overflow-hidden
        <div className="overflow-hidden border-y border-border/80">
          <dl
            className={cn(
              '-ml-px grid grid-cols-2 gap-y-6 py-6',
              stats.length >= 3 && 'sm:grid-cols-3',
              stats.length >= 4 && 'lg:grid-cols-4',
            )}
          >
            {stats.map((s) => (
              <div key={s.key} className="flex min-w-0 flex-col-reverse justify-end gap-2 border-l border-border/80 px-4 sm:px-6">
                <dt className="text-[13px] leading-snug text-muted-foreground">
                  {s.label}
                  {s.sub ? <span className="block text-foreground/70">{s.sub}</span> : null}
                </dt>
                <dd className="flex flex-wrap items-baseline gap-x-1.5 text-[24px] font-semibold leading-none tracking-tight text-foreground tabular-nums sm:text-[32px]">
                  {s.prefix ? <span className="text-[14px] font-normal tracking-normal text-muted-foreground">{s.prefix}</span> : null}
                  <span className="whitespace-nowrap">{s.value}</span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}

      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)] lg:gap-16">
        <div className="min-w-0">
          {tagline ? (
            <p className="max-w-[34ch] text-[20px] font-medium leading-snug tracking-tight text-foreground sm:text-[24px]">{tagline}</p>
          ) : null}
          {text ? (
            <div className={cn(tagline && 'mt-5')}>
              {isHtml ? (
                <div className={cn('relative', htmlLong && !open && 'max-h-[220px] overflow-hidden')}>
                  <div
                    id={`${uid}-desc`}
                    className="prose prose-sm max-w-[65ch] text-[16px] leading-relaxed text-foreground/80"
                    dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(text, { USE_PROFILES: { html: true } }) }}
                  />
                  {htmlLong && !open ? <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-background to-transparent" aria-hidden /> : null}
                </div>
              ) : (
                <div id={`${uid}-desc`} className="max-w-[65ch] space-y-4 text-[16px] leading-[1.7] text-foreground/80">
                  {shown.map((p, i) => (
                    <p key={i} className="whitespace-pre-line">
                      {p}
                    </p>
                  ))}
                </div>
              )}
              {plainLong || htmlLong ? (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`${uid}-desc`}
                  onClick={() => setOpen((v) => !v)}
                  className="mt-4 inline-flex min-h-10 items-center text-[15px] font-medium text-primary underline-offset-4 hover:underline"
                >
                  {open ? 'Свернуть' : 'Читать полностью'}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {details.length ? (
          <dl className="space-y-5 lg:border-l lg:border-border/80 lg:pl-8">
            {details.map((d) => (
              <div key={d.label}>
                <dt className="text-[13px] text-muted-foreground">{d.label}</dt>
                <dd className="mt-1 text-[16px] font-medium leading-snug text-foreground">{d.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>

      {highlights.length ? (
        <ul
          className="mt-12 grid grid-cols-1 gap-x-8 gap-y-6 border-t border-border/80 pt-8 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]"
          aria-label="Преимущества"
        >
          {highlights.map((h, i) => {
            const Icon = ICONS[highlightIcon(h)];
            return (
              <li key={i} className="flex items-start gap-3 sm:flex-col sm:gap-3">
                <Icon className="h-6 w-6 shrink-0 text-primary" strokeWidth={1.25} aria-hidden />
                <span className="text-[15px] leading-snug text-foreground">{h}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
