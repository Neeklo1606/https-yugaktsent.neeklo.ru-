import { describe, expect, it } from 'vitest';
import { galleryTabs, kindOf, parseGalleryKinds, sortByGalleryKind } from './gallery-kinds';

const kinds = parseGalleryKinds({
  '/uploads/media/ext.jpg': 'exterior',
  'https://a.ru/uploads/media/int.jpg': 'interior',
  '/uploads/media/plan.jpg': 'plan',
  '/uploads/media/bad.jpg': 'kitchen',
});

describe('gallery-kinds', () => {
  it('отбрасывает неизвестные метки', () => {
    expect(Object.keys(kinds)).toHaveLength(3);
  });
  it('сопоставляет адрес с доменом и без', () => {
    expect(kindOf('https://site.ru/uploads/media/ext.jpg', kinds)).toBe('exterior');
    expect(kindOf('/uploads/media/int.jpg', kinds)).toBe('interior');
    expect(kindOf('/uploads/media/none.jpg', kinds)).toBeNull();
  });
  it('фасады первыми, без метки — до планировок, порядок внутри группы сохранён', () => {
    const imgs = ['/uploads/media/int.jpg', '/uploads/media/plan.jpg', '/uploads/media/n1.jpg', '/uploads/media/ext.jpg', '/uploads/media/n2.jpg'];
    expect(sortByGalleryKind(imgs, kinds)).toEqual([
      '/uploads/media/ext.jpg',
      '/uploads/media/int.jpg',
      '/uploads/media/n1.jpg',
      '/uploads/media/n2.jpg',
      '/uploads/media/plan.jpg',
    ]);
  });
  it('без меток порядок не меняется', () => {
    expect(sortByGalleryKind(['b', 'a'], {})).toEqual(['b', 'a']);
  });
  it('вкладки только при двух и более видах', () => {
    expect(galleryTabs(['/uploads/media/ext.jpg', '/uploads/media/int.jpg', '/uploads/media/x.jpg'], kinds)).toEqual([
      { kind: 'exterior', count: 1 },
      { kind: 'interior', count: 1 },
    ]);
    expect(galleryTabs(['/uploads/media/ext.jpg'], kinds)).toEqual([]);
  });
});
