import { describe, expect, it } from 'vitest';
import { BUDGET_PRESETS, activeBudgetPreset, customBudgetLabel, toggleBudgetPreset } from './quick-pick';

describe('quick-pick: бюджет чипами', () => {
  it('диапазоны идут подряд, без дыр и наложений', () => {
    for (let i = 1; i < BUDGET_PRESETS.length; i++) {
      expect(BUDGET_PRESETS[i].min).toBe(BUDGET_PRESETS[i - 1].max);
    }
    expect(BUDGET_PRESETS[0].min).toBeUndefined();
    expect(BUDGET_PRESETS[BUDGET_PRESETS.length - 1].max).toBeUndefined();
  });

  it('узнаёт выбранный диапазон', () => {
    expect(activeBudgetPreset({})).toBeNull();
    expect(activeBudgetPreset({ priceMax: 5_000_000 })).toBe('to-5');
    expect(activeBudgetPreset({ priceMin: 5_000_000, priceMax: 8_000_000 })).toBe('5-8');
    expect(activeBudgetPreset({ priceMin: 12_000_000 })).toBe('from-12');
    expect(activeBudgetPreset({ priceMin: 6_000_000, priceMax: 8_000_000 })).toBeNull();
  });

  it('нажатие выбирает диапазон, повторное — снимает', () => {
    const picked = toggleBudgetPreset({}, '8-12');
    expect(picked).toEqual({ priceMin: 8_000_000, priceMax: 12_000_000 });
    expect(toggleBudgetPreset(picked, '8-12')).toEqual({ priceMin: undefined, priceMax: undefined });
    // Смена диапазона заменяет обе границы, а не одну
    expect(toggleBudgetPreset(picked, 'to-5')).toEqual({ priceMin: undefined, priceMax: 5_000_000 });
  });

  it('неизвестный диапазон ничего не меняет', () => {
    const cur = { priceMin: 1, priceMax: 2 };
    expect(toggleBudgetPreset(cur, 'nope')).toBe(cur);
  });

  it('цена, введённая вручную, подписывается отдельно', () => {
    expect(customBudgetLabel({})).toBeNull();
    expect(customBudgetLabel({ priceMax: 5_000_000 })).toBeNull();
    expect(customBudgetLabel({ priceMax: 7_500_000 })).toBe('до 7,5 млн');
    expect(customBudgetLabel({ priceMin: 6_000_000 })).toBe('от 6 млн');
    expect(customBudgetLabel({ priceMin: 6_000_000, priceMax: 9_000_000 })).toBe('6–9 млн');
  });
});
