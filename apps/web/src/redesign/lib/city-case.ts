const LOCATIVE: Record<string, string> = {
  Анапа: 'Анапе',
  Новороссийск: 'Новороссийске',
  Краснодар: 'Краснодаре',
  Майкоп: 'Майкопе',
  Геленджик: 'Геленджике',
  Сочи: 'Сочи',
};

/** «в Анапе», «в Краснодаре»: предложный падеж названия города для подписей «… в городе». */
export function cityLocative(name: string | null | undefined): string | null {
  const n = name?.trim();
  if (!n) return null;
  if (LOCATIVE[n]) return LOCATIVE[n];
  // Несклоняемые и составные названия оставляем как есть
  if (/[\s-]/.test(n)) return n;
  if (/а$/.test(n)) return `${n.slice(0, -1)}е`;
  if (/[бвгджзклмнпрстфхцчшщ]$/i.test(n)) return `${n}е`;
  return n;
}
