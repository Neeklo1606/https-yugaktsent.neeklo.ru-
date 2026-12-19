import { describe, expect, it } from 'vitest';
import { applyKindDefaults, makeEmptyWizardDraft } from './listingWizardDraft';
import { draftToServerPayload, serverPayloadToDraft } from './listingWizardHydration';
import { buildAiDescriptionFacts } from './listingAiFacts';

const refs = { regions: [{ id: 1, name: 'Краснодар' }], blocks: [], roomTypes: [{ id: 5, name: '2-комнатная' }], finishings: [] };

function landDraft() {
  const d = applyKindDefaults(makeEmptyWizardDraft(), 'LAND');
  d.regionId = 1;
  d.price = '3500000';
  d.land.areaSotki = '6';
  d.land.permittedUse = 'ИЖС';
  d.land.commGas = true;
  d.land.cadastralNumber = '23:43:0000000:123';
  d.seller.fullName = 'Петров Пётр';
  d.seller.phone = '+79990001122';
  d.title = 'Участок 6 соток';
  d.description = 'Ровный участок';
  return d;
}

describe('факты для описания с ИИ', () => {
  it('параметры участка есть, данных продавца и кадастрового номера нет', () => {
    const f = buildAiDescriptionFacts(landDraft(), refs);
    expect(f.city).toBe('Краснодар');
    expect(f.params).toContainEqual({ label: 'Газ', value: 'есть' });
    const json = JSON.stringify(f);
    expect(json).not.toContain('Петров');
    expect(json).not.toContain('79990001122');
    expect(json).not.toContain('23:43');
  });
  it('справочники превращаются в названия', () => {
    const d = applyKindDefaults(makeEmptyWizardDraft(), 'APARTMENT');
    d.apartment.roomTypeId = '5';
    expect(buildAiDescriptionFacts(d, refs).params.some((p) => p.value === '2-комнатная')).toBe(true);
  });
});

describe('черновик участка', () => {
  it('заголовок, описание, ВРИ и коммуникации переживают сохранение на сервер', () => {
    const payload = draftToServerPayload(landDraft());
    const back = serverPayloadToDraft(payload, {
      listingId: 1, version: 2, visibility: 'DRAFT', moderationNote: null, isPendingRevision: false, updatedAt: '2026-12-19T00:00:00Z', wizardStep: 5,
    });
    expect(back.title).toBe('Участок 6 соток');
    expect(back.description).toBe('Ровный участок');
    expect(back.land).toMatchObject({ permittedUse: 'ИЖС', commGas: true });
  });
});
