import { useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  EyeOff,
  ExternalLink,
  ImagePlus,
  Images,
  Loader2,
  Newspaper,
  Pencil,
  Plus,
  Search,
  Send,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { apiDelete, apiGet, apiPatch, apiPost, apiPostForm } from '@/lib/api';
import { toast } from '@/components/ui/sonner';
import { cn } from '@/lib/utils';
import MediaPickerDialog from '@/admin/components/MediaPickerDialog';
import { adminErrorText } from '@/admin/lib/admin-error';
import { newsHtmlToPlain, newsStatusView, plainToNewsHtml, seoLengthHint } from '@/admin/lib/news-form';
import {
  CHANNEL_NAMES,
  CROSSPOST_CHANNELS,
  channelChip,
  copyToClipboard,
  crosspostResultText,
  dzenText,
  type CrosspostChannel,
  type CrosspostResult,
  type CrosspostStatus,
  type CrosspostSummary,
} from '@/admin/lib/news-crosspost';

type NewsRow = {
  id: number;
  slug: string;
  title: string;
  body: string | null;
  rewrittenText?: string | null;
  imageUrl: string | null;
  mediaFiles?: { id: number; url: string }[];
  source: string | null;
  sourceUrl?: string | null;
  isPublished: boolean;
  workflowStatus?: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  regionId?: number | null;
  publishedAt: string | null;
  createdAt: string;
  /** Куда и когда новость отправлялась (Telegram, MAX). */
  crosspost?: CrosspostSummary;
};

type Paginated = { data: NewsRow[]; meta: { page: number; per_page: number; total: number; total_pages: number } };
type RegionRow = { id: number; name: string };
type Photo = { id: number | null; url: string };

const TONE: Record<string, string> = {
  live: 'bg-emerald-100 text-emerald-800',
  draft: 'bg-zinc-100 text-zinc-700',
  error: 'bg-red-100 text-red-800',
};

const CHIP_TONE = {
  ok: 'bg-sky-100 text-sky-800',
  error: 'bg-red-100 text-red-800',
  none: 'bg-zinc-100 text-zinc-600',
} as const;

/**
 * Новости — основной сценарий для агентства: написать, приложить фото, заполнить SEO,
 * опубликовать, поправить, снять с сайта. Импорт из Telegram и рерайт нейросетью — ниже, в «Дополнительно».
 */
export default function NewsManager() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<NewsRow | 'new' | null>(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin', 'news', 'manager', page, search],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), per_page: '20' });
      if (search.trim()) params.set('search', search.trim());
      return apiGet<Paginated>(`/admin/news?${params}`);
    },
    placeholderData: keepPreviousData,
  });
  const rows = data?.data ?? [];
  const meta = data?.meta;

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['admin', 'news'] });
    void qc.invalidateQueries({ queryKey: ['news'] });
  };
  // Отправка в каналы идёт на сервере после публикации — через несколько секунд обновляем отметки
  const refreshCrosspostSoon = () => window.setTimeout(() => void qc.invalidateQueries({ queryKey: ['admin', 'news', 'manager'] }), 5000);

  const { data: cpStatus } = useQuery({
    queryKey: ['admin', 'news', 'crosspost-status'],
    queryFn: () => apiGet<CrosspostStatus>('/admin/news/crosspost/status'),
    staleTime: 60_000,
  });
  const enabledChannels = CROSSPOST_CHANNELS.filter((ch) => cpStatus?.[ch]?.enabled);

  const sendToChannels = useMutation({
    mutationFn: ({ row, force }: { row: NewsRow; force: boolean }) =>
      apiPost<Partial<Record<CrosspostChannel, CrosspostResult>>>(`/admin/news/${row.id}/crosspost`, { force }),
    onSuccess: (res) => {
      const r = crosspostResultText(res);
      if (r.ok) toast.success('Отправка в каналы', { description: r.text });
      else toast.error('Отправка в каналы', { description: r.text });
      invalidate();
    },
    onError: (e) => toast.error('Не получилось отправить', { description: adminErrorText(e) }),
  });

  const copyDzen = async (row: NewsRow) => {
    const ok = await copyToClipboard(dzenText(row, window.location.origin));
    if (ok) toast.success('Текст для Дзена скопирован', { description: 'Вставьте его в новую статью в Дзен-студии и добавьте обложку.' });
    else toast.error('Не удалось скопировать', { description: 'Браузер не дал доступ к буферу обмена.' });
  };

  const togglePublish = useMutation({
    mutationFn: (row: NewsRow) => apiPatch<NewsRow>(`/admin/news/${row.id}`, { isPublished: !row.isPublished }),
    onSuccess: (_res, row) => {
      toast.success(row.isPublished ? 'Новость снята с сайта' : 'Новость опубликована', {
        description: row.isPublished
          ? 'Она осталась в админке как черновик.'
          : enabledChannels.length
            ? `Она уже видна в разделе «Новости» и уходит в ${enabledChannels.map((c) => CHANNEL_NAMES[c]).join(', ')}.`
            : 'Она уже видна в разделе «Новости».',
      });
      invalidate();
      if (!row.isPublished) refreshCrosspostSoon();
    },
    onError: (e) => toast.error('Не получилось', { description: adminErrorText(e) }),
  });

  const remove = useMutation({
    mutationFn: (id: number) => apiDelete(`/admin/news/${id}`),
    onSuccess: () => {
      toast.success('Новость удалена');
      invalidate();
    },
    onError: (e) => toast.error('Не удалось удалить', { description: adminErrorText(e) }),
  });

  return (
    <div className="p-4 md:p-6 max-w-[1100px] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Newspaper className="w-7 h-7" />
            Новости
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Новости в разделе «Новости» на сайте и в блоке на главной. Черновики видны только здесь.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEditing('new')}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium"
        >
          <Plus className="w-4 h-4" /> Добавить новость
        </button>
      </div>

      {cpStatus ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-muted/30 px-4 py-2.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Опубликованные новости уходят в каналы:</span>
          <span>Telegram — {cpStatus.telegram.enabled ? 'включено' : 'выключено'}</span>
          <span>MAX — {cpStatus.max.enabled ? 'включено' : 'выключено'}</span>
          <span>ВКонтакте — {cpStatus.vk.enabled ? 'включено' : 'выключено'}</span>
          <span>Дзен — вручную или по RSS</span>
          <Link to="/admin/news/automation" className="ml-auto font-medium text-primary hover:underline">
            Настроить →
          </Link>
        </p>
      ) : null}

      {editing ? (
        <NewsEditor
          key={editing === 'new' ? 'new' : editing.id}
          row={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            invalidate();
            setEditing(null);
          }}
          onPublished={refreshCrosspostSoon}
        />
      ) : null}

      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden />
        <input
          aria-label="Поиск по новостям"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Поиск по заголовку и тексту"
          className="w-full pl-9 pr-3 py-2 border rounded-xl text-sm"
        />
      </div>

      {isError ? (
        <div className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive" role="alert">
          Не удалось загрузить новости: {adminErrorText(error, 'ошибка сети')}{' '}
          <button type="button" className="underline" onClick={() => void refetch()}>
            Повторить
          </button>
        </div>
      ) : null}

      <section className="bg-background border rounded-2xl overflow-hidden">
        {isLoading ? (
          <div className="p-8 text-center text-muted-foreground">
            <Loader2 className="w-5 h-5 animate-spin inline" />
          </div>
        ) : rows.length === 0 && !isError ? (
          <div className="p-8 text-center text-sm text-muted-foreground">
            {search ? 'Ничего не нашлось.' : 'Новостей пока нет. Нажмите «Добавить новость».'}
          </div>
        ) : (
          <ul className="divide-y">
            {rows.map((row) => {
              const st = newsStatusView(row);
              const thumb = row.mediaFiles?.[0]?.url ?? row.imageUrl;
              return (
                <li key={row.id} className="flex flex-wrap items-center gap-3 p-3 sm:flex-nowrap">
                  {thumb ? (
                    <img src={thumb} alt="" className="h-14 w-20 shrink-0 rounded-lg object-cover bg-muted" />
                  ) : (
                    <div className="grid h-14 w-20 shrink-0 place-items-center rounded-lg bg-muted text-[11px] text-muted-foreground">нет фото</div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-medium line-clamp-2">{row.title}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <span className={cn('rounded-full px-2 py-0.5 font-medium', TONE[st.tone])}>{st.label}</span>
                      {new Date(row.publishedAt ?? row.createdAt).toLocaleDateString('ru-RU')}
                      {row.source ? <span>· {row.source}</span> : null}
                      {!row.seoDescription ? <span className="text-amber-700">· нет SEO-описания</span> : null}
                    </p>
                    {row.isPublished
                      ? (() => {
                          const shown = CROSSPOST_CHANNELS.filter((ch) => enabledChannels.includes(ch) || row.crosspost?.[ch]);
                          if (!shown.length) return null;
                          return (
                            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                              {shown.map((ch) => {
                                const chip = channelChip(ch, row.crosspost?.[ch]);
                                return (
                                  <span key={ch} title={chip.title || undefined} className={cn('rounded-full px-2 py-0.5 font-medium', CHIP_TONE[chip.tone])}>
                                    {chip.text}
                                  </span>
                                );
                              })}
                              {shown.map((ch) => {
                                const st = row.crosspost?.[ch];
                                return st && !st.ok && st.error ? (
                                  <span key={`${ch}-err`} className="text-red-700">
                                    {st.error}
                                  </span>
                                ) : null;
                              })}
                            </p>
                          );
                        })()
                      : null}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-1">
                    <button type="button" onClick={() => setEditing(row)} className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs hover:bg-muted">
                      <Pencil className="h-3.5 w-3.5" /> Изменить
                    </button>
                    <button
                      type="button"
                      disabled={togglePublish.isPending}
                      onClick={() => togglePublish.mutate(row)}
                      className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs hover:bg-muted disabled:opacity-50"
                    >
                      {row.isPublished ? <EyeOff className="h-3.5 w-3.5" /> : <Send className="h-3.5 w-3.5" />}
                      {row.isPublished ? 'Снять с сайта' : 'Опубликовать'}
                    </button>
                    {row.isPublished && enabledChannels.length ? (
                      (() => {
                        const allSent = enabledChannels.every((ch) => row.crosspost?.[ch]?.sentAt);
                        return (
                          <button
                            type="button"
                            disabled={sendToChannels.isPending}
                            title={allSent ? 'Новость уже есть в каналах — отправить ещё раз' : 'Отправить во включённые каналы'}
                            onClick={() => {
                              if (allSent && !window.confirm('Новость уже отправлена в каналы. Отправить ещё раз? В канале появится второй пост.')) return;
                              sendToChannels.mutate({ row, force: allSent });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs hover:bg-muted disabled:opacity-50"
                          >
                            <Share2 className="h-3.5 w-3.5" /> {allSent ? 'Отправить ещё раз' : 'Отправить в каналы'}
                          </button>
                        );
                      })()
                    ) : null}
                    {row.isPublished ? (
                      <button
                        type="button"
                        aria-label="Скопировать текст для Дзена"
                        title="Скопировать текст для Дзена"
                        onClick={() => void copyDzen(row)}
                        className="grid h-8 w-8 place-items-center rounded-lg border hover:bg-muted"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                    {row.isPublished ? (
                      <a
                        href={`/news/${row.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Открыть на сайте"
                        title="Открыть на сайте"
                        className="grid h-8 w-8 place-items-center rounded-lg border hover:bg-muted"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    ) : null}
                    <button
                      type="button"
                      aria-label="Удалить новость"
                      title="Удалить"
                      disabled={remove.isPending}
                      onClick={() => {
                        if (window.confirm(`Удалить новость «${row.title}»? С сайта она пропадёт сразу.`)) remove.mutate(row.id);
                      }}
                      className="grid h-8 w-8 place-items-center rounded-lg border text-destructive hover:bg-destructive/10 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {meta && meta.total_pages > 1 ? (
          <div className="flex items-center justify-between px-4 py-3 border-t text-sm">
            <span className="text-muted-foreground">
              Всего {meta.total} · стр. {meta.page} из {meta.total_pages}
            </span>
            <div className="flex gap-1">
              <button type="button" aria-label="Назад" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="p-2 rounded-lg border disabled:opacity-40">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button type="button" aria-label="Вперёд" disabled={page >= meta.total_pages} onClick={() => setPage((p) => p + 1)} className="p-2 rounded-lg border disabled:opacity-40">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function NewsEditor({ row, onClose, onSaved, onPublished }: { row: NewsRow | null; onClose: () => void; onSaved: () => void; onPublished?: () => void }) {
  const isNew = !row;
  const initialText = newsHtmlToPlain(row?.body ?? row?.rewrittenText ?? '');
  const initialPhotos: Photo[] = row?.mediaFiles?.length
    ? row.mediaFiles.map((m) => ({ id: m.id, url: m.url }))
    : row?.imageUrl
      ? [{ id: null, url: row.imageUrl }]
      : [];
  const [title, setTitle] = useState(row?.title ?? '');
  const [text, setText] = useState(initialText);
  const [photos, setPhotos] = useState<Photo[]>(initialPhotos);
  const [source, setSource] = useState(row?.source ?? '');
  const [sourceUrl, setSourceUrl] = useState(row?.sourceUrl ?? '');
  const [seoTitle, setSeoTitle] = useState(row?.seoTitle ?? '');
  const [seoDescription, setSeoDescription] = useState(row?.seoDescription ?? '');
  const [regionId, setRegionId] = useState(row?.regionId != null ? String(row.regionId) : '');
  const [slug, setSlug] = useState(row?.slug ?? '');
  const [publish, setPublish] = useState(row?.isPublished ?? false);
  const [uploading, setUploading] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const { data: regions = [] } = useQuery({
    queryKey: ['regions'],
    queryFn: () => apiGet<RegionRow[]>('/regions'),
    staleTime: 60_000,
  });

  const sourceUrlBad = !!sourceUrl.trim() && !/^https?:\/\/\S+$/i.test(sourceUrl.trim());
  const problems: string[] = [];
  if (!title.trim()) problems.push('Укажите заголовок');
  if (!text.trim()) problems.push('Напишите текст новости');
  if (sourceUrlBad) problems.push('Ссылка на источник должна начинаться с https://');

  const save = useMutation({
    mutationFn: async () => {
      if (problems.length) throw new Error(problems[0]);
      const photosChanged = JSON.stringify(photos) !== JSON.stringify(initialPhotos);
      const mediaIds = photos.map((p) => p.id).filter((id): id is number => id != null);
      const common: Record<string, unknown> = {
        title: title.trim(),
        source: source.trim() || null,
        sourceUrl: sourceUrl.trim() || null,
        seoTitle: seoTitle.trim() || null,
        seoDescription: seoDescription.trim() || null,
        regionId: regionId ? Number(regionId) : null,
        isPublished: publish,
      };
      if (isNew) {
        return apiPost<NewsRow>('/admin/news', {
          ...common,
          slug: slug.trim(),
          body: plainToNewsHtml(text),
          mediaFileIds: mediaIds,
          ...(mediaIds.length === 0 && photos[0] ? { imageUrl: photos[0].url } : {}),
        });
      }
      const patch: Record<string, unknown> = { ...common };
      // Текст отправляем, только если его меняли: так не теряется оформление импортированных новостей
      if (text !== initialText) {
        patch.body = plainToNewsHtml(text);
        if (row.rewrittenText) patch.rewrittenText = patch.body;
      }
      if (slug.trim() && slug.trim() !== row.slug) patch.slug = slug.trim();
      if (photosChanged) {
        if (mediaIds.length) patch.mediaFileIds = mediaIds;
        else {
          patch.mediaFileIds = [];
          patch.imageUrl = photos[0]?.url ?? null;
        }
      }
      return apiPatch<NewsRow>(`/admin/news/${row.id}`, patch);
    },
    onSuccess: (saved) => {
      if (saved.isPublished && !row?.isPublished) onPublished?.();
      toast.success(saved.isPublished ? 'Новость сохранена и опубликована' : 'Черновик сохранён', {
        description: saved.isPublished ? `Адрес: /news/${saved.slug}` : 'На сайте его не видно, пока не опубликуете.',
      });
      onSaved();
    },
    onError: (e) => toast.error('Не удалось сохранить новость', { description: adminErrorText(e) }),
  });

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const added: Photo[] = [];
      for (const f of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', f);
        const res = await apiPostForm<{ id: number; url: string }>('/admin/media/upload', fd);
        added.push({ id: res.id, url: res.url });
      }
      setPhotos((p) => [...p, ...added]);
    } catch (e) {
      toast.error('Не удалось загрузить фото', { description: adminErrorText(e, 'Нужен JPG, PNG или WebP до 15 МБ') });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const tHint = seoLengthHint('title', seoTitle, title);
  const dHint = seoLengthHint('description', seoDescription, title);
  const input = 'mt-1 w-full border rounded-xl px-3 py-2 text-sm bg-background';

  return (
    <section className="bg-background border-2 border-primary/30 rounded-2xl p-5 space-y-4" aria-label={isNew ? 'Новая новость' : 'Редактирование новости'}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold text-lg">{isNew ? 'Новая новость' : 'Редактирование новости'}</h2>
        <button type="button" onClick={onClose} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <X className="h-4 w-4" /> Закрыть без сохранения
        </button>
      </div>

      <div>
        <label htmlFor="nw-title" className="text-sm font-medium">Заголовок (обязательно)</label>
        <input id="nw-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} className={input} placeholder="Например: Старт продаж в ЖК «Морской»" />
      </div>

      <div>
        <label htmlFor="nw-text" className="text-sm font-medium">Текст (обязательно)</label>
        <textarea id="nw-text" value={text} onChange={(e) => setText(e.target.value)} rows={10} className={input} placeholder={'Первый абзац — самое главное.\n\nАбзацы разделяйте пустой строкой. Ссылки https://… станут кликабельными.'} />
      </div>

      <div>
        <p className="text-sm font-medium">Фото</p>
        <p className="text-xs text-muted-foreground">Первое фото — обложка новости в списке и в соцсетях. Лучше горизонтальное.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {photos.map((p, i) => (
            <div key={`${p.url}-${i}`} className="relative">
              <img src={p.url} alt="" className="h-20 w-28 rounded-lg border object-cover" />
              {i === 0 ? <span className="absolute left-1 top-1 rounded bg-background/90 px-1 text-[10px]">обложка</span> : null}
              <button
                type="button"
                aria-label="Убрать фото"
                onClick={() => setPhotos((ps) => ps.filter((_, k) => k !== i))}
                className="absolute right-1 top-1 rounded-md bg-background/90 p-1 shadow"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <input ref={fileRef} type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only" id="nw-file" onChange={(e) => void upload(e.target.files)} />
          <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50">
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
            {uploading ? 'Загружаем…' : 'Загрузить с компьютера'}
          </button>
          <button type="button" onClick={() => setPickerOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-muted">
            <Images className="h-4 w-4" /> Выбрать из медиатеки
          </button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="nw-src" className="text-sm font-medium">Источник (необязательно)</label>
          <input id="nw-src" value={source} onChange={(e) => setSource(e.target.value)} className={input} placeholder="Например: застройщик ССК или РБК" />
        </div>
        <div>
          <label htmlFor="nw-src-url" className="text-sm font-medium">Ссылка на источник</label>
          <input id="nw-src-url" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} className={input} placeholder="https://…" />
          {sourceUrlBad ? <p className="mt-1 text-xs text-destructive">Ссылка должна начинаться с https://</p> : null}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="nw-region" className="text-sm font-medium">Город</label>
          <select id="nw-region" value={regionId} onChange={(e) => setRegionId(e.target.value)} className={input}>
            <option value="">Все города</option>
            {regions.map((r) => (
              <option key={r.id} value={String(r.id)}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="nw-slug" className="text-sm font-medium">Адрес страницы (необязательно)</label>
          <input id="nw-slug" value={slug} onChange={(e) => setSlug(e.target.value)} className={cn(input, 'font-mono')} placeholder="сайт создаст из заголовка" />
          {!isNew && row.isPublished ? <p className="mt-1 text-xs text-muted-foreground">Лучше не менять у опубликованной новости — старая ссылка перестанет открываться.</p> : null}
        </div>
      </div>

      <fieldset className="rounded-xl border p-4 space-y-3">
        <legend className="px-1 text-sm font-semibold">Для поисковиков (SEO)</legend>
        <div>
          <label htmlFor="nw-seo-t" className="text-sm font-medium">SEO-заголовок</label>
          <input id="nw-seo-t" value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} maxLength={200} className={input} placeholder="Короче заголовка, с городом: «Старт продаж ЖК „Морской“ в Анапе»" />
          <p className={cn('mt-1 text-xs', tHint.warn ? 'text-amber-700' : 'text-muted-foreground')}>{tHint.text}</p>
        </div>
        <div>
          <label htmlFor="nw-seo-d" className="text-sm font-medium">SEO-описание</label>
          <textarea id="nw-seo-d" value={seoDescription} onChange={(e) => setSeoDescription(e.target.value)} maxLength={400} rows={2} className={input} placeholder="1–2 предложения: о чём новость и чем полезна покупателю" />
          <p className={cn('mt-1 text-xs', dHint.warn ? 'text-amber-700' : 'text-muted-foreground')}>{dHint.text}</p>
        </div>
      </fieldset>

      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} className="h-4 w-4" />
        Показать на сайте (иначе сохранится черновиком)
      </label>

      <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        <button
          type="button"
          disabled={save.isPending || problems.length > 0}
          onClick={() => save.mutate()}
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {publish ? 'Сохранить и опубликовать' : 'Сохранить черновик'}
        </button>
        <button type="button" onClick={onClose} className="text-sm text-muted-foreground hover:text-foreground">
          Отмена
        </button>
        {problems.length ? <span className="text-xs text-muted-foreground">{problems.join(' · ')}</span> : null}
      </div>

      <MediaPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        title="Фото новости"
        multiple
        onPick={(items) =>
          setPhotos((ps) => {
            const seen = new Set(ps.map((p) => p.url));
            return [...ps, ...items.filter((it) => !seen.has(it.url)).map((it) => ({ id: it.id, url: it.url }))];
          })
        }
      />
    </section>
  );
}
