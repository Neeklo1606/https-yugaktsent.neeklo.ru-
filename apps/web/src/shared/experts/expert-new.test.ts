import { describe, expect, it } from 'vitest';
import { newExpertProfile, slugifyExpertName } from './expert-profile';

describe('новый сотрудник', () => {
  it('адрес страницы из имени латиницей', () => {
    expect(slugifyExpertName('Анна Петрова')).toBe('anna-petrova');
    expect(slugifyExpertName('  Щукин   Илья ')).toBe('shchukin-ilya');
    expect(slugifyExpertName('!!!')).toBe('sotrudnik');
  });

  it('занятый адрес получает номер', () => {
    expect(newExpertProfile('Анна Петрова', ['anna-petrova']).slug).toBe('anna-petrova-2');
    expect(newExpertProfile('Анна Петрова', ['anna-petrova', 'anna-petrova-2']).slug).toBe('anna-petrova-3');
  });

  it('черновик, который после публикации попадёт в «Команду»', () => {
    const p = newExpertProfile(' Анна  Петрова ', []);
    expect(p).toMatchObject({ fullName: 'Анна Петрова', published: false, showOnTeamPage: true, primaryCta: 'lead_form' });
    expect(p.phones).toEqual([]);
  });
});
