import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { NewsWorkflowStatus } from '@prisma/client';
import { Public, Roles } from '../../auth/decorators';
import { NewsService } from './news.service';
import { NewsPipelineService } from './news-pipeline.service';
import { TelegramNewsQrAuthService } from './telegram-news-qr.service';
import { toPublicNews } from './news-public.util';
import { NewsCrosspostService } from './news-crosspost.service';
import { NewsAutomationService } from './automation/news-automation.service';
import { CROSSPOST_CHANNELS, type CrosspostChannel } from './news-crosspost.util';

@ApiTags('News')
@Controller('news')
export class NewsController {
  constructor(
    private readonly service: NewsService,
    private readonly crosspost: NewsCrosspostService,
    private readonly automation: NewsAutomationService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'List published news (public)' })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'per_page', required: false })
  @ApiQuery({ name: 'region_id', required: false, description: 'ID города (feed_regions.id)' })
  async findAllPublic(
    @Query('page') page?: number,
    @Query('per_page') perPage?: number,
    @Query('region_id') regionId?: number,
  ) {
    const res = await this.service.findAll(page, perPage, true, regionId);
    return { ...res, data: res.data.map((row) => toPublicNews(row)) };
  }

  /** RSS 2.0 для Дзена и агрегаторов. Объявлен до :slug, иначе «rss.xml» примут за адрес новости. */
  @Public()
  @Get('rss.xml')
  @ApiOperation({ summary: 'RSS-лента опубликованных новостей (последние 30)' })
  async rss(@Res() res: Response) {
    const xml = await this.crosspost.rssXml();
    res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=600');
    res.send(xml);
  }

  /** RSS для Дзена: полный текст, обложки, рубрика. Ссылку вставляют в Дзен → «Студия» → «Настройки» → «RSS». */
  @Public()
  @Get('zen.rss')
  @ApiOperation({ summary: 'RSS-лента в формате Дзена (полный текст)' })
  async zenRss(@Res() res: Response) {
    const xml = await this.crosspost.zenRssXml(await this.automation.zenAsDraft());
    res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=600');
    res.send(xml);
  }

  /** Sitemap новостей для Яндекс.Вебмастера и Google (news:news для свежих). */
  @Public()
  @Get('sitemap.xml')
  @ApiOperation({ summary: 'Sitemap опубликованных новостей' })
  async newsSitemap(@Res() res: Response) {
    const xml = await this.crosspost.newsSitemapXml();
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=900');
    res.send(xml);
  }

  @Public()
  @Get(':slug')
  @ApiOperation({ summary: 'Get news article by slug (public)' })
  async findBySlug(@Param('slug') slug: string) {
    return toPublicNews(await this.service.findBySlug(slug));
  }
}

@ApiTags('Admin / News')
@Controller('admin/news')
export class NewsAdminController {
  constructor(
    private readonly service: NewsService,
    private readonly pipeline: NewsPipelineService,
    private readonly telegramQr: TelegramNewsQrAuthService,
    private readonly crosspost: NewsCrosspostService,
  ) {}

  /* ─── Кросспостинг: Telegram, MAX, Дзен (RSS). Секреты наружу не отдаются. ─── */

  @Get('crosspost/status')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: какие каналы подключены (только «задано / не задано»)' })
  crosspostStatus() {
    return this.crosspost.status();
  }

  @Post('crosspost/check-telegram')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: проверить бота и канал Telegram без публикации' })
  crosspostCheckTelegram() {
    return this.crosspost.checkTelegram();
  }

  @Post('crosspost/check-max')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: проверить бота и канал MAX без публикации' })
  crosspostCheckMax() {
    return this.crosspost.checkMax();
  }

  @Post('crosspost/check-vk')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: проверить ключ и сообщество ВКонтакте без публикации' })
  crosspostCheckVk() {
    return this.crosspost.checkVk();
  }

  @Get(':id/crosspost')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: журнал отправок новости в каналы' })
  crosspostJournal(@Param('id', ParseIntPipe) id: number) {
    return this.crosspost.journal(id);
  }

  @Post(':id/crosspost')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: отправить опубликованную новость в каналы (force — ещё раз)' })
  crosspostSend(
    @Param('id', ParseIntPipe) id: number,
    @Body() body?: { force?: boolean; channels?: string[] | null },
  ) {
    const channels = (body?.channels ?? []).filter((c): c is CrosspostChannel => CROSSPOST_CHANNELS.includes(c as CrosspostChannel));
    return this.crosspost.crosspost(id, { force: body?.force === true, channels });
  }

  @Post('import')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: queue Telegram news import' })
  importNews(
    @Body() body?: { onlyChannelIds?: number[] | null; limitPerChannel?: number | null },
  ) {
    return this.pipeline.enqueueImport(body);
  }

  @Post('rewrite')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: queue AI rewrite for one news item' })
  rewriteNews(@Body() body: { newsId: number }) {
    return this.pipeline.enqueueRewrite(body.newsId);
  }

  @Post('rewrite-all')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: queue AI rewrite for selected or all NEW items' })
  rewriteAll(@Body() body?: { newsIds?: number[] | null; allNew?: boolean }) {
    return this.pipeline.enqueueRewriteBulk(body);
  }

  @Post('publish')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: queue publish for one news item' })
  publishNews(@Body() body: { newsId: number }) {
    return this.pipeline.enqueuePublish(body.newsId);
  }

  @Post('publish-all')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: queue bulk publish' })
  publishAll(@Body() body?: { newsIds?: number[] | null; allReady?: boolean }) {
    return this.pipeline.enqueuePublishBulk(body);
  }

  @Post('bulk-delete')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: soft-delete selected news' })
  bulkDelete(@Body() body: { ids: number[] }) {
    return this.pipeline.bulkSoftDelete(body.ids ?? []);
  }

  @Post('bulk-restore')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: restore soft-deleted news' })
  bulkRestore(@Body() body: { ids: number[] }) {
    return this.pipeline.bulkRestore(body.ids ?? []);
  }

  @Get('telegram-parser/status')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: Telegram news parser — статус (без секретов)' })
  telegramParserStatus() {
    return this.service.getTelegramParserStatus();
  }

  @Get('telegram-channels')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: список каналов для импорта новостей из Telegram' })
  listTelegramChannels() {
    return this.service.listTelegramChannels();
  }

  @Post('telegram-channels')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: добавить канал' })
  createTelegramChannel(
    @Body()
    body: {
      regionId: number;
      channelRef: string;
      label?: string | null;
      isEnabled?: boolean;
      limitPerRun?: number;
      publishOnImport?: boolean;
      sortOrder?: number;
    },
  ) {
    return this.service.createTelegramChannel(body);
  }

  @Put('telegram-channels/:channelId')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: обновить канал' })
  updateTelegramChannel(
    @Param('channelId', ParseIntPipe) channelId: number,
    @Body()
    body: {
      regionId?: number;
      channelRef?: string;
      label?: string | null;
      isEnabled?: boolean;
      limitPerRun?: number;
      publishOnImport?: boolean;
      sortOrder?: number;
    },
  ) {
    return this.service.updateTelegramChannel(channelId, body);
  }

  @Delete('telegram-channels/:channelId')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: удалить канал' })
  deleteTelegramChannel(@Param('channelId', ParseIntPipe) channelId: number) {
    return this.service.deleteTelegramChannel(channelId);
  }

  @Post('sync-rss')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: import news from RSS/Atom (dedupe by sourceUrl)' })
  syncRss(@Body() body?: { url?: string | null }) {
    return this.service.syncFromRss(body?.url);
  }

  @Post('sync-telegram')
  @Roles('editor')
  @ApiOperation({
    summary: 'Admin: импорт из Telegram (MTProto)',
    description:
      'Каналы: из сохранённого списка (включённые), onlyChannelIds или channels[]. TG_API_ID/TG_API_HASH в .env; сессия: TG_SESSION_STRING в .env или после входа по QR (site_settings).',
  })
  syncTelegram(
    @Body()
    body?: {
      channels?: string[] | null;
      limitPerChannel?: number | null;
      onlyChannelIds?: number[] | null;
    },
  ) {
    return this.service.syncFromTelegramChannels({
      channels: body?.channels ?? null,
      limitPerChannel: body?.limitPerChannel ?? null,
      onlyChannelIds: body?.onlyChannelIds ?? null,
    });
  }

  @Post('backfill-telegram-photos')
  @Roles('editor')
  @ApiOperation({
    summary: 'Admin: дозагрузить / восстановить фото Telegram-новостей (пустой imageUrl или файл отсутствует на диске)',
  })
  backfillTelegramPhotos(@Body() body?: { limit?: number | null }) {
    return this.service.repairTelegramNewsPhotos(body?.limit ?? null);
  }

  @Post('repair-telegram-photos')
  @Roles('editor')
  @ApiOperation({
    summary: 'Admin: восстановить отсутствующие на диске фото Telegram-новостей',
  })
  repairTelegramPhotos(@Body() body?: { limit?: number | null }) {
    return this.service.repairTelegramNewsPhotos(body?.limit ?? null);
  }

  @Post('telegram-qr/start')
  @Roles('editor')
  @ApiOperation({
    summary: 'Admin: MTProto — начать вход по QR',
    description:
      'Сканируйте QR в приложении Telegram. После успеха string session сохраняется в site_settings (tg_news_mtproto_session). Нужны TG_API_ID и TG_API_HASH в .env.',
  })
  telegramQrStart() {
    return this.telegramQr.startQrLogin();
  }

  @Get('telegram-qr/:flowId')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: MTProto — опрос статуса входа по QR (loginUrl, фаза, 2FA)' })
  telegramQrPoll(@Param('flowId') flowId: string) {
    return this.telegramQr.getQrLoginState(flowId);
  }

  @Post('telegram-qr/password')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: MTProto — отправить пароль 2FA во время входа по QR' })
  telegramQrPassword(@Body() body: { flowId: string; password: string }) {
    return this.telegramQr.submitQrPassword(body.flowId, body.password ?? '');
  }

  @Post('telegram-qr/cancel')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: MTProto — отменить текущий вход по QR' })
  telegramQrCancel(@Body() body: { flowId: string }) {
    return this.telegramQr.cancelQrLogin(body.flowId);
  }

  @Post('telegram-qr/reset')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: MTProto — принудительно сбросить активный QR-flow' })
  telegramQrReset() {
    return this.telegramQr.resetActiveFlow();
  }

  @Get()
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: list all news (including drafts)' })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'per_page', required: false })
  @ApiQuery({ name: 'region_id', required: false, description: 'ID города (feed_regions.id)' })
  @ApiQuery({ name: 'status', required: false, description: 'Workflow status filter' })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'telegram_channel_id', required: false })
  async findAll(
    @Query('page') page?: number,
    @Query('per_page') perPage?: number,
    @Query('region_id') regionId?: number,
    @Query('status') status?: NewsWorkflowStatus,
    @Query('search') search?: string,
    @Query('telegram_channel_id') telegramChannelId?: number,
  ) {
    const res = await this.service.findAll(page, perPage, false, regionId, {
      workflowStatus: status ?? null,
      search: search ?? null,
      telegramChannelId: telegramChannelId ?? null,
    });
    return { ...res, data: await this.crosspost.attachStatus(res.data) };
  }

  @Get(':id')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: get news by id' })
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.service.findByIdAdmin(id);
  }

  @Post()
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: create news article' })
  create(
    @Body()
    dto: {
      title: string;
      slug: string;
      body?: string;
      imageUrl?: string;
      source?: string;
      sourceUrl?: string;
      isPublished?: boolean;
      regionId?: number | null;
      mediaFileIds?: number[] | null;
      seoTitle?: string | null;
      seoDescription?: string | null;
      tags?: string[];
    },
  ) {
    return this.service.create(dto);
  }

  @Patch(':id')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: partial update news article' })
  patch(
    @Param('id', ParseIntPipe) id: number,
    @Body()
    dto: {
      title?: string;
      slug?: string;
      body?: string;
      imageUrl?: string;
      source?: string;
      sourceUrl?: string;
      isPublished?: boolean;
      regionId?: number | null;
      mediaFileIds?: number[] | null;
      rewrittenText?: string;
      originalText?: string;
      workflowStatus?: NewsWorkflowStatus;
      tags?: string[];
      seoTitle?: string | null;
      seoDescription?: string | null;
    },
  ) {
    return this.service.update(id, dto);
  }

  @Put(':id')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: update news article' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body()
    dto: {
      title?: string;
      slug?: string;
      body?: string;
      imageUrl?: string;
      source?: string;
      sourceUrl?: string;
      isPublished?: boolean;
      regionId?: number | null;
      mediaFileIds?: number[] | null;
      rewrittenText?: string;
      originalText?: string;
      workflowStatus?: NewsWorkflowStatus;
      tags?: string[];
      seoTitle?: string | null;
      seoDescription?: string | null;
    },
  ) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  @Roles('editor')
  @ApiOperation({ summary: 'Admin: soft-delete news article' })
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.service.remove(id, true);
  }
}
