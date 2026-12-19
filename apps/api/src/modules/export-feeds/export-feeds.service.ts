import { Injectable, Logger } from '@nestjs/common';
import { ListingStatus, ListingVisibility, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  type ExportAgent,
  type ExportKind,
  type ExportOffer,
  type FeedBuildResult,
  buildAvitoFeed,
  buildCianFeed,
  buildYandexRealtyFeed,
} from './export-feeds.builders';

export const EXPORT_FEEDS = ['yandex', 'avito', 'cian'] as const;
export type ExportFeedName = (typeof EXPORT_FEEDS)[number];

/** Кэш фида: площадки забирают его раз в 1–24 часа, пересобирать на каждый запрос незачем. */
const CACHE_TTL_MS = 30 * 60 * 1000;
/** Потолок объектов в одном фиде (страховка от выгрузки всех квартир застройщиков разом). */
const MAX_OFFERS = 5000;

export const EXPORT_SCOPE_SETTING = 'export_feeds_scope';

const PUBLIC_WHERE: Prisma.ListingWhereInput = {
  visibility: ListingVisibility.PUBLIC,
  isPublished: true,
  status: { in: [ListingStatus.ACTIVE, ListingStatus.RESERVED] },
};

const num = (v: Prisma.Decimal | number | string | null | undefined): number | null => {
  if (v == null) return null;
  const n = Number(v.toString());
  return Number.isFinite(n) ? n : null;
};

/** «2-комнатная», «2к», «Студия» → число комнат / студия. */
export function roomsFromName(name?: string | null): { rooms: number | null; studio: boolean } {
  const s = (name ?? '').toLowerCase();
  if (!s) return { rooms: null, studio: false };
  if (s.includes('студ')) return { rooms: null, studio: true };
  const m = s.match(/(\d+)/);
  return { rooms: m ? Number(m[1]) : null, studio: false };
}

function photoList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((u): u is string => typeof u === 'string' && u.trim().length > 0) : [];
}

@Injectable()
export class ExportFeedsService {
  private readonly log = new Logger(ExportFeedsService.name);
  private readonly cache = new Map<ExportFeedName, { at: number; result: FeedBuildResult }>();
  private readonly siteUrl = (process.env.PUBLIC_SITE_URL?.trim() || 'https://www.ugakcent.ru').replace(/\/+$/, '');

  constructor(private readonly prisma: PrismaService) {}

  absUrl(u: string): string {
    const t = u.trim();
    if (/^https?:\/\//i.test(t)) return t;
    if (t.startsWith('//')) return `https:${t}`;
    return `${this.siteUrl}${t.startsWith('/') ? '' : '/'}${t}`;
  }

  async getFeed(name: ExportFeedName, force = false): Promise<FeedBuildResult & { generatedAt: Date }> {
    const hit = this.cache.get(name);
    if (!force && hit && Date.now() - hit.at < CACHE_TTL_MS) return { ...hit.result, generatedAt: new Date(hit.at) };
    const [offers, agent] = await Promise.all([this.loadOffers(), this.loadAgent()]);
    const result =
      name === 'yandex' ? buildYandexRealtyFeed(offers, agent) : name === 'avito' ? buildAvitoFeed(offers, agent) : buildCianFeed(offers, agent);
    const at = Date.now();
    this.cache.set(name, { at, result });
    this.log.log(`Export ${name}: ${result.included} offers, ${result.skipped.length} skipped`);
    return { ...result, generatedAt: new Date(at) };
  }

  /** Сводка для админки: сколько объектов уйдёт на каждую площадку и почему остальные не уходят. */
  async summary() {
    const scope = await this.scope();
    const feeds = await Promise.all(
      EXPORT_FEEDS.map(async (name) => {
        const r = await this.getFeed(name, true);
        const reasons = new Map<string, number>();
        for (const s of r.skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
        return {
          name,
          included: r.included,
          skipped: r.skipped.length,
          reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
          examples: r.skipped.slice(0, 5),
          generatedAt: r.generatedAt,
        };
      }),
    );
    return { scope, siteUrl: this.siteUrl, feeds };
  }

  private async scope(): Promise<'manual' | 'all'> {
    const row = await this.prisma.siteSetting.findUnique({ where: { key: EXPORT_SCOPE_SETTING }, select: { value: true } });
    return row?.value?.trim() === 'all' ? 'all' : 'manual';
  }

  private async loadAgent(): Promise<ExportAgent> {
    const rows = await this.prisma.siteSetting.findMany({
      where: { key: { in: ['phone_main', 'email', 'contacts_email', 'site_title'] } },
      select: { key: true, value: true },
    });
    const v = Object.fromEntries(rows.map((r) => [r.key, (r.value ?? '').trim()]));
    return {
      organization: 'Агентство недвижимости «Южный акцент»',
      phone: v.phone_main || '',
      email: v.email || v.contacts_email || null,
      siteUrl: this.siteUrl,
    };
  }

  async loadOffers(): Promise<ExportOffer[]> {
    const scope = await this.scope();
    const rows = await this.prisma.listing.findMany({
      where: { ...PUBLIC_WHERE, ...(scope === 'manual' ? { dataSource: 'MANUAL' } : {}) },
      orderBy: { updatedAt: 'desc' },
      take: MAX_OFFERS,
      include: {
        region: { select: { name: true } },
        district: { select: { name: true } },
        apartment: { include: { roomType: { select: { name: true } } } },
        house: true,
        land: true,
        commercial: true,
        parking: true,
        block: {
          select: {
            name: true,
            status: true,
            content: true,
            addresses: { select: { address: true }, orderBy: { sortOrder: 'asc' }, take: 1 },
            images: { select: { url: true, kind: true }, orderBy: { sortOrder: 'asc' }, take: 10 },
          },
        },
      },
    });
    return rows.map((l) => this.toOffer(l)).filter((o): o is ExportOffer => o != null);
  }

  private toOffer(l: Prisma.ListingGetPayload<{
    include: {
      region: { select: { name: true } };
      district: { select: { name: true } };
      apartment: { include: { roomType: { select: { name: true } } } };
      house: true;
      land: true;
      commercial: true;
      parking: true;
      block: {
        select: {
          name: true;
          status: true;
          content: true;
          addresses: { select: { address: true } };
          images: { select: { url: true; kind: true } };
        };
      };
    };
  }>): ExportOffer | null {
    const a = l.apartment;
    const kind: ExportKind | null =
      l.kind === 'APARTMENT' ? 'flat' : l.kind === 'HOUSE' ? 'house' : l.kind === 'LAND' ? 'land' : l.kind === 'COMMERCIAL' ? 'commercial' : l.kind === 'PARKING' ? 'garage' : null;
    if (!kind) return null;
    const price = num(l.price) ?? 0;
    const blockContent = (l.block?.content && typeof l.block.content === 'object' ? l.block.content : {}) as Record<string, unknown>;
    const idFrom = (k: string) => {
      const v = blockContent[k];
      return typeof v === 'string' || typeof v === 'number' ? String(v).trim() || null : null;
    };
    const images: string[] = [];
    const push = (u?: string | null) => {
      if (u && u.trim()) {
        const abs = this.absUrl(u);
        if (!images.includes(abs)) images.push(abs);
      }
    };
    if (a) {
      push(a.finishingPhotoUrl);
      photoList(a.extraPhotoUrls).forEach(push);
      push(a.planUrl);
      l.block?.images.filter((i) => i.kind === 'RENDER').forEach((i) => push(i.url));
    }
    for (const d of [l.house, l.land, l.commercial, l.parking]) {
      if (!d) continue;
      push(d.photoUrl);
      photoList(d.extraPhotoUrls).forEach(push);
    }
    const isNewBuilding = kind === 'flat' && (a?.marketSegment === 'NEW_BUILDING' || (a?.marketSegment == null && l.blockId != null));
    const address = (l.address || a?.blockAddress || l.block?.addresses[0]?.address || [l.house?.settlement, l.house?.street, l.house?.houseNumber].filter(Boolean).join(', ') || '').trim();
    const locality = (l.house?.settlement || l.region?.name || 'Краснодар').trim();
    const deadline = a?.buildingDeadline ?? null;
    const { rooms, studio } = roomsFromName(a?.roomType?.name);
    const lotAreaSotki = num(l.land?.areaSotki) ?? num(l.house?.areaLand);
    const area = num(a?.areaTotal) ?? num(l.house?.areaTotal) ?? num(l.commercial?.area) ?? num(l.parking?.area);
    const title = (l.title || '').trim();
    return {
      id: l.id,
      kind,
      isNewBuilding,
      url: `${this.siteUrl}/${kind === 'flat' && l.blockId ? 'apartment' : 'listing'}/${l.id}`,
      price,
      title,
      description: (l.description || '').trim() || title,
      address: address && !address.toLowerCase().includes(locality.toLowerCase()) ? `${locality}, ${address}` : address,
      locality,
      lat: num(l.lat),
      lng: num(l.lng),
      images,
      createdAt: l.createdAt,
      updatedAt: l.updatedAt,
      rooms,
      studio,
      area,
      kitchenArea: num(a?.areaKitchen) ?? num(l.house?.areaKitchen),
      livingArea: num(a?.areaRoomsTotal) ?? num(l.house?.areaLiving),
      floor: a?.floor ?? l.commercial?.floor ?? l.parking?.floor ?? null,
      floorsTotal: a?.floorsTotal ?? l.house?.floorsCount ?? null,
      complexName: l.block?.name ?? a?.blockName ?? null,
      buildYear: deadline ? deadline.getUTCFullYear() : null,
      buildQuarter: deadline ? Math.floor(deadline.getUTCMonth() / 3) + 1 : null,
      isBuilt: isNewBuilding ? (deadline ? deadline.getTime() < Date.now() : l.block?.status === 'COMPLETED') : null,
      avitoDevelopmentId: idFrom('avitoDevelopmentId'),
      cianJkId: idFrom('cianJkId'),
      yandexBuildingId: idFrom('yandexBuildingId'),
      lotAreaSotki,
      wallMaterial: l.house?.material ?? null,
      landCategory: l.land?.landCategory ?? null,
      permittedUse: l.land?.permittedUse ?? null,
      communications: l.land?.communications ?? [],
      commercialType: l.commercial?.commercialType ?? null,
    };
  }
}
