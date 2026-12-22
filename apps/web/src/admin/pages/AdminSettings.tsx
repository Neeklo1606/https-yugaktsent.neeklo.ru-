import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Settings, Loader2, CheckCircle2, Plus, Trash2, Percent } from 'lucide-react';
import { apiGet, apiPut } from '@/lib/api';
import { toast } from '@/components/ui/sonner';
import { adminErrorText } from '@/admin/lib/admin-error';
import {
  MORTGAGE_BANKS_KEY,
  MORTGAGE_PROGRAMS_KEY,
  jsonSettingError,
  parseRateRows,
  serializeRateRows,
  type RateRow,
} from '@/admin/lib/mortgage-settings-form';

type SettingRow = { id: number; key: string; value: string; groupName: string; label: string; fieldType: string };
type GroupedSettings = Record<string, SettingRow[]>;

const GROUP_NAMES: Record<string, string> = {
  company: 'Компания и реквизиты',
  contacts: 'Контакты',
  social: 'Социальные сети',
  map: 'Офис на карте',
  mortgage: 'Ипотека',
  general: 'Общие',
  geo: 'Город по умолчанию',
  seo: 'SEO: заголовок и описание сайта для поисковиков',
  seo_landings: 'SEO-тексты страниц каталога',
  homepage: 'Главная страница: блоки и подписи',
  legal: 'Юридическая информация',
  integrations: 'Интеграции (ключи — удобнее в «Ключи и подключения»)',
  analytics: 'Аналитика и подтверждение сайта',
};

/** То, что заказчик меняет сам; остальное — под «Дополнительно» */
const MAIN_GROUPS = ['company', 'contacts', 'social', 'map', 'legal'];
const MORTGAGE_KEYS = new Set([MORTGAGE_PROGRAMS_KEY, MORTGAGE_BANKS_KEY]);

export default function AdminSettings() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin', 'content', 'settings'],
    queryFn: () => apiGet<GroupedSettings>('/admin/content/settings'),
    staleTime: 60_000,
  });

  const [values, setValues] = useState<Record<string, string>>({});
  const [programs, setPrograms] = useState<RateRow[]>([]);
  const [banks, setBanks] = useState<RateRow[]>([]);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!data) return;
    const flat: Record<string, string> = {};
    for (const rows of Object.values(data)) {
      for (const r of rows) flat[r.key] = r.value;
    }
    setValues(flat);
    setPrograms(parseRateRows(flat[MORTGAGE_PROGRAMS_KEY]));
    setBanks(parseRateRows(flat[MORTGAGE_BANKS_KEY]));
  }, [data]);

  const allRows = data ? Object.values(data).flat() : [];
  const hasMortgageRows = allRows.some((r) => MORTGAGE_KEYS.has(r.key));

  const mutation = useMutation({
    mutationFn: async () => {
      const next = { ...values };
      if (hasMortgageRows) {
        const p = serializeRateRows(programs, { withNote: true });
        if (p.error) throw new Error(`Ипотечные программы: ${p.error}`);
        const b = serializeRateRows(banks, { withNote: false });
        if (b.error) throw new Error(`Банки: ${b.error}`);
        next[MORTGAGE_PROGRAMS_KEY] = p.value;
        next[MORTGAGE_BANKS_KEY] = b.value;
      }
      for (const r of allRows) {
        if (MORTGAGE_KEYS.has(r.key) || (!r.key.endsWith('_json') && r.key !== 'home_banners')) continue;
        const err = jsonSettingError(r.label, next[r.key] ?? '');
        if (err) throw new Error(err);
      }
      // Отправляем только то, что поменяли: меньше шансов затереть правку из другого раздела
      const original = new Map(allRows.map((r) => [r.key, r.value]));
      const payload = Object.entries(next)
        .filter(([key, value]) => original.has(key) && original.get(key) !== value)
        .map(([key, value]) => ({ key, value }));
      if (!payload.length) return null;
      return apiPut('/admin/content/settings', payload);
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['admin', 'content', 'settings'] });
      qc.invalidateQueries({ queryKey: ['content', 'settings'] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      toast.success(res === null ? 'Изменений нет' : 'Настройки сохранены', {
        description: res === null ? undefined : 'Сайт покажет новые данные после обновления страницы.',
      });
    },
    onError: (e) => toast.error('Не удалось сохранить', { description: adminErrorText(e) }),
  });

  if (isLoading) {
    return (
      <div className="p-6 flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  // Метро в Анапе нет и по ТЗ не выводится — шаблоны «у метро» в настройках не показываем
  const groups = data
    ? Object.entries(data)
        .map(([group, rows]) => [group, rows.filter((r) => !r.key.includes('subway') && !MORTGAGE_KEYS.has(r.key))] as const)
        .filter(([, rows]) => rows.length > 0)
    : [];
  const mainGroups = groups
    .filter(([g]) => MAIN_GROUPS.includes(g))
    .sort(([a], [b]) => MAIN_GROUPS.indexOf(a) - MAIN_GROUPS.indexOf(b));
  const extraGroups = groups.filter(([g]) => !MAIN_GROUPS.includes(g));

  const saveButton = (
    <button
      type="button"
      onClick={() => mutation.mutate()}
      disabled={mutation.isPending || !data}
      className="inline-flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2.5 rounded-xl text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50"
    >
      {mutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : saved ? <CheckCircle2 className="w-4 h-4" /> : <Settings className="w-4 h-4" />}
      {saved ? 'Сохранено' : 'Сохранить'}
    </button>
  );

  const renderGroup = ([group, rows]: readonly [string, SettingRow[]]) => (
    <div key={group} className="bg-background border rounded-2xl p-6">
      <h2 className="text-base font-semibold mb-4 flex items-center gap-2">
        <Settings className="w-4 h-4 text-muted-foreground" />
        {GROUP_NAMES[group] ?? group}
      </h2>
      <div className="space-y-4">
        {rows.map((row) => (
          <SettingField key={row.key} row={row} value={values[row.key] ?? ''} onChange={(v) => setValues((s) => ({ ...s, [row.key]: v }))} />
        ))}
      </div>
    </div>
  );

  return (
    <div className="p-6 max-w-4xl pb-24">
      <div className="flex items-center justify-between mb-2">
        <h1 className="text-2xl font-bold">Настройки сайта</h1>
        {saveButton}
      </div>
      <p className="mb-6 text-sm text-muted-foreground">
        Телефоны, адрес, реквизиты и ставки ипотеки. После правки нажмите «Сохранить» — внизу или вверху страницы.
      </p>

      {isError ? (
        <div className="bg-destructive/10 text-destructive text-sm rounded-xl p-4 mb-4" role="alert">
          Не удалось загрузить настройки: {adminErrorText(error, 'ошибка сети')}{' '}
          <button type="button" className="underline" onClick={() => void refetch()}>
            Повторить
          </button>
        </div>
      ) : null}

      {mutation.isError && (
        <div className="bg-destructive/10 text-destructive text-sm rounded-xl p-4 mb-4" role="alert">
          {adminErrorText(mutation.error)}
        </div>
      )}

      {!isError && groups.length === 0 && (
        <div className="bg-background border rounded-2xl p-8 text-center text-sm text-muted-foreground">
          Настройки не найдены. Обратитесь к разработчику сайта.
        </div>
      )}

      <div className="space-y-6">
        {mainGroups.map(renderGroup)}

        {hasMortgageRows ? (
          <div className="bg-background border rounded-2xl p-6 space-y-6">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-2">
                <Percent className="w-4 h-4 text-muted-foreground" />
                Ипотека
              </h2>
              <p className="mt-1 text-[13px] text-muted-foreground">
                Эти ставки показывает ипотечный калькулятор на сайте.
              </p>
            </div>
            <RateTable
              title="Ипотечные программы"
              hint="Пока список пустой, калькулятор показывает программы по умолчанию, заданные разработчиком. Добавьте хотя бы одну строку — и сайт будет показывать только ваш список. Льготные программы (семейная, IT и другие) калькулятор не показывает: их подтверждает банк для конкретного лота."
              rows={programs}
              onChange={setPrograms}
              withNote
              addLabel="Добавить программу"
            />
            <RateTable
              title="Банки-партнёры"
              hint="Необязательно. Пока список пустой, блок банков в калькуляторе не показывается — ставки банков сайт не придумывает."
              rows={banks}
              onChange={setBanks}
              withNote={false}
              addLabel="Добавить банк"
            />
          </div>
        ) : null}

        {extraGroups.length > 0 ? (
          <details className="rounded-2xl border bg-muted/20">
            <summary className="cursor-pointer px-6 py-4 text-sm font-medium text-muted-foreground hover:text-foreground">
              Дополнительно: SEO, блоки главной, аналитика, служебные настройки
            </summary>
            <div className="space-y-6 border-t p-4">
              <p className="text-[13px] text-muted-foreground">
                Обычно здесь ничего менять не нужно. Поля с текстом в фигурных скобках (JSON) правьте только по согласованию с разработчиком.
              </p>
              {extraGroups.map(renderGroup)}
            </div>
          </details>
        ) : null}
      </div>

      <div className="sticky bottom-0 mt-6 flex justify-end border-t bg-background/95 py-3 backdrop-blur">{saveButton}</div>
    </div>
  );
}

function SettingField({ row, value, onChange }: { row: SettingRow; value: string; onChange: (v: string) => void }) {
  const id = `st-${row.key}`;
  return (
    <div>
      <label htmlFor={row.fieldType === 'BOOLEAN' ? undefined : id} className="text-sm font-medium mb-1 block">
        {row.label}
      </label>
      {row.fieldType === 'TEXTAREA' ? (
        <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} className="border rounded-xl px-3 py-2 text-sm w-full bg-background min-h-[80px]" />
      ) : row.fieldType === 'BOOLEAN' ? (
        <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" checked={value === 'true'} onChange={(e) => onChange(e.target.checked ? 'true' : 'false')} className="rounded border-input" />
          <span className="text-muted-foreground">включено</span>
        </label>
      ) : row.fieldType === 'SECRET' ? (
        <input
          id={id}
          type="password"
          autoComplete="new-password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Вставьте токен"
          className="border rounded-xl px-3 py-2 text-sm w-full bg-background font-mono"
        />
      ) : (
        <input
          id={id}
          type={row.fieldType === 'EMAIL' ? 'email' : row.fieldType === 'PHONE' ? 'tel' : 'text'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="border rounded-xl px-3 py-2 text-sm w-full bg-background"
        />
      )}
      <p className="text-[10px] text-muted-foreground/70 mt-0.5 font-mono">{row.key}</p>
    </div>
  );
}

function RateTable({
  title,
  hint,
  rows,
  onChange,
  withNote,
  addLabel,
}: {
  title: string;
  hint: string;
  rows: RateRow[];
  onChange: (rows: RateRow[]) => void;
  withNote: boolean;
  addLabel: string;
}) {
  const set = (i: number, patch: Partial<RateRow>) => onChange(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  return (
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-0.5 text-[12px] text-muted-foreground">{hint}</p>
      <div className="mt-3 space-y-2">
        {rows.length > 0 ? (
          <div className="hidden gap-2 text-[11px] text-muted-foreground sm:flex">
            <span className="flex-1">Название</span>
            <span className="w-24">Ставка, %</span>
            {withNote ? <span className="flex-1">Примечание (необязательно)</span> : null}
            <span className="w-9" />
          </div>
        ) : null}
        {rows.map((r, i) => (
          <div key={i} className="flex flex-wrap gap-2 sm:flex-nowrap">
            <input
              aria-label={`${title}: название, строка ${i + 1}`}
              placeholder="Например: Базовая"
              value={r.name}
              onChange={(e) => set(i, { name: e.target.value })}
              className="h-9 flex-1 rounded-lg border px-3 text-sm"
            />
            <input
              aria-label={`${title}: ставка, строка ${i + 1}`}
              placeholder="6"
              inputMode="decimal"
              value={r.rate}
              onChange={(e) => set(i, { rate: e.target.value })}
              className="h-9 w-24 rounded-lg border px-3 text-sm"
            />
            {withNote ? (
              <input
                aria-label={`${title}: примечание, строка ${i + 1}`}
                placeholder="для семей с детьми"
                value={r.note}
                onChange={(e) => set(i, { note: e.target.value })}
                className="h-9 flex-1 rounded-lg border px-3 text-sm"
              />
            ) : null}
            <button
              type="button"
              aria-label={`Удалить строку ${i + 1}`}
              onClick={() => onChange(rows.filter((_, k) => k !== i))}
              className="grid h-9 w-9 place-items-center rounded-lg text-destructive hover:bg-destructive/10"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => onChange([...rows, { name: '', rate: '', note: '' }])}
          className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm hover:bg-muted"
        >
          <Plus className="h-4 w-4" /> {addLabel}
        </button>
      </div>
    </div>
  );
}
