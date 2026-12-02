import { formatArea } from '@/redesign/lib/listing-format';
import { Link } from 'react-router-dom';
import { Layers, MapPin, Paintbrush, Ruler, ChefHat, Sofa } from 'lucide-react';
import type { Apartment, Building, ResidentialComplex } from '@/redesign/data/types';
import type { ApartmentFacts } from '@/redesign/lib/apartment-page-facts';
import { cn } from '@/lib/utils';

type SpecItem = {
  icon: typeof Layers;
  label: string;
  value: string;
};

type Props = {
  apartment: Apartment;
  building: Building;
  complex: ResidentialComplex;
  roomLabel: string;
  /** Настоящие поля источника (без подстановок): корпус/секция, срок, кухня, жилая площадь */
  facts?: ApartmentFacts | null;
};

function clean(value: string | null | undefined): string | null {
  if (value == null) return null;
  const t = String(value).trim();
  if (!t || t === '—' || t === 'undefined') return null;
  return t;
}

const ApartmentCharacteristics = ({ apartment, building, complex, roomLabel, facts }: Props) => {
  const floor = facts ? facts.floor : apartment.floor > 0 ? apartment.floor : null;
  const floorsTotal = facts ? facts.floorsTotal : apartment.totalFloors > 0 ? apartment.totalFloors : null;
  const floorValue = floor != null ? (floorsTotal != null ? `${floor} из ${floorsTotal}` : String(floor)) : null;
  // С facts кухня только настоящая (не «15 % площади» из маппера)
  const kitchen = facts ? facts.kitchenArea : apartment.kitchenArea > 0 ? apartment.kitchenArea : null;
  // Отделка как у застройщика («Предчистовая»), а не сжатая до вариантов фильтра
  const finishing = facts?.finishingName ?? (apartment.finishing && apartment.finishing !== '—' ? apartment.finishing : null);

  const primary: SpecItem[] = [
    { icon: Layers, label: 'Комнатность', value: roomLabel },
    { icon: Ruler, label: 'Общая площадь', value: formatArea(apartment.area) },
    facts?.livingArea ? { icon: Sofa, label: 'Жилая площадь', value: formatArea(facts.livingArea) } : null,
    kitchen ? { icon: ChefHat, label: 'Кухня', value: formatArea(kitchen) } : null,
    // Этаж не повторяем плашкой: он уже в фактах карточки цены на первом экране (и в таблице «Объект»)
    finishing ? { icon: Paintbrush, label: 'Отделка', value: finishing } : null,
  ].filter((x): x is SpecItem => x != null);

  // Корпус и секция: если секция есть в названии корпуса («Литер 16.1, секция 3»),
  // поле секции из импорта (там часто «1» для всех) не используем.
  const objectRows = (
    facts
      ? [
          { label: 'Корпус', value: clean(facts.korpus) ?? clean(building.name) },
          { label: 'Секция', value: clean(facts.section) },
          { label: 'Номер', value: clean(facts.number) },
          { label: 'Этаж', value: floorValue },
          { label: 'Срок сдачи', value: clean(facts.deadline) ?? clean(building.deadline) },
          { label: 'Высота потолков', value: facts.ceilingHeight ? `${String(facts.ceilingHeight).replace('.', ',')} м` : null },
          { label: 'Застройщик', value: clean(complex.builder) },
        ]
      : [
          { label: 'Корпус', value: clean(building.name) },
          { label: 'Номер', value: clean(apartment.number) },
          { label: 'Этаж', value: floorValue },
          { label: 'Срок сдачи', value: clean(building.deadline) },
          { label: 'Застройщик', value: clean(complex.builder) },
        ]
  ).filter((r) => r.value);

  const locationRows = [
    { label: 'ЖК', value: complex.name, href: `/complex/${complex.slug}` },
    { label: 'Адрес', value: clean(complex.address) },
    // Метро не выводим (ТЗ v3); район подписываем как «Локация»
    { label: 'Локация', value: clean(complex.district) },
  ].filter((r): r is { label: string; value: string; href?: string } => Boolean(r?.value));

  return (
    <section id="characteristics" className="scroll-mt-32 space-y-4">
      <div>
        <h2 className="text-lg sm:text-xl font-bold">Характеристики</h2>
        <p className="text-sm text-muted-foreground mt-1">Основные параметры объекта</p>
      </div>

      {/* Плашки переносятся по ширине: «Предчистовая» целиком и на 375 px */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
        {primary.map((item, i) => (
          <div
            key={item.label}
            className={cn(
              'min-w-0 rounded-xl border border-border bg-card p-3 sm:p-4',
              // Нечётное число карточек в две колонки: последняя — на всю ширину, без дыры
              primary.length % 2 === 1 && i === primary.length - 1 && 'col-span-2 sm:col-span-1',
            )}
          >
            <item.icon className="h-4 w-4 text-muted-foreground mb-2" />
            <p className="text-xs text-muted-foreground">{item.label}</p>
            <p className="text-sm font-semibold mt-0.5 break-words first-letter:uppercase">{item.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <p className="px-4 py-3 text-sm font-semibold border-b border-border bg-muted/20">Объект</p>
          {objectRows.map((row, i) => (
            <div
              key={row.label}
              className={cn(
                'flex justify-between gap-4 px-4 py-2.5 text-sm',
                i > 0 && 'border-t border-border',
              )}
            >
              <span className="text-muted-foreground">{row.label}</span>
              <span className="font-medium text-right">{row.value}</span>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <p className="px-4 py-3 text-sm font-semibold border-b border-border bg-muted/20 flex items-center gap-1.5">
            <MapPin className="h-4 w-4" />
            Расположение
          </p>
          {locationRows.map((row, i) => (
            <div
              key={row.label}
              className={cn(
                'flex justify-between gap-4 px-4 py-2.5 text-sm',
                i > 0 && 'border-t border-border',
              )}
            >
              <span className="text-muted-foreground shrink-0">{row.label}</span>
              {'href' in row && row.href ? (
                <Link to={row.href} className="relative font-medium text-primary hover:underline text-right after:absolute after:-inset-x-2 after:-inset-y-2.5 after:content-['']">
                  {row.value}
                </Link>
              ) : (
                <span className="font-medium text-right">{row.value}</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};

export default ApartmentCharacteristics;
