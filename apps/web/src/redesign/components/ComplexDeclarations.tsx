import { FileText } from 'lucide-react';
import { NASH_DOM_RF_CATALOG, type ComplexDeclaration } from '@/redesign/lib/complex-content';

/**
 * Место размещения проектной декларации (38-ФЗ ст. 28 ч. 7, 214-ФЗ ст. 3.1).
 * Есть ссылки по домам — показываем их; нет — ведём в каталог ЕИСЖС наш.дом.рф.
 */
export default function ComplexDeclarations({ items, builder }: { items: ComplexDeclaration[]; builder?: string | null }) {
  const link = 'font-medium text-primary underline-offset-2 hover:underline';
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-border/70 bg-card px-4 py-3.5 text-[14px] leading-relaxed text-foreground/80 sm:px-5">
      <FileText className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
      {items.length > 0 ? (
        <div>
          <p className="font-medium text-foreground">Проектная декларация</p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {items.map((d, i) => (
              <li key={i}>
                {d.url ? (
                  <a href={d.url} target="_blank" rel="noopener noreferrer" className={link}>
                    {d.label}
                  </a>
                ) : (
                  d.label
                )}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[13px] text-muted-foreground">Опубликована в ЕИСЖС на наш.дом.рф.</p>
        </div>
      ) : (
        <p>
          Проектная декларация{builder ? ` застройщика ${builder}` : ''} опубликована в ЕИСЖС на{' '}
          <a href={NASH_DOM_RF_CATALOG} target="_blank" rel="noopener noreferrer" className={link}>
            наш.дом.рф
          </a>
          .
        </p>
      )}
    </div>
  );
}
