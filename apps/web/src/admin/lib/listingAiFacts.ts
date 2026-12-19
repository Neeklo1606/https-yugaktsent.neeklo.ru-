import { LISTING_FIELD_REGISTRY } from '@lg/shared';
import type { ListingWizardDraft } from '@/admin/lib/listingWizardDraft';
import { listingWizardKindLabels } from '@/admin/lib/listingWizardConfig';

type RefOpt = { id: number; name: string };
type Refs = { regions: RefOpt[]; blocks: RefOpt[]; roomTypes: RefOpt[]; finishings: RefOpt[] };

/** Внутренние поля учёта: в объявлении и в запросе к модели не нужны. */
const SKIP = new Set(['description', 'cadastralNumber', 'number', 'buildingName', 'houseNumber']);

/** Факты об объекте для модели. Имя, телефон и адрес продавца сюда не попадают никогда. */
export function buildAiDescriptionFacts(draft: ListingWizardDraft, refs: Refs) {
  const kind = draft.kind ?? 'APARTMENT';
  const params: Array<{ label: string; value: string }> = [];
  for (const f of LISTING_FIELD_REGISTRY[kind]) {
    if (SKIP.has(f.key)) continue;
    const raw = (draft[f.group] as Record<string, string | boolean>)[f.key];
    if (raw === true) params.push({ label: f.label, value: 'есть' });
    if (typeof raw !== 'string' || !raw.trim() || raw === 'auto') continue;
    const list = f.refKey === 'room-types' ? refs.roomTypes : f.refKey === 'finishings' ? refs.finishings : null;
    const value = list
      ? list.find((x) => String(x.id) === raw)?.name
      : f.options
        ? (f.options.find((o) => o.value === raw)?.label ?? raw)
        : raw.trim();
    if (value) params.push({ label: f.label.slice(0, 80), value: value.slice(0, 200) });
  }
  return {
    kindLabel: listingWizardKindLabels[kind].title,
    city: refs.regions.find((r) => r.id === draft.regionId)?.name,
    address: draft.address.trim().slice(0, 300) || undefined,
    complexName: refs.blocks.find((b) => String(b.id) === draft.blockId)?.name,
    price: draft.price.trim().slice(0, 40) || undefined,
    params,
    notes: draft.title.trim() || undefined,
  };
}
