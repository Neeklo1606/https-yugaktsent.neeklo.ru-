import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiGet, apiPost, apiPut } from '@/lib/api';
import { toast } from '@/components/ui/sonner';
import { adminErrorText } from '@/admin/lib/admin-error';
import { newsHtmlToPlain } from '@/admin/lib/news-form';
import { CHANNEL_NAMES, copyToClipboard, type CrosspostChannel } from '@/admin/lib/news-crosspost';
import {
  ENGINE_HELP,
  automationBlockers,
  keywordsToText,
  lastRunText,
  textToKeywords,
  type AiEngineId,
  type AutomationOverview,
  type NewsConfig,
} from '@/admin/lib/news-automation';

const BASE = '/admin/news/automation';
const KEY = ['admin', 'news', 'automation'];
const input = 'mt-1 h-11 w-full rounded-lg border bg-background px-3 text-sm';
const area = 'mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm';
const btn = 'inline-flex h-11 items-center justify-center rounded-lg border px-4 text-sm font-medium hover:bg-muted disabled:opacity-50';
const primary = 'inline-flex h-11 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50';

type Preview = {
  preview: {
    source: { url: string; name: string; title: string; imageUrl: string | null };
    article: { title: string };
    html: string;
    warnings: string[];
    ai: { provider: string; model: string };
  } | null;
  candidates: Array<{ title: string; url: string; source: string }>;
  message: string | null;
};
type SourceTest = { ok: boolean; items: number; matched: number; error?: string; samples: Array<{ title: string; ok: boolean; reason: string }> };

function Step({ n, title, hint, children }: { n: number; title: string; hint: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-2xl border bg-card p-5" aria-labelledby={`na-step-${n}`}>
      <div>
        <h2 id={`na-step-${n}`} className="text-[16px] font-semibold">
          {n}. {title}
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  );
}

function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint ? <span className="block text-muted-foreground">{hint}</span> : null}
      </span>
    </label>
  );
}

/** Мастер «Автоматизация новостей»: нейросеть → источники → текст → каналы → расписание → проба. */
export default function AdminNewsAutomation() {
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: KEY, queryFn: () => apiGet<AutomationOverview>(BASE) });

  return (
    <div className="mx-auto max-w-3xl space-y-5 p-4 pb-24 sm:p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">Автоматизация новостей</h1>
        <p className="text-sm text-muted-foreground">
          Сайт сам находит новости о недвижимости Краснодарского края, нейросеть пишет по ним свой текст, а вы решаете, что публиковать.
        </p>
      </header>
      {isLoading ? (
        <div className="h-96 animate-pulse rounded-2xl bg-muted/50" />
      ) : isError || !data ? (
        <p className="rounded-2xl border p-5 text-sm">
          Не удалось загрузить настройки.{' '}
          <button type="button" className="font-medium text-primary underline" onClick={() => void refetch()}>
            Повторить
          </button>
        </p>
      ) : (
        <Wizard data={data} />
      )}
    </div>
  );
}

function Wizard({ data }: { data: AutomationOverview }) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin', 'news'] });
  const [cfg, setCfg] = useState<NewsConfig>(data.config);
  useEffect(() => setCfg(data.config), [data.config]);

  const saveConfig = useMutation({
    mutationFn: (patch: Partial<NewsConfig>) => apiPut<NewsConfig>(`${BASE}/config`, patch),
    onSuccess: async () => {
      toast.success('Сохранено');
      await refresh();
    },
    onError: (e) => toast.error('Не удалось сохранить', { description: adminErrorText(e) }),
  });

  return (
    <>
      <AiStep data={data} onSaved={refresh} />
      <SourcesStep cfg={cfg} setCfg={setCfg} save={saveConfig.mutate} saving={saveConfig.isPending} />
      <StyleStep cfg={cfg} setCfg={setCfg} save={saveConfig.mutate} saving={saveConfig.isPending} />
      <ChannelsStep data={data} cfg={cfg} setCfg={setCfg} saveConfig={saveConfig.mutateAsync} onSaved={refresh} />
      <ScheduleStep data={data} cfg={cfg} setCfg={setCfg} save={saveConfig.mutate} saving={saveConfig.isPending} />
      <TryStep data={data} onSaved={refresh} />
    </>
  );
}

function AiStep({ data, onSaved }: { data: AutomationOverview; onSaved: () => Promise<unknown> }) {
  const [engine, setEngine] = useState<AiEngineId>(data.ai.activeEngine ?? 'OPENROUTER');
  const current = data.ai.engines.find((e) => e.engine === engine);
  const [form, setForm] = useState({ apiKey: '', model: '', folderId: '', baseUrl: '' });
  useEffect(() => {
    setForm({ apiKey: '', model: current?.model ?? '', folderId: current?.folderId ?? '', baseUrl: current?.baseUrl ?? '' });
  }, [engine, current?.model, current?.folderId, current?.baseUrl]);

  const models = useQuery({
    queryKey: [...KEY, 'models', engine],
    queryFn: () => apiGet<Array<{ id: string; name: string }>>(`${BASE}/ai/models/${engine}`),
    staleTime: 600_000,
    retry: false,
  });
  const save = useMutation({
    mutationFn: () =>
      apiPut(`${BASE}/ai`, {
        engine,
        apiKey: form.apiKey.trim() || null,
        model: form.model.trim() || null,
        ...(engine === 'YANDEXGPT' ? { folderId: form.folderId.trim() } : {}),
        ...(engine === 'OPENAI' ? { baseUrl: form.baseUrl.trim() } : {}),
      }),
    onSuccess: async () => {
      setForm((f) => ({ ...f, apiKey: '' }));
      toast.success('Нейросеть сохранена');
      await onSaved();
    },
    onError: (e) => toast.error('Не удалось сохранить', { description: adminErrorText(e) }),
  });
  const test = useMutation({
    mutationFn: () => apiPost<{ model: string; latencyMs: number }>(`${BASE}/ai/test`, { engine }),
    onSuccess: (r) => toast.success('Нейросеть отвечает', { description: `${r.model}, ${(r.latencyMs / 1000).toFixed(1)} с` }),
    onError: (e) => toast.error('Нейросеть не ответила', { description: adminErrorText(e) }),
  });

  return (
    <Step n={1} title="Нейросеть" hint="Она пишет тексты новостей. Запросы оплачиваете вы напрямую сервису.">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm">
          Сервис
          <select className={input} value={engine} onChange={(e) => setEngine(e.target.value as AiEngineId)}>
            {data.ai.engines.map((e) => (
              <option key={e.engine} value={e.engine}>
                {e.label}
                {e.keySet ? ' (ключ есть)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Модель
          <input className={input} list="na-models" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
          <datalist id="na-models">
            {(models.data ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </datalist>
        </label>
        <label className="text-sm sm:col-span-2">
          Ключ
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            value={form.apiKey}
            placeholder={current?.keySet ? `Сохранён: ${current.keyMasked ?? '•••'}. Введите новый, чтобы заменить` : 'Вставьте ключ'}
            onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
          />
          <span className="mt-1 block text-[13px] text-muted-foreground">{ENGINE_HELP[engine]}</span>
        </label>
        {engine === 'YANDEXGPT' ? (
          <label className="text-sm">
            ID каталога
            <input className={input} value={form.folderId} placeholder="b1g…" onChange={(e) => setForm({ ...form, folderId: e.target.value })} />
          </label>
        ) : null}
        {engine === 'OPENAI' ? (
          <label className="text-sm sm:col-span-2">
            Адрес API (необязательно)
            <input className={input} value={form.baseUrl} placeholder="https://api.openai.com/v1" onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
          </label>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primary} disabled={save.isPending} onClick={() => save.mutate()}>
          Сохранить
        </button>
        <button type="button" className={btn} disabled={!current?.keySet || test.isPending} onClick={() => test.mutate()}>
          {test.isPending ? 'Проверяем…' : 'Проверить'}
        </button>
      </div>
    </Step>
  );
}

type CfgStep = {
  cfg: NewsConfig;
  setCfg: (c: NewsConfig) => void;
  save: (patch: Partial<NewsConfig>) => void;
  saving: boolean;
};

function Keywords({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(() => keywordsToText(value));
  const joined = keywordsToText(value);
  useEffect(() => setText((t) => (keywordsToText(textToKeywords(t)) === joined ? t : joined)), [joined]);
  return (
    <label className="block text-sm">
      {label}
      <textarea
        className={area}
        rows={3}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(textToKeywords(e.target.value));
        }}
      />
    </label>
  );
}

function SourcesStep({ cfg, setCfg, save, saving }: CfgStep) {
  const [url, setUrl] = useState('');
  const [results, setResults] = useState<Record<string, SourceTest>>({});
  const test = useMutation({
    mutationFn: async (u: string) => ({ u, r: await apiPost<SourceTest>(`${BASE}/sources/test`, { url: u }) }),
    onSuccess: ({ u, r }) => setResults((prev) => ({ ...prev, [u]: r })),
    onError: (e) => toast.error('Не удалось проверить источник', { description: adminErrorText(e) }),
  });
  const add = () => {
    const u = url.trim();
    if (!u) return;
    setCfg({ ...cfg, sources: [...cfg.sources, { url: u, name: '', enabled: true }] });
    setUrl('');
  };

  return (
    <Step n={2} title="Источники и темы" hint="Откуда брать новости и какие подходят сайту. Источник должен отдавать RSS-ленту.">
      <ul className="divide-y">
        {cfg.sources.map((s, i) => {
          const r = results[s.url];
          return (
            <li key={`${s.url}-${i}`} className="py-2 text-sm">
              <div className="flex flex-wrap items-center gap-x-3">
                <label className="flex min-h-11 min-w-0 flex-1 basis-56 cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0"
                    checked={s.enabled}
                    onChange={(e) => setCfg({ ...cfg, sources: cfg.sources.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)) })}
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{s.name || s.url}</span>
                    {s.name ? <span className="block truncate text-[13px] text-muted-foreground">{s.url}</span> : null}
                  </span>
                </label>
                <button type="button" className="min-h-11 px-2 font-medium text-primary hover:underline" disabled={test.isPending} onClick={() => test.mutate(s.url)}>
                  Проверить
                </button>
                <button
                  type="button"
                  className="min-h-11 px-2 text-muted-foreground hover:underline"
                  onClick={() => setCfg({ ...cfg, sources: cfg.sources.filter((_, j) => j !== i) })}
                >
                  Убрать
                </button>
              </div>
              {r ? (
                <p className={r.ok ? 'text-[13px] text-muted-foreground' : 'text-[13px] text-destructive'}>
                  {r.ok ? `Новостей в ленте: ${r.items}, подходит: ${r.matched}.` : `Лента не открылась: ${r.error ?? 'ошибка'}`}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-60 text-sm">
          Добавить источник
          <input className={input} value={url} placeholder="https://site.ru/rss" onChange={(e) => setUrl(e.target.value)} />
        </label>
        <button type="button" className={btn} onClick={add} disabled={!url.trim()}>
          Добавить
        </button>
      </div>
      <Check
        checked={cfg.requireRegion}
        onChange={(requireRegion) => setCfg({ ...cfg, requireRegion })}
        label="Только про Краснодарский край и Адыгею"
        hint="Новости о ключевой ставке и ипотечных программах проходят всегда."
      />
      <details>
        <summary className="cursor-pointer py-2 text-sm font-medium">Слова для отбора</summary>
        <div className="mt-2 space-y-3">
          <p className="text-[13px] text-muted-foreground">Через запятую. Можно писать начало слова: «ипотек» найдёт «ипотека» и «ипотечный».</p>
          <Keywords label="Темы" value={cfg.topicKeywords} onChange={(topicKeywords) => setCfg({ ...cfg, topicKeywords })} />
          <Keywords label="География" value={cfg.regionKeywords} onChange={(regionKeywords) => setCfg({ ...cfg, regionKeywords })} />
          <Keywords label="Важно для всей России" value={cfg.federalKeywords} onChange={(federalKeywords) => setCfg({ ...cfg, federalKeywords })} />
          <Keywords label="Не брать, если встречается" value={cfg.excludeKeywords} onChange={(excludeKeywords) => setCfg({ ...cfg, excludeKeywords })} />
        </div>
      </details>
      <button
        type="button"
        className={primary}
        disabled={saving}
        onClick={() =>
          save({
            sources: cfg.sources,
            requireRegion: cfg.requireRegion,
            topicKeywords: cfg.topicKeywords,
            regionKeywords: cfg.regionKeywords,
            federalKeywords: cfg.federalKeywords,
            excludeKeywords: cfg.excludeKeywords,
          })
        }
      >
        Сохранить
      </button>
    </Step>
  );
}

function StyleStep({ cfg, setCfg, save, saving }: CfgStep) {
  const set = (p: Partial<NewsConfig['style']>) => setCfg({ ...cfg, style: { ...cfg.style, ...p } });
  return (
    <Step n={3} title="Текст" hint="Нейросеть пересказывает новость своими словами и ставит ссылку на источник.">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm">
          Тон
          <select className={input} value={cfg.style.tone} onChange={(e) => set({ tone: e.target.value as NewsConfig['style']['tone'] })}>
            <option value="neutral">Нейтральный</option>
            <option value="friendly">Дружелюбный</option>
            <option value="expert">Экспертный</option>
          </select>
        </label>
        <label className="text-sm">
          Длина
          <select className={input} value={cfg.style.length} onChange={(e) => set({ length: e.target.value as NewsConfig['style']['length'] })}>
            <option value="short">Короткая</option>
            <option value="medium">Средняя</option>
            <option value="long">Подробная</option>
          </select>
        </label>
      </div>
      <label className="block text-sm">
        Пожелания к тексту
        <textarea className={area} rows={3} maxLength={1500} value={cfg.style.instructions} onChange={(e) => set({ instructions: e.target.value })} />
      </label>
      <Check checked={cfg.style.addAdvice} onChange={(addAdvice) => set({ addAdvice })} label="Добавлять абзац «Что это значит для покупателя»" />
      <button type="button" className={primary} disabled={saving} onClick={() => save({ style: cfg.style })}>
        Сохранить
      </button>
    </Step>
  );
}

function ChannelsStep({
  data,
  cfg,
  setCfg,
  saveConfig,
  onSaved,
}: {
  data: AutomationOverview;
  cfg: NewsConfig;
  setCfg: (c: NewsConfig) => void;
  saveConfig: (patch: Partial<NewsConfig>) => Promise<unknown>;
  onSaved: () => Promise<unknown>;
}) {
  const ch = data.channels;
  const initial = () => ({
    tg: { enabled: ch.telegram.switchOn, chatId: ch.values.tgChatId, botToken: '' },
    max: { enabled: ch.max.switchOn, chatId: ch.values.maxChatId },
    vk: { enabled: ch.vk.switchOn, groupId: ch.values.vkGroupId, token: '' },
  });
  const [form, setForm] = useState(initial);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setForm(initial()), [ch]);

  const save = useMutation({
    mutationFn: async () => {
      await apiPut(`${BASE}/channels`, { telegram: form.tg, max: form.max, vk: form.vk });
      await saveConfig({ channels: cfg.channels });
    },
    onSuccess: () => onSaved(),
    onError: (e) => toast.error('Не удалось сохранить каналы', { description: adminErrorText(e) }),
  });
  const check = useMutation({
    mutationFn: (c: CrosspostChannel) => apiPost<{ ok: boolean; bot?: string; error?: string }>(`${BASE}/channels/${c}/check`, {}),
    onSuccess: (r, c) =>
      r.ok ? toast.success(`${CHANNEL_NAMES[c]}: подключено`, { description: r.bot }) : toast.error(`${CHANNEL_NAMES[c]}: не работает`, { description: r.error }),
    onError: (e) => toast.error('Не удалось проверить', { description: adminErrorText(e) }),
  });
  const checkBtn = (c: CrosspostChannel) => (
    <button type="button" className={btn} disabled={check.isPending} onClick={() => check.mutate(c)}>
      Проверить
    </button>
  );
  const copy = async (url: string) => {
    if (await copyToClipboard(url)) toast.success('Ссылка скопирована');
    else toast.error('Не удалось скопировать', { description: url });
  };

  return (
    <Step n={4} title="Каналы" hint="Новость уходит в каналы после публикации на сайте. Проверка ничего не публикует и смотрит сохранённые настройки.">
      <div className="divide-y">
        <div className="space-y-2 pb-4">
          <Check checked={form.tg.enabled} onChange={(enabled) => setForm({ ...form, tg: { ...form.tg, enabled } })} label="Telegram" hint="Добавьте бота администратором канала." />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              Канал
              <input className={input} value={form.tg.chatId} placeholder="@kanal" onChange={(e) => setForm({ ...form, tg: { ...form.tg, chatId: e.target.value } })} />
            </label>
            <label className="text-sm">
              Токен бота (необязательно)
              <input
                className={input}
                type="password"
                autoComplete="new-password"
                value={form.tg.botToken}
                placeholder={ch.telegram.ownToken ? 'Сохранён' : ch.telegram.tokenSet ? 'Используется бот заявок' : 'Токен от @BotFather'}
                onChange={(e) => setForm({ ...form, tg: { ...form.tg, botToken: e.target.value } })}
              />
            </label>
          </div>
          {checkBtn('telegram')}
        </div>
        <div className="space-y-2 py-4">
          <Check
            checked={form.max.enabled}
            onChange={(enabled) => setForm({ ...form, max: { ...form.max, enabled } })}
            label="MAX"
            hint={ch.max.tokenSet ? 'Публикует бот заявок. Он должен быть администратором канала.' : 'Сначала подключите бота MAX для заявок в «Ключах и подключениях».'}
          />
          <label className="block text-sm sm:w-1/2">
            ID канала
            <input className={input} value={form.max.chatId} placeholder="-123456789" onChange={(e) => setForm({ ...form, max: { ...form.max, chatId: e.target.value } })} />
          </label>
          {checkBtn('max')}
        </div>
        <div className="space-y-2 py-4">
          <Check checked={form.vk.enabled} onChange={(enabled) => setForm({ ...form, vk: { ...form.vk, enabled } })} label="ВКонтакте" hint="Ключ: управление сообществом → «Работа с API», права «Стена» и «Фотографии»." />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              Сообщество
              <input className={input} value={form.vk.groupId} placeholder="vk.com/…" onChange={(e) => setForm({ ...form, vk: { ...form.vk, groupId: e.target.value } })} />
            </label>
            <label className="text-sm">
              Ключ доступа
              <input
                className={input}
                type="password"
                autoComplete="new-password"
                value={form.vk.token}
                placeholder={ch.vk.tokenSet ? 'Сохранён' : 'vk1.a.…'}
                onChange={(e) => setForm({ ...form, vk: { ...form.vk, token: e.target.value } })}
              />
            </label>
          </div>
          {checkBtn('vk')}
        </div>
        <div className="space-y-2 py-4 text-sm">
          <p className="font-medium">Дзен</p>
          <p className="text-muted-foreground">Дзен сам забирает новости по ссылке. Вставьте её в Студии: «Настройки» → «RSS».</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 basis-56 truncate rounded-lg bg-muted px-3 py-2.5 text-[13px]">{ch.zenRssUrl}</code>
            <button type="button" className={btn} onClick={() => void copy(ch.zenRssUrl)}>
              Скопировать
            </button>
          </div>
          <Check
            checked={cfg.channels.zenDraft}
            onChange={(zenDraft) => setCfg({ ...cfg, channels: { ...cfg.channels, zenDraft } })}
            label="Отдавать в Дзен черновиками"
          />
        </div>
      </div>
      <Check
        checked={cfg.channels.adaptWithAi}
        onChange={(adaptWithAi) => setCfg({ ...cfg, channels: { ...cfg.channels, adaptWithAi } })}
        label="Писать для каналов отдельный короткий текст"
        hint="Ещё один запрос к нейросети на каждую новость."
      />
      <button type="button" className={primary} disabled={save.isPending} onClick={() => save.mutate()}>
        Сохранить
      </button>
    </Step>
  );
}

function ScheduleStep({ data, cfg, setCfg, save, saving }: CfgStep & { data: AutomationOverview }) {
  const blockers = automationBlockers(data);
  const num = (key: keyof NewsConfig['schedule'], label: string, min: number, max: number) => (
    <label className="text-sm">
      {label}
      <input
        className={input}
        type="number"
        min={min}
        max={max}
        value={cfg.schedule[key]}
        onChange={(e) => setCfg({ ...cfg, schedule: { ...cfg.schedule, [key]: Number(e.target.value) } })}
      />
    </label>
  );
  return (
    <Step n={5} title="Расписание" hint={lastRunText(data.state)}>
      {data.state.lastResult?.errors.length ? (
        <ul className="space-y-1 text-sm text-destructive">
          {data.state.lastResult.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
      <fieldset className="text-sm">
        <legend className="font-medium">Что делать с готовой новостью</legend>
        {(
          [
            ['moderation', 'Сохранять черновиком', 'Вы проверяете текст и публикуете сами.'],
            ['auto', 'Сразу публиковать', 'На сайт и в каналы без проверки и без фото источника. Текст с потерянными цифрами всё равно останется черновиком.'],
          ] as const
        ).map(([v, label, hint]) => (
          <label key={v} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
            <input type="radio" name="na-mode" className="mt-0.5" checked={cfg.mode === v} onChange={() => setCfg({ ...cfg, mode: v })} />
            <span>
              {label}
              <span className="block text-muted-foreground">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {num('intervalHours', 'Раз в, часов', 1, 48)}
        {num('maxPerRun', 'Новостей за раз', 1, 10)}
        {num('fromHour', 'С, час (Москва)', 0, 23)}
        {num('toHour', 'До, час (Москва)', 1, 24)}
      </div>
      <Check checked={cfg.enabled} onChange={(enabled) => setCfg({ ...cfg, enabled })} label="Запускать по расписанию" />
      {blockers.length ? (
        <ul className="space-y-1 rounded-lg bg-muted/50 p-3 text-sm">
          {blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      ) : null}
      <button type="button" className={primary} disabled={saving} onClick={() => save({ enabled: cfg.enabled, mode: cfg.mode, schedule: cfg.schedule })}>
        Сохранить
      </button>
    </Step>
  );
}

function TryStep({ data, onSaved }: { data: AutomationOverview; onSaved: () => Promise<unknown> }) {
  const [result, setResult] = useState<Preview | null>(null);
  const generate = useMutation({
    mutationFn: (sourceUrl?: string) => apiPost<Preview>(`${BASE}/preview`, { sourceUrl: sourceUrl ?? null }),
    onSuccess: setResult,
    onError: (e) => toast.error('Не получилось написать новость', { description: adminErrorText(e) }),
  });
  const save = useMutation({
    mutationFn: (publish: boolean) => apiPost<{ title: string; published: boolean }>(`${BASE}/save`, { preview: result?.preview, publish }),
    onSuccess: async (r) => {
      toast.success(r.published ? 'Новость опубликована' : 'Черновик сохранён', { description: r.title });
      setResult(null);
      await onSaved();
    },
    onError: (e) => toast.error('Не удалось сохранить', { description: adminErrorText(e) }),
  });
  const p = result?.preview;

  return (
    <Step n={6} title="Попробовать" hint="Нейросеть напишет одну новость. На сайт она попадёт, только если вы нажмёте кнопку.">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={primary} disabled={generate.isPending} onClick={() => generate.mutate(undefined)}>
          {generate.isPending ? 'Пишем, до минуты…' : 'Написать новость'}
        </button>
        {data.counts.drafts ? (
          <Link to="/admin/news" className="text-sm font-medium text-primary hover:underline">
            Черновики на проверке: {data.counts.drafts}
          </Link>
        ) : null}
      </div>
      {result?.message ? <p className="text-sm">{result.message}</p> : null}
      {p ? (
        <article className="space-y-3 rounded-xl border p-4">
          <h3 className="text-lg font-semibold">{p.article.title}</h3>
          {p.warnings.length ? (
            <ul className="space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              {p.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
          <p className="whitespace-pre-line text-sm leading-relaxed">{newsHtmlToPlain(p.html)}</p>
          <p className="text-[13px] text-muted-foreground">
            Источник:{' '}
            <a href={p.source.url} target="_blank" rel="noreferrer" className="underline">
              {p.source.name}
            </a>
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={save.isPending} onClick={() => save.mutate(false)}>
              Сохранить черновик
            </button>
            <button
              type="button"
              className={btn}
              disabled={save.isPending}
              onClick={() => {
                if (window.confirm('Опубликовать новость на сайте и во включённых каналах?')) save.mutate(true);
              }}
            >
              Опубликовать
            </button>
          </div>
        </article>
      ) : null}
      {result && result.candidates.length > 1 ? (
        <details>
          <summary className="cursor-pointer py-2 text-sm font-medium">Другие подходящие новости: {result.candidates.length}</summary>
          <ul className="divide-y text-sm">
            {result.candidates.map((c) => (
              <li key={c.url} className="flex flex-wrap items-center gap-x-3 py-1">
                <span className="min-w-0 flex-1 basis-60">{c.title}</span>
                <button type="button" className="min-h-11 font-medium text-primary hover:underline" disabled={generate.isPending} onClick={() => generate.mutate(c.url)}>
                  Написать
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Step>
  );
}
