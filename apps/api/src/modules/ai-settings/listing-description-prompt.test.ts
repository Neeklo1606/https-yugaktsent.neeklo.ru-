import { describe, expect, it } from 'vitest';
import { buildListingDescriptionPrompt, tidyGeneratedDescription } from './listing-description-prompt';

describe('промпт описания объекта', () => {
  it('содержит только переданные факты, без пустых строк', () => {
    const p = buildListingDescriptionPrompt({
      kindLabel: 'Участок',
      city: 'Динская',
      price: '1 500 000',
      params: [{ label: 'Площадь', value: '6 сот.' }, { label: 'ВРИ', value: '' }],
    });
    expect(p).toContain('Тип объекта: Участок');
    expect(p).toContain('Площадь: 6 сот.');
    expect(p).not.toContain('ВРИ');
  });
  it('убирает «Описание:» и кавычки вокруг ответа', () => {
    expect(tidyGeneratedDescription('Описание: «Уютный дом.»')).toBe('Уютный дом.');
  });
});
