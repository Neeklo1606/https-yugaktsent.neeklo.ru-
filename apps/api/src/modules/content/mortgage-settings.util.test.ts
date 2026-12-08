import { describe, expect, it } from 'vitest';
import { mortgageSettingError } from './mortgage-settings.util';
import { DEFAULT_MORTGAGE_SITE_SETTINGS } from './content-defaults';

describe('ипотечные настройки', () => {
  it('сид: две строки в группе «mortgage», пустые — сайт берёт значения по умолчанию', () => {
    expect(DEFAULT_MORTGAGE_SITE_SETTINGS.map((r) => [r.key, r.groupName, r.value])).toEqual([
      ['mortgage_programs_json', 'mortgage', ''],
      ['mortgage_banks_json', 'mortgage', ''],
    ]);
  });
  it('пусто и правильный список проходят', () => {
    expect(mortgageSettingError('mortgage_programs_json', '')).toBeNull();
    expect(mortgageSettingError('mortgage_programs_json', '[{"name":"Семейная","rate":6,"note":"с детьми"}]')).toBeNull();
    expect(mortgageSettingError('mortgage_banks_json', '[{"name":"Сбер","rate":5.9}]')).toBeNull();
  });
  it('другие ключи не проверяет', () => {
    expect(mortgageSettingError('phone_main', '{')).toBeNull();
  });
  it('битые данные — понятная ошибка', () => {
    expect(mortgageSettingError('mortgage_programs_json', '{')).toMatch(/повреждены/);
    expect(mortgageSettingError('mortgage_programs_json', '{"a":1}')).toMatch(/список/);
    expect(mortgageSettingError('mortgage_banks_json', '[{"name":"","rate":5}]')).toMatch(/название/);
    expect(mortgageSettingError('mortgage_banks_json', '[{"name":"Сбер","rate":"5"}]')).toMatch(/ставка/);
    expect(mortgageSettingError('mortgage_banks_json', '[{"name":"Сбер","rate":150}]')).toMatch(/ставка/);
  });
});
