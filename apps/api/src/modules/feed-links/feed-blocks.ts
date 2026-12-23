import { SiteSettingFieldType } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { FEED_BLOCK_IDS_SETTING, INTEGRATIONS_SITE_SETTINGS_GROUP } from '../content/content-defaults';

/**
 * ЖК, которые пришли из фидов застройщиков. Их квартиры хранятся с тем же dataSource = MANUAL, что и
 * добавленные вручную, а после удаления фида остаются на сайте. Поэтому список накапливается: ЖК не должен
 * стать «объектом агентства» из-за удаления, переименования или переноса фида.
 * Вызывать перед изменением и удалением фида и при сборке выгрузки.
 */
export async function rememberFeedBlockIds(prisma: PrismaService): Promise<number[]> {
  const [links, row] = await Promise.all([
    prisma.feedLink.findMany({ select: { regionId: true, name: true, blockName: true } }),
    prisma.siteSetting.findUnique({ where: { key: FEED_BLOCK_IDS_SETTING }, select: { value: true } }),
  ]);
  const saved = (row?.value ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const blocks = links.length
    ? await prisma.block.findMany({
        where: { OR: links.map((l) => ({ regionId: l.regionId, name: (l.blockName || l.name).trim() })) },
        select: { id: true },
      })
    : [];
  const ids = [...new Set([...saved, ...blocks.map((b) => b.id)])];
  if (ids.length > saved.length) {
    const value = ids.join(',');
    await prisma.siteSetting.upsert({
      where: { key: FEED_BLOCK_IDS_SETTING },
      update: { value },
      create: {
        key: FEED_BLOCK_IDS_SETTING,
        value,
        groupName: INTEGRATIONS_SITE_SETTINGS_GROUP,
        label: 'ЖК из фидов застройщиков (заполняется само)',
        fieldType: SiteSettingFieldType.TEXT,
        sortOrder: 90,
      },
    });
  }
  return ids;
}
