import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils';
import LeadForm from '@/shared/components/LeadForm';
import { useDefaultRegionId } from '@/redesign/hooks/useDefaultRegionId';
import { useHomeBlocks } from '@/redesign/hooks/useHomeBlocks';
import { buildCatalogFilterUrl } from '@/redesign/lib/catalog-filter-links';
import { mapApiBlockListRowToResidentialComplex, type ApiBlockListRow } from '@/redesign/lib/blocks-from-api';
import { completionQuarterPassed, complexMinPrice, complexPopularCompletionLine } from '@/redesign/lib/card-visual';
import { formatPriceFrom } from '@/redesign/lib/display-price';
import { imageSrcSet, proxiedImageUrl } from '@/redesign/lib/image-media';
import { prefersReducedMotion } from '@/redesign/lib/map-sidebar-scroll-utils';
import { prefetchHandlers } from '@/shared/lib/route-prefetch';
import { typo } from '@/shared/lib/typography';
import {
  CITY_QUIZ_QUESTIONS,
  pickQuizComplexes,
  quizSummary,
  recommendCity,
  type QuizAnswers,
  type QuizCity,
} from '@/redesign/components/home/CityQuizLogic';

const QUESTIONS = CITY_QUIZ_QUESTIONS.length;

/** «Все новостройки Анапы» */
const CITY_GENITIVE: Record<QuizCity, string> = {
  Анапа: 'Анапы',
  Новороссийск: 'Новороссийска',
  Краснодар: 'Краснодара',
  Майкоп: 'Майкопа',
};

/** «Пришлём подборку по Анапе» */
const CITY_DATIVE: Record<QuizCity, string> = {
  Анапа: 'Анапе',
  Новороссийск: 'Новороссийску',
  Краснодар: 'Краснодару',
  Майкоп: 'Майкопу',
};

/** Пауза после выбора ответа: видно, что ответ принят, затем следующий вопрос */
const ADVANCE_DELAY_MS = 220;

type Direction = 'forward' | 'back';

/** Компактная карточка ЖК в итоге квиза: фото, название, цена «от», срок сдачи. Ведёт на страницу ЖК. */
function QuizComplexCard({ row, index }: { row: ApiBlockListRow; index: number }) {
  const complex = useMemo(() => mapApiBlockListRowToResidentialComplex(row), [row]);
  const [imgOk, setImgOk] = useState(true);
  const cover = row.images?.[0]?.url ?? '';
  const minPrice = complexMinPrice(complex) ?? row.listingPriceMin ?? null;
  const completion = complexPopularCompletionLine(complex);
  const completionText = completion && !completionQuarterPassed(completion) ? `Сдача ${completion}` : '';

  return (
    <li
      className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:fill-mode-both motion-safe:duration-500"
      style={{ animationDelay: `${120 + index * 70}ms` }}
    >
      <Link
        to={`/complex/${row.slug}`}
        {...prefetchHandlers('/complex/')}
        className="group flex items-center gap-4 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-4 sm:block"
      >
        <div className="relative aspect-[4/3] w-28 shrink-0 overflow-hidden rounded-lg bg-surface-soft sm:aspect-[3/2] sm:w-full">
          {cover && imgOk ? (
            <img
              src={proxiedImageUrl(cover, 480) ?? cover}
              srcSet={imageSrcSet(cover)}
              sizes="(min-width: 640px) 260px, 112px"
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setImgOk(false)}
              className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04]"
            />
          ) : null}
        </div>
        <div className="min-w-0 sm:mt-3">
          <p className="truncate text-[16px] font-semibold leading-snug transition-colors group-hover:text-primary">
            {row.name}
          </p>
          {minPrice != null ? (
            <p className="mt-0.5 text-[15px] tabular-nums text-foreground">{formatPriceFrom(minPrice)}</p>
          ) : null}
          {completionText ? <p className="mt-0.5 truncate text-[13px] text-muted-foreground">{completionText}</p> : null}
        </div>
      </Link>
    </li>
  );
}

/**
 * Квиз на главной: четыре коротких вопроса → город юга под семью и бюджет →
 * 2–3 ЖК этого города из каталога и короткая форма. Ответы уходят в комментарий заявки.
 */
const CityQuiz = () => {
  const uid = useId();
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<QuizAnswers>({});
  const [direction, setDirection] = useState<Direction>('forward');
  const [pending, setPending] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const interacted = useRef(false);
  const questionRef = useRef<HTMLHeadingElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const { rows: regions } = useDefaultRegionId();
  // Тот же кэш, что у «Популярных ЖК» на главной: лишнего запроса нет
  const blocks = useHomeBlocks({ allRegions: true });

  const question = CITY_QUIZ_QUESTIONS[step];
  const done = step >= QUESTIONS;
  const rec = useMemo(() => (done ? recommendCity(answers) : null), [done, answers]);

  const picks = useMemo(
    () => (rec ? pickQuizComplexes(blocks.data?.data ?? [], rec.city, answers, 3) : []),
    [rec, blocks.data, answers],
  );

  const catalogHref = useMemo(() => {
    if (!rec) return '/catalog';
    const region = regions?.find((r) => r.name?.trim().toLowerCase() === rec.city.toLowerCase());
    return region ? buildCatalogFilterUrl(region.id) : '/catalog';
  }, [rec, regions]);

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  // После перехода фокус на новый вопрос или итог — для клавиатуры и экранного диктора.
  // Итог выше экрана (телефон) — прокручиваем к нему.
  useEffect(() => {
    if (!interacted.current) return;
    if (done) {
      const el = resultRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const top = el.getBoundingClientRect().top;
      if (top < 64 || top > window.innerHeight * 0.6) {
        el.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      }
    } else {
      questionRef.current?.focus({ preventScroll: true });
    }
  }, [step, done]);

  const choose = (value: string) => {
    if (!question || pending) return;
    interacted.current = true;
    setAnswers((prev) => ({ ...prev, [question.id]: value }));
    setPending(value);
    const go = () => {
      setPending(null);
      setDirection('forward');
      setStep((s) => s + 1);
    };
    if (prefersReducedMotion()) go();
    else timer.current = window.setTimeout(go, ADVANCE_DELAY_MS);
  };

  const back = () => {
    if (pending) return;
    interacted.current = true;
    setDirection('back');
    setStep((s) => Math.max(0, s - 1));
  };

  const restart = () => {
    interacted.current = true;
    setDirection('back');
    setAnswers({});
    setStep(0);
  };

  const titleId = `${uid}-title`;
  const questionId = `${uid}-q`;
  const shownNames = picks.map((p) => p.name).join(', ');

  return (
    <section className="container-page py-6 lg:py-10" aria-labelledby={titleId}>
      <div className="rounded-sheet border border-border bg-card px-5 py-7 sm:px-8 sm:py-9 lg:px-12 lg:py-12">
        <div className={cn('grid gap-7', !done && 'lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16')}>
          <div className={cn(done && 'flex flex-wrap items-start justify-between gap-x-6 gap-y-2')}>
            <div>
              <h2 id={titleId} className="text-title">
                {typo('Не определились с городом?')}
              </h2>
              <p className="mt-2 max-w-[400px] text-[15px] leading-relaxed text-muted-foreground">
                {typo('Ответьте на четыре вопроса: подскажем город и покажем новостройки в нём.')}
              </p>
            </div>
            {done ? (
              <button
                type="button"
                onClick={restart}
                className="-ml-2 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <RotateCcw className="h-4 w-4" aria-hidden />
                Пройти заново
              </button>
            ) : null}
          </div>

          {question ? (
            <div>
              <div className="flex min-h-[40px] items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex gap-1" aria-hidden>
                    {CITY_QUIZ_QUESTIONS.map((q, i) => (
                      <span
                        key={q.id}
                        className={cn(
                          'h-1 w-6 rounded-full transition-colors duration-300 sm:w-8',
                          i <= step ? 'bg-primary' : 'bg-border',
                        )}
                      />
                    ))}
                  </div>
                  <p className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
                    Вопрос {step + 1} из {QUESTIONS}
                  </p>
                </div>
                {step > 0 ? (
                  <button
                    type="button"
                    onClick={back}
                    className="-mr-2 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden />
                    Назад
                  </button>
                ) : null}
              </div>

              <div
                key={step}
                className={cn(
                  'mt-5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300',
                  direction === 'forward' ? 'motion-safe:slide-in-from-right-3' : 'motion-safe:slide-in-from-left-3',
                )}
              >
                <h3 id={questionId} ref={questionRef} tabIndex={-1} className="text-xl font-semibold leading-snug outline-none">
                  {question.title}
                </h3>
                <div
                  role="group"
                  aria-labelledby={questionId}
                  className={cn(
                    'mt-4 grid grid-cols-1 gap-2.5',
                    question.options.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2',
                  )}
                >
                  {question.options.map((o) => {
                    const active = (pending ?? answers[question.id]) === o.value;
                    return (
                      <button
                        key={o.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => choose(o.value)}
                        className={cn(
                          'flex min-h-[56px] items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left text-[15px] font-medium leading-snug transition-[border-color,background-color,transform] duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2',
                          active
                            ? 'border-primary bg-primary/[0.06] text-foreground'
                            : 'border-border bg-background text-foreground hover:border-foreground/30',
                        )}
                      >
                        {o.label}
                        <span
                          aria-hidden
                          className={cn(
                            'grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors duration-150',
                            active ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
                          )}
                        >
                          {active ? <Check className="h-3 w-3" strokeWidth={3} /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {rec ? (
          <div className="mt-8 border-t border-border pt-8 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-500 lg:mt-10 lg:pt-10">
            <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-14">
              <div>
                <h3 ref={resultRef} tabIndex={-1} className="scroll-mt-24 text-2xl font-semibold leading-tight tracking-tight outline-none sm:text-[28px]">
                  Вам подойдёт {rec.city}
                </h3>
                <p className="mt-2 max-w-[560px] text-[15px] leading-relaxed text-muted-foreground">{typo(rec.reason)}</p>

                {blocks.isPending ? (
                  <ul className="mt-6 grid gap-4 sm:grid-cols-3" aria-hidden>
                    {[0, 1, 2].map((i) => (
                      <li key={i} className="flex items-center gap-4 sm:block">
                        <div className="aspect-[4/3] w-28 shrink-0 animate-pulse rounded-lg bg-muted sm:aspect-[3/2] sm:w-full" />
                        <div className="h-10 flex-1 animate-pulse rounded bg-muted sm:mt-3" />
                      </li>
                    ))}
                  </ul>
                ) : picks.length > 0 ? (
                  <ul
                    className={cn(
                      'mt-6 grid gap-4 sm:gap-5',
                      picks.length === 1 ? 'sm:max-w-[300px]' : picks.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3',
                    )}
                    aria-label={`Новостройки: ${rec.city}`}
                  >
                    {picks.map((row, i) => (
                      <QuizComplexCard key={row.id} row={row} index={i} />
                    ))}
                  </ul>
                ) : null}

                <Link
                  to={catalogHref}
                  className="group mt-6 inline-flex min-h-[44px] items-center gap-2 text-[15px] font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  Все новостройки {CITY_GENITIVE[rec.city]}
                  <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden />
                </Link>
              </div>

              <div className="rounded-card bg-surface-soft p-5 sm:p-6">
                <p className="text-lg font-semibold leading-snug">Пришлём подборку по {CITY_DATIVE[rec.city]}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {typo('Менеджер перезвонит и расскажет о районах и ценах.')}
                </p>
                <LeadForm
                  embedded
                  hideComment
                  title=""
                  className="mt-5"
                  source="Квиз: подбор города"
                  requestType="SELECTION"
                  contextFooter={[`Квиз: ${quizSummary(answers, rec)}`, shownNames ? `Показали ЖК: ${shownNames}` : '']
                    .filter(Boolean)
                    .join('\n')}
                  submitLabel="Получить подборку"
                />
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
};

export default CityQuiz;
