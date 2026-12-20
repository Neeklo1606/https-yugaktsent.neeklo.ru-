import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, Eye, EyeOff, Loader2, RotateCcw, Send, XCircle } from 'lucide-react';
import { apiGet, apiPost, apiPut } from '@/lib/api';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/sonner';
import { adminErrorText } from '@/admin/lib/admin-error';
import {
  CRM_OPTIONS,
  type CrmChannel,
  crmKeysOf,
  deliveryChannelLabel,
  formatDeliveryTime,
  isCrmFilled,
} from '@/admin/lib/crm-connect';

type SettingRow = { key: string; value: string };
type CrmStatus = {
  channels: Array<{
    channel: CrmChannel;
    enabled: boolean;
    sent7d: number;
    failed7d: number;
    last: { status: string; at: string; error: string | null } | null;
  }>;
};
type Delivery = {
  id: number;
  channel: string;
  status: 'ok' | 'failed' | 'pending';
  error: string | null;
  attempts: number;
  /** Когда сайт повторит сам; null — только кнопкой */
  nextRetryAt: string | null;
  isTest: boolean;
  createdAt: string;
  updatedAt: string;
  request: { id: number; type: string; createdAt: string } | null;
};

function StepTitle({ n, title, done }: { n: number; title: string; done?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <span
        className={cn(
          'grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-semibold',
          done ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : 'bg-primary/10 text-primary',
        )}
        aria-hidden
      >
        {done ? <CheckCircle2 className="h-4 w-4" /> : n}
      </span>
      <h2 className="text-[16px] font-semibold">{title}</h2>
    </div>
  );
}

function FieldInput({
  id,
  value,
  onChange,
  placeholder,
  secret,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  secret?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={secret && !show ? 'password' : 'text'}
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={cn(
          'h-11 w-full rounded-lg border border-input bg-background px-3 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-ring',
          secret && 'pr-11 font-mono text-[13px]',
        )}
      />
      {secret ? (
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          className="absolute right-1.5 top-1.5 grid h-8 w-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={show ? 'Скрыть' : 'Показать'}
        >
          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      ) : null}
    </div>
  );
}

/**
 * «CRM и уведомления»: подключение CRM в 3 шага (выбрать → вставить ключ → тестовая заявка)
 * и журнал отправок с повтором неудачных. Подключение — настройка, без правки кода.
 */
export default function AdminCrmConnect() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const selected = (CRM_OPTIONS.find((o) => o.id === params.get('crm'))?.id ?? null) as CrmChannel | null;
  const logFilter = params.get('log') === 'failed' ? 'failed' : 'all';

  const settings = useQuery({
    queryKey: ['admin', 'settings', 'raw'],
    queryFn: () => apiGet<Record<string, SettingRow[]>>('/admin/content/settings'),
  });
  const status = useQuery({
    queryKey: ['admin', 'integrations', 'crm'],
    queryFn: () => apiGet<CrmStatus>('/admin/integrations/crm'),
  });
  const deliveries = useQuery({
    queryKey: ['admin', 'integrations', 'deliveries', logFilter],
    queryFn: () => apiGet<Delivery[]>(`/admin/integrations/deliveries?limit=50${logFilter === 'failed' ? '&status=failed' : ''}`),
    refetchInterval: 60_000,
  });

  const allKeys = useMemo(() => CRM_OPTIONS.flatMap((o) => crmKeysOf(o.id)), []);
  const initial = useMemo(() => {
    const flat: Record<string, string> = {};
    for (const rows of Object.values(settings.data ?? {})) for (const r of rows) if (allKeys.includes(r.key)) flat[r.key] = r.value ?? '';
    return flat;
  }, [settings.data, allKeys]);
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => setValues(initial), [initial]);

  const option = CRM_OPTIONS.find((o) => o.id === selected) ?? null;
  const keys = selected ? crmKeysOf(selected) : [];
  const dirty = keys.filter((k) => (values[k] ?? '').trim() !== (initial[k] ?? '').trim());
  const filled = selected ? isCrmFilled(selected, values) : false;
  const savedFilled = selected ? isCrmFilled(selected, initial) : false;
  const channelStatus = status.data?.channels.find((c) => c.channel === selected);

  const choose = (id: CrmChannel) => {
    const next = new URLSearchParams(params);
    next.set('crm', id);
    setParams(next);
  };
  const setLog = (f: 'all' | 'failed') => {
    const next = new URLSearchParams(params);
    if (f === 'failed') next.set('log', 'failed');
    else next.delete('log');
    setParams(next, { replace: true });
  };

  const save = useMutation({
    mutationFn: () => apiPut('/admin/content/settings', dirty.map((key) => ({ key, value: (values[key] ?? '').trim() }))),
    onSuccess: async () => {
      toast.success('Подключение сохранено. Теперь отправьте тестовую заявку.');
      await qc.invalidateQueries({ queryKey: ['admin', 'settings'] });
      await qc.invalidateQueries({ queryKey: ['admin', 'integrations'] });
    },
    onError: (e) => toast.error('Не удалось сохранить', { description: adminErrorText(e) }),
  });

  const test = useMutation({
    mutationFn: () => apiPost<{ ok: boolean; error?: string }>(`/admin/integrations/crm/${selected}/test`),
    onSuccess: async (r) => {
      if (r.ok) toast.success(`Тестовая заявка ушла в ${option?.title}. Проверьте, что она появилась в CRM, и удалите её.`);
      else toast.error('CRM не приняла заявку', { description: r.error });
      await qc.invalidateQueries({ queryKey: ['admin', 'integrations'] });
    },
    onError: (e) => toast.error('Не удалось отправить', { description: adminErrorText(e) }),
  });

  const retry = useMutation({
    mutationFn: (id: number) => apiPost<{ ok: boolean; error?: string }>(`/admin/integrations/deliveries/${id}/retry`),
    onSuccess: async (r) => {
      if (r.ok) toast.success('Заявка отправлена повторно');
      else toast.error('Снова не получилось', { description: r.error });
      await qc.invalidateQueries({ queryKey: ['admin', 'integrations'] });
    },
    onError: (e) => toast.error('Не удалось повторить', { description: adminErrorText(e) }),
  });

  const connected = status.data?.channels.filter((c) => c.enabled) ?? [];
  const failedTotal = status.data?.channels.reduce((n, c) => n + c.failed7d, 0) ?? 0;

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 pb-24 sm:p-6">
      <nav aria-label="Навигация" className="text-[13px] text-muted-foreground">
        <Link to="/admin" className="-mx-1 inline-flex min-h-8 items-center rounded px-1 hover:text-foreground">
          Обзор
        </Link>
        <span className="mx-1.5">/</span>
        <span className="text-foreground">CRM и уведомления</span>
      </nav>

      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">CRM и уведомления</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Каждая заявка с сайта сохраняется в разделе «Заявки» и сразу дублируется в вашу CRM: имя, телефон, комментарий,
          объект, страница и рекламные метки (UTM).{' '}
          {connected.length ? (
            <span className="text-foreground">Подключено: {connected.map((c) => CRM_OPTIONS.find((o) => o.id === c.channel)?.title).join(', ')}.</span>
          ) : (
            <span className="text-foreground">Пока ни одна CRM не подключена.</span>
          )}
        </p>
      </header>

      {/* Шаг 1 */}
      <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
        <StepTitle n={1} title="Выберите CRM" done={Boolean(selected)} />
        <div className="grid gap-3 sm:grid-cols-2">
          {CRM_OPTIONS.map((o) => {
            const st = status.data?.channels.find((c) => c.channel === o.id);
            const active = selected === o.id;
            return (
              <button
                key={o.id}
                type="button"
                onClick={() => choose(o.id)}
                aria-pressed={active}
                className={cn(
                  'flex min-h-[88px] flex-col items-start gap-1 rounded-xl border p-4 text-left transition-colors',
                  active ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40 hover:bg-muted/40',
                )}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="text-[15px] font-semibold">{o.title}</span>
                  {st?.enabled ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[12px] font-medium text-emerald-700 dark:text-emerald-400">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
                      Подключено
                    </span>
                  ) : null}
                </span>
                <span className="text-[13px] leading-snug text-muted-foreground">{o.hint}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Шаг 2 */}
      <section className={cn('space-y-4 rounded-2xl border border-border bg-card p-5', !option && 'opacity-60')}>
        <StepTitle n={2} title={option ? `Вставьте данные подключения ${option.title}` : 'Вставьте ключ или адрес'} done={savedFilled} />
        {!option ? (
          <p className="text-sm text-muted-foreground">Сначала выберите CRM на шаге 1.</p>
        ) : settings.isLoading ? (
          <div className="h-24 animate-pulse rounded-xl bg-muted/50" />
        ) : (
          <>
            <ol className="list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-muted-foreground">
              {option.howTo.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
            {option.docsUrl ? (
              <a
                href={option.docsUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex min-h-8 items-center gap-1 text-[13px] font-medium text-primary hover:underline"
              >
                Инструкция {option.title} <ExternalLink className="h-3.5 w-3.5" />
              </a>
            ) : null}
            <div className="space-y-3">
              {option.fields.map((f) => (
                <div key={f.key} className="space-y-1.5">
                  <label htmlFor={`crm-${f.key}`} className="text-[13px] font-medium">
                    {f.label}
                    {f.optional ? <span className="font-normal text-muted-foreground"> — необязательно</span> : null}
                  </label>
                  <FieldInput
                    id={`crm-${f.key}`}
                    value={values[f.key] ?? ''}
                    onChange={(v) => setValues((p) => ({ ...p, [f.key]: v }))}
                    placeholder={f.placeholder}
                    secret={f.secret}
                  />
                  {f.hint ? <p className="text-[12px] text-muted-foreground">{f.hint}</p> : null}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={!dirty.length || save.isPending}
                onClick={() => save.mutate()}
                className={cn(
                  'inline-flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                  savedFilled && !dirty.length ? 'border border-border bg-background hover:bg-muted' : 'bg-primary text-primary-foreground hover:bg-primary/90',
                )}
              >
                {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {dirty.length ? 'Сохранить подключение' : savedFilled ? 'Сохранено' : 'Заполните поля'}
              </button>
              {savedFilled ? (
                <span className="text-[12px] text-muted-foreground">Чтобы отключить CRM, очистите поля и сохраните.</span>
              ) : null}
            </div>
          </>
        )}
      </section>

      {/* Шаг 3 */}
      <section className={cn('space-y-4 rounded-2xl border border-border bg-card p-5', !savedFilled && 'opacity-60')}>
        <StepTitle n={3} title="Отправьте тестовую заявку" done={channelStatus?.last?.status === 'ok'} />
        <p className="text-[13px] text-muted-foreground">
          Придёт заявка «Проверка подключения» без реального телефона. Найдите её в CRM, убедитесь, что поля на месте, и удалите.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!savedFilled || Boolean(dirty.length) || test.isPending}
            onClick={() => test.mutate()}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {test.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Отправить тестовую заявку
          </button>
          {dirty.length ? <span className="text-[12px] text-muted-foreground">Сначала сохраните изменения на шаге 2.</span> : null}
          {channelStatus?.last ? (
            <span
              className={cn(
                'inline-flex items-center gap-1.5 text-[13px]',
                channelStatus.last.status === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive',
              )}
            >
              {channelStatus.last.status === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
              {channelStatus.last.status === 'ok' ? 'Последняя отправка прошла' : channelStatus.last.error ?? 'Последняя отправка не прошла'} ·{' '}
              {formatDeliveryTime(channelStatus.last.at)}
            </span>
          ) : null}
        </div>
        {filled && !savedFilled ? <p className="text-[12px] text-muted-foreground">Поля заполнены, но ещё не сохранены.</p> : null}
      </section>

      {/* Журнал */}
      <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-semibold">Журнал отправок</h2>
            <p className="text-[13px] text-muted-foreground">
              Куда и когда ушла каждая заявка. Недошедшие сайт отправляет снова сам в течение суток. {failedTotal ? `За 7 дней не дошло: ${failedTotal}.` : 'Неудачных за 7 дней нет.'}
            </p>
          </div>
          <div role="tablist" aria-label="Фильтр журнала" className="inline-flex h-9 rounded-lg border border-border p-0.5">
            {(['all', 'failed'] as const).map((f) => (
              <button
                key={f}
                role="tab"
                aria-selected={logFilter === f}
                type="button"
                onClick={() => setLog(f)}
                className={cn(
                  'rounded-md px-3 text-[13px] font-medium transition-colors',
                  logFilter === f ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {f === 'all' ? 'Все' : 'Не дошли'}
              </button>
            ))}
          </div>
        </div>

        {deliveries.isLoading ? (
          <div className="h-32 animate-pulse rounded-xl bg-muted/50" />
        ) : deliveries.isError ? (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
            Не удалось загрузить журнал. <button type="button" className="font-medium underline" onClick={() => void deliveries.refetch()}>Повторить</button>
          </div>
        ) : !deliveries.data?.length ? (
          <div className="rounded-xl border border-dashed border-border p-6 text-center">
            <p className="text-sm font-medium">{logFilter === 'failed' ? 'Все заявки дошли' : 'Отправок пока не было'}</p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              {logFilter === 'failed'
                ? 'Если CRM не примет заявку, она появится здесь с кнопкой «Повторить».'
                : 'Здесь появится каждая заявка после того, как вы подключите CRM или мессенджер.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {deliveries.data.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <span className={cn('inline-flex w-24 items-center gap-1.5 text-[13px] font-medium', d.status === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : d.status === 'pending' ? 'text-muted-foreground' : 'text-destructive')}>
                  {d.status === 'ok' ? <CheckCircle2 className="h-4 w-4" /> : d.status === 'pending' ? <Send className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                  {d.status === 'ok' ? 'Дошла' : d.status === 'pending' ? 'В пути' : 'Не дошла'}
                </span>
                <span className="min-w-[110px] text-[13px]">{deliveryChannelLabel(d.channel)}</span>
                <span className="min-w-[120px] text-[13px]">
                  {d.isTest ? (
                    <span className="text-muted-foreground">Тестовая</span>
                  ) : d.request ? (
                    <Link to={`/admin/requests/${d.request.id}`} className="font-medium text-primary hover:underline">
                      Заявка №{d.request.id}
                    </Link>
                  ) : (
                    '—'
                  )}
                </span>
                <span className="text-[12px] text-muted-foreground">
                  {formatDeliveryTime(d.updatedAt)}
                  {d.attempts > 1 ? ` · попыток: ${d.attempts}` : ''}
                  {d.status === 'failed' && !d.isTest ? (d.nextRetryAt ? ` · повторим сами: ${formatDeliveryTime(d.nextRetryAt)}` : ' · повторите вручную') : ''}
                </span>
                {d.error ? <span className="basis-full text-[12px] text-destructive sm:basis-auto sm:flex-1">{d.error}</span> : <span className="flex-1" />}
                {d.status === 'failed' && d.request ? (
                  <button
                    type="button"
                    onClick={() => retry.mutate(d.id)}
                    disabled={retry.isPending}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] font-medium hover:bg-muted disabled:opacity-50"
                  >
                    {retry.isPending && retry.variables === d.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                    Повторить
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <p className="text-[12px] text-muted-foreground">
          Telegram и MAX настраиваются в разделе{' '}
          <Link to="/admin/integrations" className="font-medium text-primary hover:underline">
            «Ключи и подключения»
          </Link>
          ; их отправки тоже видны в журнале.
        </p>
      </section>
    </div>
  );
}
