import { useMemo } from 'react';
import { settingOptional, useSiteSettings } from '@/redesign/hooks/useSiteSettings';
import { parseMortgagePrograms, type MortgageProgram } from '@/redesign/components/mortgage/mortgage-math';

/** Ипотечные программы — те же, что у калькулятора: из `mortgage_programs_json`, иначе по умолчанию. */
export function useMortgagePrograms(): MortgageProgram[] {
  const { data: settings } = useSiteSettings();
  const raw = settingOptional(settings, 'mortgage_programs_json');
  return useMemo(() => parseMortgagePrograms(raw), [raw]);
}
