import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, ImagePlus, Loader2, MapPin, Plus, Save, Trash2 } from 'lucide-react';
import { declarationsToText, parseComplexContent, parseDeclarationLine } from '@/redesign/lib/complex-content';
import { GALLERY_KINDS, GALLERY_KIND_LABEL, kindOf, type GalleryKind, type GalleryKinds } from '@/redesign/lib/gallery-kinds';
import { apiGet, apiPost, apiPostForm, apiPut } from '@/lib/api';
import { adminErrorText } from '@/admin/lib/admin-error';
import {
  absoluteMediaUrl,
  parseCoordinates,
  splitCoordinatePair,
  yandexMapsPointUrl,
  yandexMapsSearchUrl,
} from '@/admin/lib/block-editor-helpers';
import { toast } from '@/components/ui/sonner';

type BlockDetail = {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  regionId: number;
  status: string;
  isPromoted?: boolean;
  salesStartDate?: string | null;
  builderId?: number | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  addresses?: { address: string }[];
  images?: { url: string; kind?: string }[];
  housingType?: string;
  content?: unknown;
};

type RegionOpt = { id: number; name: string; code: string; isEnabled?: boolean };
type BuilderOpt = { id: number; name: string; regionId: number };

const numOrEmpty = (v: unknown) => (v == null || v === '' ? '' : String(Number(v)));


export default function AdminBlockEditor() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isNew = id === 'new' || !id;

  const [form, setForm] = useState({
    regionId: 1,
    name: '',
    slug: '',
    description: '',
    status: 'BUILDING',
    isPromoted: false,
    salesStartDate: '' as string,
    builderId: '' as number | '',
    address: '',
    latitude: '',
    longitude: '',
    cover: '',
    housingType: 'flat',
    masterplanUrl: '',
    masterplan3dUrl: '',
    videos: '',
    gallery: [] as string[],
    galleryKinds: {} as GalleryKinds,
    faq: [] as { q: string; a: string }[],
    tagline: '',
    highlights: '',
    builderName: '',
    declarations: '',
    avitoDevelopmentId: '',
    cianJkId: '',
    yandexBuildingId: '',
  });
  const [newBuilder, setNewBuilder] = useState('');
  const [uploading, setUploading] = useState(false);

  const { data: regions = [] } = useQuery({
    queryKey: ['admin', 'regions', 'block-editor'],
    queryFn: () => apiGet<RegionOpt[]>('/admin/regions'),
    staleTime: 60_000,
  });
  const { data: builders = [] } = useQuery({
    queryKey: ['admin', 'builders', 'block-editor', form.regionId],
    queryFn: () => apiGet<BuilderOpt[]>(`/admin/builders?region_id=${form.regionId}`),
    staleTime: 30_000,
  });

  const { data: block, isLoading } = useQuery({
    queryKey: ['admin', 'block', id],
    queryFn: () => apiGet<BlockDetail>(`/admin/blocks/${id}`),
    enabled: !isNew && !!id,
  });

  useEffect(() => {
    if (!block) return;
    const sd = block.salesStartDate;
    const salesStartDate =
      sd && !Number.isNaN(new Date(sd).getTime())
        ? new Date(sd).toISOString().slice(0, 10)
        : '';
    setForm({
      regionId: block.regionId,
      name: block.name,
      slug: block.slug,
      description: block.description ?? '',
      status: block.status,
      isPromoted: !!block.isPromoted,
      salesStartDate,
      builderId: block.builderId ?? '',
      address: block.addresses?.[0]?.address ?? '',
      latitude: numOrEmpty(block.latitude),
      longitude: numOrEmpty(block.longitude),
      cover: block.images?.find((i) => i.kind === 'RENDER')?.url ?? block.images?.[0]?.url ?? '',
      ...(() => {
        const c = parseComplexContent(block.content);
        return {
          housingType: block.housingType ?? 'flat',
          masterplanUrl: c.masterplanUrl ?? '',
          masterplan3dUrl: c.masterplan3dUrl ?? '',
          videos: c.videos.join('\n'),
          gallery: c.gallery,
          galleryKinds: c.galleryKinds,
          faq: c.faq,
          tagline: c.tagline ?? '',
          highlights: c.highlights.join('\n'),
          builderName: c.builderName ?? '',
          declarations: declarationsToText(c.declarations),
          avitoDevelopmentId: c.avitoDevelopmentId ?? '',
          cianJkId: c.cianJkId ?? '',
          yandexBuildingId: c.yandexBuildingId ?? '',
        };
      })(),
    });
  }, [block]);

  const addBuilder = useMutation({
    mutationFn: () => apiPost<BuilderOpt>('/admin/builders', { regionId: form.regionId, name: newBuilder.trim() }),
    onSuccess: (b) => {
      setNewBuilder('');
      setForm((f) => ({ ...f, builderId: b.id }));
      qc.invalidateQueries({ queryKey: ['admin', 'builders'] });
      toast.success(`Застройщик «${b.name}» добавлен`);
    },
    onError: (e) => toast.error('Не удалось добавить застройщика', { description: adminErrorText(e) }),
  });

  const uploadFile = async (file: File): Promise<string> => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await apiPostForm<{ url: string }>('/admin/media/upload', fd);
    return res.url;
  };

  const [extraUploading, setExtraUploading] = useState<'gallery' | 'masterplan' | null>(null);
  const uploadExtra = async (kind: 'gallery' | 'masterplan', files: FileList | null) => {
    if (!files?.length) return;
    setExtraUploading(kind);
    try {
      const urls: string[] = [];
      for (const f of Array.from(files)) urls.push(await uploadFile(f));
      setForm((prev) =>
        kind === 'gallery' ? { ...prev, gallery: [...prev.gallery, ...urls] } : { ...prev, masterplanUrl: urls[0] ?? prev.masterplanUrl },
      );
    } catch (e) {
      toast.error('Не удалось загрузить фото', { description: adminErrorText(e, 'Попробуйте другой файл (JPG, PNG или WebP до 15 МБ)') });
    } finally {
      setExtraUploading(null);
    }
  };

  const uploadCover = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    try {
      const rawUrl = await uploadFile(file);
      // Обложка хранится абсолютной ссылкой (так её ждёт API обложек)
      const url = rawUrl.startsWith('/') ? `${window.location.origin}${rawUrl}` : rawUrl;
      setForm((f) => ({ ...f, cover: url }));
    } catch (e) {
      toast.error('Не удалось загрузить фото', { description: adminErrorText(e, 'Попробуйте другой файл (JPG, PNG или WebP до 15 МБ)') });
    } finally {
      setUploading(false);
    }
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (coords.kind === 'error') throw new Error(coords.message);
      const payload = {
        regionId: form.regionId,
        name: form.name.trim(),
        slug: form.slug.trim() || undefined,
        description: form.description.trim() || undefined,
        status: form.status,
        isPromoted: form.isPromoted,
        salesStartDate: form.salesStartDate.trim() ? form.salesStartDate.trim() : null,
        builderId: form.builderId === '' ? null : form.builderId,
        address: form.address,
        housingType: form.housingType,
        content: {
          masterplanUrl: form.masterplanUrl.trim() || undefined,
          masterplan3dUrl: form.masterplan3dUrl.trim() || undefined,
          videos: form.videos.split(/\s*\n\s*/).map((v) => v.trim()).filter(Boolean),
          gallery: form.gallery,
          // Метки только для фото, которые остались в карточке
          galleryKinds: Object.fromEntries(
            [form.cover.trim(), ...form.gallery]
              .filter(Boolean)
              .map((u) => [u, kindOf(u, form.galleryKinds)] as const)
              .filter((x): x is readonly [string, GalleryKind] => x[1] !== null),
          ),
          faq: form.faq.filter((x) => x.q.trim() && x.a.trim()),
          tagline: form.tagline.trim() || undefined,
          highlights: form.highlights.split(/\s*\n\s*/).map((v) => v.trim()).filter(Boolean),
          builderName: form.builderName.trim() || undefined,
          declarations: form.declarations
            .split('\n')
            .map(parseDeclarationLine)
            .filter((x): x is NonNullable<typeof x> => x !== null)
            .map((x) => ({ label: x.label, url: x.url ?? undefined })),
          avitoDevelopmentId: form.avitoDevelopmentId.trim() || undefined,
          cianJkId: form.cianJkId.trim() || undefined,
          yandexBuildingId: form.yandexBuildingId.trim() || undefined,
        },
        ...(coords.kind === 'ok' ? { latitude: coords.lat, longitude: coords.lng } : {}),
      };
      const saved = isNew
        ? await apiPost<BlockDetail>('/admin/blocks', payload)
        : await apiPut<BlockDetail>(`/admin/blocks/${id}`, payload);
      const prevCover = block?.images?.find((i) => i.kind === 'RENDER')?.url ?? block?.images?.[0]?.url ?? '';
      // Фото из галереи, загруженное здесь, хранится как /uploads/…, а обложку API принимает только полной ссылкой
      const coverAbs = absoluteMediaUrl(form.cover, window.location.origin);
      if (coverAbs && coverAbs !== prevCover && form.cover.trim() !== prevCover) {
        await apiPut(`/admin/blocks/${saved.id}/cover`, { url: coverAbs });
      }
      return saved;
    },
    onSuccess: (row) => {
      qc.invalidateQueries({ queryKey: ['admin', 'blocks'] });
      qc.invalidateQueries({ queryKey: ['admin', 'block'] });
      toast.success('ЖК сохранён', { description: 'Сайт покажет изменения в течение пары минут.' });
      navigate(`/admin/blocks/${row.id}`);
    },
    onError: (e) => toast.error('Не удалось сохранить ЖК', { description: adminErrorText(e) }),
  });
  const coords = parseCoordinates(form.latitude, form.longitude);
  /** Вставили «44.89, 37.31» целиком в одно поле — раскладываем по двум */
  const setCoord = (field: 'latitude' | 'longitude', value: string) => {
    const pair = splitCoordinatePair(value);
    if (pair) setForm((f) => ({ ...f, latitude: pair.lat, longitude: pair.lng }));
    else setForm((f) => ({ ...f, [field]: value }));
  };

  if (!isNew && isLoading) {
    return (
      <div className="p-6 flex justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-2xl">
      <Link
        to="/admin/blocks"
        className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-6"
      >
        <ArrowLeft className="w-4 h-4" />
        К списку ЖК
      </Link>

      <h1 className="text-2xl font-bold mb-6">{isNew ? 'Новый ЖК' : `Редактирование: ${form.name}`}</h1>

      <div className="space-y-4 bg-background border rounded-2xl p-6">
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-region">Город</label>
          <select
            id="be-region"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-background disabled:opacity-60"
            value={form.regionId}
            disabled={!isNew}
            title={!isNew ? 'Город ЖК меняется вместе с его квартирами — переносом занимается разработчик' : undefined}
            onChange={(e) => setForm((f) => ({ ...f, regionId: Number(e.target.value), builderId: '' }))}
          >
            {regions.length === 0 ? <option value={form.regionId}>#{form.regionId}</option> : null}
            {regions.filter((r) => r.isEnabled !== false || r.id === form.regionId).map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-name">Название (обязательно)</label>
          <input
            id="be-name"
            type="text"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-slug">
            Адрес страницы ЖК (латиницей, через дефис; пусто — сайт создаст из названия)
          </label>
          <input
            id="be-slug"
            type="text"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm font-mono"
            value={form.slug}
            onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value }))}
          />
          {!isNew ? (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Лучше не менять: старые ссылки на ЖК (в рекламе, мессенджерах, поиске) перестанут открываться.
            </p>
          ) : null}
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-status">Статус</label>
          <select
            id="be-status"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm"
            value={form.status}
            onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
          >
            <option value="BUILDING">Строится</option>
            <option value="COMPLETED">Сдан</option>
            <option value="PROJECT">Проект</option>
          </select>
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-desc">Описание</label>
          <textarea
            id="be-desc"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm min-h-[180px]"
            placeholder="2–4 абзаца своими словами, абзацы — через пустую строку. Без цен: цены показывает сайт."
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-tagline">Подзаголовок (одна строка о главном)</label>
          <input
            id="be-tagline"
            maxLength={160}
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm"
            placeholder="Например: Квартал у моря в 10 минутах от центра"
            value={form.tagline}
            onChange={(e) => setForm((f) => ({ ...f, tagline: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-hl">Преимущества (по одному в строке)</label>
          <textarea
            id="be-hl"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm min-h-[90px]"
            placeholder={'Закрытый двор без машин\nШкола и детский сад в квартале'}
            value={form.highlights}
            onChange={(e) => setForm((f) => ({ ...f, highlights: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-decl">Проектные декларации (по одной в строке: «Литер 1 — ссылка на наш.дом.рф»)</label>
          <textarea
            id="be-decl"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm min-h-[70px]"
            placeholder={'Литер 1 — https://наш.дом.рф/сервисы/каталог-новостроек/объект/12345'}
            value={form.declarations}
            onChange={(e) => setForm((f) => ({ ...f, declarations: e.target.value }))}
          />
          <p className="mt-1 text-xs text-muted-foreground">Закон о рекламе требует указать, где опубликована декларация. Пока поле пустое, на сайте стоит ссылка на каталог наш.дом.рф.</p>
        </div>
        <fieldset>
          <legend className="text-xs font-medium text-muted-foreground">Номер ЖК на площадках (для выгрузки новостроек)</legend>
          <div className="mt-1 grid gap-2 sm:grid-cols-3">
            {([
              ['avitoDevelopmentId', 'Авито'],
              ['cianJkId', 'ЦИАН'],
              ['yandexBuildingId', 'Яндекс'],
            ] as const).map(([key, label]) => (
              <label key={key} className="text-xs text-muted-foreground">
                {label}
                <input
                  inputMode="numeric"
                  className="mt-1 w-full border rounded-lg px-3 py-2 text-sm text-foreground"
                  value={form[key]}
                  onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value.replace(/\D/g, '').slice(0, 20) }))}
                />
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Без номера Авито и ЦИАН не примут квартиры в новостройке. Номера есть в справочниках новостроек площадок.</p>
        </fieldset>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-builder-name">Застройщик текстом (если нет в списке ниже)</label>
          <input
            id="be-builder-name"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm"
            value={form.builderName}
            onChange={(e) => setForm((f) => ({ ...f, builderName: e.target.value }))}
          />
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-builder">Застройщик</label>
          <select
            id="be-builder"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-background"
            value={form.builderId}
            onChange={(e) => setForm((f) => ({ ...f, builderId: e.target.value ? Number(e.target.value) : '' }))}
          >
            <option value="">— не указан —</option>
            {builders.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <div className="mt-2 flex gap-2">
            <input
              type="text"
              className="flex-1 border rounded-lg px-3 py-1.5 text-sm"
              placeholder="Новый застройщик"
              value={newBuilder}
              onChange={(e) => setNewBuilder(e.target.value)}
            />
            <button
              type="button"
              disabled={!newBuilder.trim() || addBuilder.isPending}
              onClick={() => addBuilder.mutate()}
              className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden /> Добавить
            </button>
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">Застройщик появится в фильтре каталога, когда у него есть квартиры в продаже.</p>
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-address">Адрес</label>
          <input
            id="be-address"
            type="text"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm"
            placeholder="Анапа, ул. Терская, 88"
            value={form.address}
            onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-muted-foreground font-medium" htmlFor="be-lat">Широта</label>
            <input id="be-lat" inputMode="decimal" className="mt-1 w-full border rounded-lg px-3 py-2 text-sm" placeholder="44.8956" value={form.latitude} onChange={(e) => setCoord('latitude', e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-muted-foreground font-medium" htmlFor="be-lng">Долгота</label>
            <input id="be-lng" inputMode="decimal" className="mt-1 w-full border rounded-lg px-3 py-2 text-sm" placeholder="37.3163" value={form.longitude} onChange={(e) => setCoord('longitude', e.target.value)} />
          </div>
          {coords.kind === 'error' ? (
            <p className="col-span-2 -mt-1 text-[12px] text-destructive" role="alert">{coords.message}</p>
          ) : null}
          <p className="col-span-2 -mt-1 text-[11px] text-muted-foreground">
            Точка ЖК на карте сайта. В Яндекс.Картах нажмите на дом правой кнопкой → «Что здесь?» и скопируйте числа вида
            «44.895600, 37.316300» — их можно вставить целиком в поле «Широта», сайт сам разложит по двум полям.
          </p>
          <div className="col-span-2 -mt-1 flex flex-wrap gap-2 text-[12px]">
            {form.address.trim() ? (
              <a className="inline-flex items-center gap-1 rounded-md border px-2 py-1 hover:bg-muted" href={yandexMapsSearchUrl(form.address)} target="_blank" rel="noopener noreferrer">
                <MapPin className="h-3.5 w-3.5" aria-hidden /> Найти адрес на Яндекс.Картах
              </a>
            ) : null}
            {coords.kind === 'ok' ? (
              <a className="inline-flex items-center gap-1 rounded-md border px-2 py-1 hover:bg-muted" href={yandexMapsPointUrl(coords.lat, coords.lng)} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Проверить точку
              </a>
            ) : null}
          </div>
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-cover">Обложка</label>
          <div className="mt-1 flex items-start gap-3">
            {form.cover ? (
              <div className="w-28 shrink-0 space-y-1">
                <img src={form.cover} alt="" className="h-20 w-28 rounded-lg border object-cover" />
                <PhotoKindSelect url={form.cover} kinds={form.galleryKinds} onChange={(galleryKinds) => setForm((f) => ({ ...f, galleryKinds }))} />
              </div>
            ) : null}
            <div className="flex-1 space-y-2">
              <input id="be-cover" type="text" className="w-full border rounded-lg px-3 py-2 text-sm" placeholder="Загрузите фото или выберите «Сделать обложкой» под фото ниже" value={form.cover} onChange={(e) => setForm((f) => ({ ...f, cover: e.target.value }))} />
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-muted">
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ImagePlus className="h-4 w-4" aria-hidden />}
                Загрузить фото
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void uploadCover(e.target.files?.[0])} />
              </label>
            </div>
          </div>
        </div>
        <div>
          <label className="text-xs text-muted-foreground font-medium" htmlFor="be-housing">Тип жилья</label>
          <select
            id="be-housing"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm bg-background"
            value={form.housingType}
            onChange={(e) => setForm((f) => ({ ...f, housingType: e.target.value }))}
          >
            <option value="flat">Квартиры (жилой комплекс)</option>
            <option value="aparthotel">Апартаменты (гостиничный комплекс)</option>
            <option value="cottage">Коттеджи / коттеджный посёлок</option>
          </select>
          <p className="text-[11px] text-muted-foreground mt-1">По этому полю ЖК попадает во вкладку «Квартиры», «Апартаменты» или «Коттеджи» в каталоге.</p>
        </div>

        <fieldset className="space-y-3 rounded-xl border p-4">
          <legend className="px-1 text-sm font-semibold">Наполнение карточки (чего нет в фиде)</legend>

          <div>
            <p className="text-xs text-muted-foreground font-medium">Дополнительные фото ЖК</p>
            {form.gallery.length ? (
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                {form.gallery.map((u, i) => (
                  <div key={u + i} className="relative space-y-1">
                    <img src={u} alt="" className="h-20 w-full rounded-lg border object-cover" />
                    <PhotoKindSelect url={u} kinds={form.galleryKinds} onChange={(galleryKinds) => setForm((f) => ({ ...f, galleryKinds }))} />
                    {form.cover !== u ? (
                      <button
                        type="button"
                        className="w-full rounded-md border px-1 py-0.5 text-[11px] hover:bg-muted"
                        onClick={() => setForm((f) => ({ ...f, cover: u }))}
                      >
                        Сделать обложкой
                      </button>
                    ) : (
                      <p className="text-center text-[11px] text-muted-foreground">Обложка</p>
                    )}
                    <button
                      type="button"
                      aria-label="Убрать фото"
                      className="absolute right-1 top-1 rounded-md bg-background/90 p-1 shadow"
                      onClick={() => setForm((f) => ({ ...f, gallery: f.gallery.filter((_, j) => j !== i) }))}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-muted">
              {extraUploading === 'gallery' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ImagePlus className="h-4 w-4" aria-hidden />}
              Добавить фото
              <input type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void uploadExtra('gallery', e.target.files)} />
            </label>
            <p className="text-[11px] text-muted-foreground mt-1">
              Отметьте, что на каждом фото. Фасады сайт показывает первыми, а при двух и более видах в галерее появляются
              вкладки «Экстерьер», «Интерьер», «Ход строительства», «Планировки». Обложка — лицо ЖК в каталоге: лучше фасад.
              Галерею, изменённую здесь, синхронизация с фидом больше не перезаписывает.
            </p>
          </div>

          <div>
            <label className="text-xs text-muted-foreground font-medium" htmlFor="be-mp">Генплан — картинка</label>
            <div className="mt-1 flex items-start gap-3">
              {form.masterplanUrl ? <img src={form.masterplanUrl} alt="" className="h-20 w-28 shrink-0 rounded-lg border object-cover" /> : null}
              <div className="flex-1 space-y-2">
                <input id="be-mp" type="text" className="w-full border rounded-lg px-3 py-2 text-sm" placeholder="https://… или загрузите файл" value={form.masterplanUrl} onChange={(e) => setForm((f) => ({ ...f, masterplanUrl: e.target.value }))} />
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-muted">
                  {extraUploading === 'masterplan' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ImagePlus className="h-4 w-4" aria-hidden />}
                  Загрузить генплан
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void uploadExtra('masterplan', e.target.files)} />
                </label>
              </div>
            </div>
          </div>
          <div>
            <label className="text-xs text-muted-foreground font-medium" htmlFor="be-mp3d">Генплан 3D — ссылка от застройщика (если есть)</label>
            <input id="be-mp3d" type="url" className="mt-1 w-full border rounded-lg px-3 py-2 text-sm" placeholder="https://…" value={form.masterplan3dUrl} onChange={(e) => setForm((f) => ({ ...f, masterplan3dUrl: e.target.value }))} />
          </div>
          <div>
            <label className="text-xs text-muted-foreground font-medium" htmlFor="be-video">Видеообзоры — ссылки VK Видео, YouTube или Rutube, по одной в строке</label>
            <textarea id="be-video" className="mt-1 w-full border rounded-lg px-3 py-2 text-sm min-h-[72px]" placeholder="https://vkvideo.ru/video-123_456" value={form.videos} onChange={(e) => setForm((f) => ({ ...f, videos: e.target.value }))} />
          </div>
          <div>
            <p className="text-xs text-muted-foreground font-medium">Свои частые вопросы (идут первыми; вопросы по цене, сроку, адресу, ипотеке и эскроу сайт добавит сам)</p>
            <div className="mt-2 space-y-2">
              {form.faq.map((x, i) => (
                <div key={i} className="space-y-1.5 rounded-lg border p-2">
                  <input
                    type="text"
                    aria-label={`Вопрос ${i + 1}`}
                    className="w-full border rounded-lg px-3 py-1.5 text-sm"
                    placeholder="Вопрос"
                    value={x.q}
                    onChange={(e) => setForm((f) => ({ ...f, faq: f.faq.map((y, j) => (j === i ? { ...y, q: e.target.value } : y)) }))}
                  />
                  <textarea
                    aria-label={`Ответ ${i + 1}`}
                    className="w-full border rounded-lg px-3 py-1.5 text-sm min-h-[60px]"
                    placeholder="Ответ"
                    value={x.a}
                    onChange={(e) => setForm((f) => ({ ...f, faq: f.faq.map((y, j) => (j === i ? { ...y, a: e.target.value } : y)) }))}
                  />
                  <button type="button" className="text-xs text-destructive" onClick={() => setForm((f) => ({ ...f, faq: f.faq.filter((_, j) => j !== i) }))}>
                    Удалить вопрос
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm"
                onClick={() => setForm((f) => ({ ...f, faq: [...f.faq, { q: '', a: '' }] }))}
              >
                <Plus className="h-4 w-4" aria-hidden /> Добавить вопрос
              </button>
            </div>
          </div>
        </fieldset>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.isPromoted}
            onChange={(e) => setForm((f) => ({ ...f, isPromoted: e.target.checked }))}
          />
          Продвигаемый на главной
        </label>
        <div>
          <label className="text-xs text-muted-foreground font-medium">
            Старт продаж (дата) — для блока «Старт продаж» на главной
          </label>
          <input
            type="date"
            className="mt-1 w-full border rounded-lg px-3 py-2 text-sm"
            value={form.salesStartDate}
            onChange={(e) => setForm((f) => ({ ...f, salesStartDate: e.target.value }))}
          />
          <p className="text-[11px] text-muted-foreground mt-1">
            Очистите поле и сохраните, чтобы сбросить дату. Диапазон дат на главной задаётся в «Главная (блоки)» → «Окно дней».
          </p>
        </div>

        {/* Форма длинная — кнопка сохранения всегда под рукой */}
        <div className="sticky bottom-0 -mx-6 -mb-6 flex flex-wrap items-center gap-3 rounded-b-2xl border-t bg-background/95 px-6 py-3 backdrop-blur">
          <button
            type="button"
            disabled={!form.name.trim() || saveMutation.isPending || coords.kind === 'error'}
            onClick={() => saveMutation.mutate()}
            className="inline-flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2.5 rounded-xl text-sm font-medium disabled:opacity-50"
          >
            {saveMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Сохранить
          </button>
          {!form.name.trim() ? <span className="text-xs text-muted-foreground">Укажите название ЖК</span> : null}
          {coords.kind === 'error' ? <span className="text-xs text-destructive">Исправьте координаты</span> : null}
          {saveMutation.isError ? (
            <p className="w-full text-sm text-destructive" role="alert">{adminErrorText(saveMutation.error)}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Что на фото: метка для вкладок галереи и порядка «фасады первыми» */
function PhotoKindSelect({ url, kinds, onChange }: { url: string; kinds: GalleryKinds; onChange: (next: GalleryKinds) => void }) {
  const value = kindOf(url, kinds) ?? '';
  return (
    <select
      aria-label="Что на фото"
      className="w-full rounded-md border bg-background px-1 py-0.5 text-[11px]"
      value={value}
      onChange={(e) => {
        // Убираем прежнюю метку этого фото (могла быть записана адресом с доменом или без)
        const next = Object.fromEntries(Object.entries(kinds).filter(([k, v]) => kindOf(url, { [k]: v }) === null));
        if (e.target.value) next[url] = e.target.value as GalleryKind;
        else delete next[url];
        onChange(next);
      }}
    >
      <option value="">Что на фото?</option>
      {GALLERY_KINDS.map((k) => (
        <option key={k} value={k}>
          {GALLERY_KIND_LABEL[k]}
        </option>
      ))}
    </select>
  );
}
