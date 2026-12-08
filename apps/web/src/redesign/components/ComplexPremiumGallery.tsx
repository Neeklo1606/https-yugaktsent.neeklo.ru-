import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { ChevronLeft, ChevronRight, Maximize2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import StableMediaFrame from '@/redesign/components/StableMediaFrame';
import { useAdaptiveCoverPosition } from '@/redesign/hooks/useAdaptiveCoverPosition';
import {
  COMPLEX_GALLERY_THUMB_CLASS,
  COMPLEX_GALLERY_THUMB_SIZE_CLASS,
  COMPLEX_GALLERY_VIEWPORT_CLASS,
  computeArchitecturalCoverPosition,
} from '@/redesign/lib/hero-composition';
import { prefersReducedMotion } from '@/redesign/lib/map-sidebar-scroll-utils';
import { GALLERY_KIND_LABEL, galleryTabs, kindOf, type GalleryKind, type GalleryKinds } from '@/redesign/lib/gallery-kinds';

type Props = {
  images: string[];
  title: string;
  /** Метки «Экстерьер / Интерьер / …»; вкладки появляются, если видов два и больше */
  kinds?: GalleryKinds;
};

/** Вкладки видов фото: переход к первому кадру вида */
function KindChips({
  tabs,
  activeKind,
  onPick,
  className,
  tone = 'light',
}: {
  tabs: { kind: GalleryKind; count: number }[];
  activeKind: GalleryKind | null;
  onPick: (kind: GalleryKind) => void;
  className?: string;
  tone?: 'light' | 'overlay';
}) {
  if (!tabs.length) return null;
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)} role="group" aria-label="Виды фото">
      {tabs.map((t) => {
        const active = t.kind === activeKind;
        return (
          <button
            key={t.kind}
            type="button"
            onClick={() => onPick(t.kind)}
            aria-pressed={active}
            className={cn(
              'inline-flex h-8 items-center gap-1 rounded-full px-3 text-[12.5px] font-medium transition-colors',
              tone === 'overlay'
                ? active
                  ? 'bg-foreground text-background shadow-card'
                  : 'bg-background/90 text-foreground shadow-card backdrop-blur hover:bg-background'
                : active
                  ? 'bg-foreground text-background'
                  : 'border border-border bg-background text-foreground hover:bg-muted',
            )}
          >
            {GALLERY_KIND_LABEL[t.kind]}
            <span className={cn('tabular-nums', active ? 'opacity-70' : 'text-muted-foreground')}>{t.count}</span>
          </button>
        );
      })}
    </div>
  );
}

function GalleryThumbnail({
  src,
  active,
  animate,
  index,
  onSelect,
  onHover,
}: {
  src: string;
  active: boolean;
  animate: boolean;
  index: number;
  onSelect: () => void;
  onHover: () => void;
}) {
  const [thumbPosition, setThumbPosition] = useState('center center');

  const handleThumbLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    const box = img.parentElement?.getBoundingClientRect();
    if (!img.naturalWidth || !box) return;
    setThumbPosition(
      computeArchitecturalCoverPosition(img.naturalWidth, img.naturalHeight, box.width, box.height),
    );
  };

  return (
    <button
      type="button"
      onClick={onSelect}
      onMouseEnter={onHover}
      className={cn(
        COMPLEX_GALLERY_THUMB_CLASS,
        COMPLEX_GALLERY_THUMB_SIZE_CLASS,
        'border-2 transition-all duration-200',
        active ? 'border-primary shadow-sm ring-1 ring-primary/20' : 'border-transparent opacity-80 hover:opacity-100',
        !animate && 'transition-none',
      )}
      aria-label={`Фото ${index + 1}`}
      aria-current={active}
    >
      <img
        src={src}
        alt=""
        className="absolute inset-0 h-full w-full object-cover"
        style={{ objectPosition: thumbPosition }}
        loading="lazy"
        onLoad={handleThumbLoad}
      />
    </button>
  );
}

export default function ComplexPremiumGallery({ images, title, kinds = {} }: Props) {
  const [idx, setIdx] = useState(0);
  const tabs = galleryTabs(images, kinds);
  const currentKind = tabs.length && images[idx] ? kindOf(images[idx], kinds) : null;
  const jumpToKind = (kind: GalleryKind, open = false) => {
    const i = images.findIndex((u) => kindOf(u, kinds) === kind);
    if (i < 0) return;
    setIdx(i);
    if (open) setLightbox(true);
  };
  const [lightbox, setLightbox] = useState(false);
  const hasImages = images.length > 0;
  const animate = !prefersReducedMotion();
  const currentSrc = hasImages ? images[idx] : null;

  const { objectPosition, useContain, onImageLoad, containerRef } = useAdaptiveCoverPosition(
    currentSrc,
    hasImages,
  );

  const prev = useCallback(() => {
    if (images.length <= 1) return;
    setIdx((i) => (i - 1 + images.length) % images.length);
  }, [images.length]);

  const next = useCallback(() => {
    if (images.length <= 1) return;
    setIdx((i) => (i + 1) % images.length);
  }, [images.length]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(false);
      if (e.key === 'ArrowLeft') prev();
      if (e.key === 'ArrowRight') next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, prev, next]);

  let touchStartX = 0;
  const onTouchStart = (e: React.TouchEvent) => {
    touchStartX = e.touches[0]?.clientX ?? 0;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX;
    if (Math.abs(dx) < 40) return;
    if (dx < 0) next();
    else prev();
  };

  return (
    <>
      <section
        id="gallery"
        className="scroll-mt-28 overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm lg:h-full lg:border-0 lg:bg-transparent lg:shadow-none"
      >
        {/* Десктоп: коллаж — большое фото слева, превью справа */}
        {hasImages ? (
          <div
            className={cn(
              'relative hidden lg:grid lg:h-full lg:gap-2',
              // одно фото — коллаж не собрать, показываем его на всю ширину
              images.length > 1 ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : 'lg:grid-cols-1',
            )}
          >
            <button
              type="button"
              onClick={() => setLightbox(true)}
              className="group/hero relative block h-full min-h-[460px] w-full overflow-hidden rounded-2xl bg-muted"
              aria-label="Открыть фото на весь экран"
            >
              <StableMediaFrame
                src={images[0]}
                sizes="(min-width: 1024px) 66vw, 100vw"
                altContext={title}
                decorative={false}
                aspect="none"
                fallback="branded"
                loading="eager"
                fetchPriority="high"
                className="absolute inset-0 h-full w-full"
                imgClassName="h-full w-full object-cover transition-transform duration-700 ease-out group-hover/hero:scale-[1.03]"
              />
            </button>

            {images.length > 1 ? (
            <div className="grid h-full min-h-[460px] grid-rows-2 gap-2">
              {[1, 2].map((row) => {
                const src = images[row];
                const isLastTile = row === 2;
                const hiddenCount = images.length - 3;
                if (!src) return null;
                return (
                  <button
                    key={`${src}-${row}`}
                    type="button"
                    onClick={() => {
                      setIdx(row);
                      setLightbox(true);
                    }}
                    className="relative block h-full w-full overflow-hidden rounded-2xl bg-muted"
                    aria-label={`Фото ${row + 1}`}
                  >
                    <StableMediaFrame
                      src={src}
                      altContext={title}
                      aspect="none"
                      fallback="branded"
                      className="absolute inset-0 h-full w-full"
                      imgClassName="h-full w-full object-cover"
                    />
                    {isLastTile && hiddenCount > 0 ? (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-sm font-semibold text-white">
                        Ещё {hiddenCount} фото
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            ) : null}

            {/* Кнопка поверх фото — отдельная строка под коллажем занимала 50 px */}
            <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-1.5">
              <KindChips
                tabs={tabs}
                activeKind={null}
                onPick={(k) => jumpToKind(k, true)}
                tone="overlay"
                className="pointer-events-auto"
              />
              <button
                type="button"
                onClick={() => setLightbox(true)}
                className="pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-full bg-background/90 px-3.5 text-[13px] font-medium shadow-card backdrop-blur transition-colors hover:bg-background"
              >
                <Maximize2 className="h-4 w-4" />
                Смотреть все фото{images.length > 1 ? ` (${images.length})` : ''}
              </button>
            </div>
          </div>
        ) : null}

        {/* Мобильный вид: свайп и лента превью */}
        <div
          ref={containerRef}
          className={cn(COMPLEX_GALLERY_VIEWPORT_CLASS, hasImages && 'lg:hidden')}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <StableMediaFrame
            src={currentSrc}
            sizes="100vw"
            altContext={title}
            aspect="none"
            fallback="branded"
            loading="eager"
            className="absolute inset-0 h-full w-full"
            imgClassName={cn(
              'h-full w-full transition-opacity duration-200',
              useContain ? 'object-contain' : 'object-cover',
            )}
            imgStyle={useContain ? undefined : { objectPosition }}
            onImageLoad={onImageLoad}
          />
          {images.length === 1 ? (
            <button
              type="button"
              onClick={() => setLightbox(true)}
              className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-lg border border-border/60 bg-background/90 px-2 py-1 text-[11px] font-medium backdrop-blur-sm hover:bg-background sm:right-3 sm:top-3"
              aria-label="Открыть фото на весь экран"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
          {images.length > 1 ? (
            <>
              <button
                type="button"
                onClick={prev}
                className="absolute left-2 top-1/2 z-10 -translate-y-1/2 rounded-full border border-border/60 bg-background/90 p-2 shadow-sm backdrop-blur-sm transition-colors hover:bg-background sm:left-3"
                aria-label="Предыдущее фото"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={next}
                className="absolute right-2 top-1/2 z-10 -translate-y-1/2 rounded-full border border-border/60 bg-background/90 p-2 shadow-sm backdrop-blur-sm transition-colors hover:bg-background sm:right-3"
                aria-label="Следующее фото"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setLightbox(true)}
                className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-lg border border-border/60 bg-background/90 px-2 py-1 text-[11px] font-medium backdrop-blur-sm hover:bg-background sm:right-3 sm:top-3 sm:px-2.5 sm:py-1.5 sm:text-xs"
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden />
                {/* На телефоне подпись скрыта визуально, но остаётся именем кнопки для скринридера */}
                <span className="sr-only sm:not-sr-only">На весь экран</span>
              </button>
            </>
          ) : null}
        </div>
        {tabs.length ? (
          <KindChips
            tabs={tabs}
            activeKind={currentKind}
            onPick={(k) => jumpToKind(k)}
            className="border-t border-border/50 bg-muted/15 px-2.5 pt-2.5 sm:px-3 lg:hidden"
          />
        ) : null}
        {images.length > 1 ? (
          <div className={cn('flex gap-2 overflow-x-auto border-t border-border/50 bg-muted/15 px-2.5 py-2.5 scrollbar-hide sm:gap-2.5 sm:px-3 lg:hidden', tabs.length > 0 && 'border-t-0')}>
            {images.map((src, i) => (
              <GalleryThumbnail
                key={`${src}-${i}`}
                src={src}
                active={i === idx}
                animate={animate}
                index={i}
                onSelect={() => setIdx(i)}
                onHover={() => setIdx(i)}
              />
            ))}
          </div>
        ) : null}
      </section>

      {lightbox && hasImages ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/85 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
        >
          <button type="button" className="absolute inset-0" aria-label="Закрыть" onClick={() => setLightbox(false)} />
          <div className="relative z-10 w-full max-w-5xl rounded-2xl bg-background p-3 shadow-2xl">
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
              <p className="text-sm font-medium truncate">{title}</p>
              <button
                type="button"
                className="text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setLightbox(false)}
              >
                Закрыть
              </button>
            </div>
            <KindChips tabs={tabs} activeKind={currentKind} onPick={(k) => jumpToKind(k)} className="mb-2 px-1" />
            <img src={images[idx]} alt={currentKind ? `${title} — ${GALLERY_KIND_LABEL[currentKind].toLowerCase()}` : title} className="max-h-[78vh] w-full rounded-xl object-contain" />
            {images.length > 1 ? (
              <div className="mt-2 flex justify-center gap-2">
                <button type="button" onClick={prev} className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-muted">
                  Назад
                </button>
                <span className="self-center text-xs text-muted-foreground tabular-nums">
                  {idx + 1} / {images.length}
                </span>
                <button type="button" onClick={next} className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-muted">
                  Далее
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
