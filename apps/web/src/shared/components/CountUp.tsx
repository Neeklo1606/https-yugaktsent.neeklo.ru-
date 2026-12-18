import { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

type Props = {
  value: number;
  /** Как показывать число: по умолчанию «18 303» */
  format?: (n: number) => string;
  className?: string;
  /** Длительность, мс */
  duration?: number;
};

const defaultFormat = (n: number) => Math.round(n).toLocaleString('ru-RU');

/**
 * Число, которое один раз «набегает» от нуля, когда блок появился на экране.
 * Пишем прямо в текстовый узел — без setState на каждый кадр; цифры моноширинные,
 * поэтому ширина не прыгает. На сервере и при «уменьшить движение» — сразу итог.
 */
export default function CountUp({ value, format = defaultFormat, className, duration = 1100 }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  const formatRef = useRef(format);
  formatRef.current = format;

  useEffect(() => {
    const el = ref.current;
    const node = el?.firstChild;
    if (!el || !node) return;
    node.nodeValue = formatRef.current(value);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !('IntersectionObserver' in window) || value <= 0) return;
    // Уже видно на экране при монтировании — не дёргаем число
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight && r.bottom > 0) return;

    let raf = 0;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        const t0 = performance.now();
        const step = (t: number) => {
          const k = Math.min(1, (t - t0) / duration);
          const eased = 1 - Math.pow(1 - k, 4);
          node.nodeValue = formatRef.current(value * eased);
          if (k < 1) raf = requestAnimationFrame(step);
        };
        node.nodeValue = formatRef.current(0);
        raf = requestAnimationFrame(step);
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value, duration]);

  // Текст ставит React один раз; дальше его меняет только эффект выше
  return (
    <span ref={ref} className={cn('tabular-nums', className)} suppressHydrationWarning>
      {format(value)}
    </span>
  );
}
