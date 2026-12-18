import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../../auth/decorators';
import { AiSettingsService } from '../../ai-settings/ai-settings.service';
import { NewsCrosspostService } from '../news-crosspost.service';
import { NewsAutomationService, type GeneratedPreview } from './news-automation.service';
import type { NewsAutomationConfig } from './news-automation.config';

/**
 * Мастер «Новости: автоматизация». Регистрируется раньше NewsAdminController,
 * иначе «/admin/news/automation» примут за «/admin/news/:id».
 * Ключи и токены наружу не отдаются — только «задан / не задан» и маска.
 */
@ApiTags('Admin / News automation')
@Controller('admin/news/automation')
export class NewsAutomationController {
  constructor(
    private readonly automation: NewsAutomationService,
    private readonly aiSettings: AiSettingsService,
    private readonly crosspost: NewsCrosspostService,
  ) {}

  @Get()
  @Roles('admin')
  @ApiOperation({ summary: 'Мастер: все настройки, нейросеть и каналы (без секретов), последний запуск' })
  overview() {
    return this.automation.overview();
  }

  /* Шаг 1 — нейросеть */

  @Put('ai')
  @Roles('admin')
  @ApiOperation({ summary: 'Шаг 1: выбрать нейросеть, ключ, модель' })
  saveAi(@Body() body: { engine: string; apiKey?: string | null; model?: string | null; folderId?: string | null; scope?: string | null; baseUrl?: string | null }) {
    return this.aiSettings.saveEngine(body ?? { engine: '' });
  }

  @Post('ai/test')
  @Roles('admin')
  @ApiOperation({ summary: 'Шаг 1: проверить подключение к нейросети' })
  testAi(@Body() body: { engine: string }) {
    return this.aiSettings.testEngine(body?.engine ?? '');
  }

  @Get('ai/models/:engine')
  @Roles('admin')
  @ApiOperation({ summary: 'Шаг 1: список моделей (для OpenRouter — актуальный с сайта OpenRouter)' })
  models(@Param('engine') engine: string) {
    return this.aiSettings.listEngineModels(engine);
  }

  /* Шаги 2, 3, 5 — источники, правила и стиль, расписание и режим */

  @Put('config')
  @Roles('admin')
  @ApiOperation({ summary: 'Шаги 2, 3, 5: сохранить часть настроек' })
  saveConfig(@Body() body: Partial<NewsAutomationConfig>) {
    return this.automation.saveConfig(body ?? {});
  }

  @Post('sources/test')
  @Roles('admin')
  @ApiOperation({ summary: 'Шаг 2: проверить ленту — сколько новостей и сколько подходит' })
  testSource(@Body() body: { url: string }) {
    return this.automation.testSource(String(body?.url ?? ''));
  }

  /* Шаг 4 — каналы */

  @Put('channels')
  @Roles('admin')
  @ApiOperation({ summary: 'Шаг 4: каналы Telegram, MAX, ВКонтакте (пустой токен — не менять)' })
  saveChannels(
    @Body()
    body: {
      telegram?: { enabled?: boolean; chatId?: string; botToken?: string; clearToken?: boolean };
      max?: { enabled?: boolean; chatId?: string };
      vk?: { enabled?: boolean; groupId?: string; token?: string; clearToken?: boolean };
    },
  ) {
    return this.automation.saveChannels(body ?? {});
  }

  @Post('channels/:channel/check')
  @Roles('admin')
  @ApiOperation({ summary: 'Шаг 4: проверить подключение канала без публикации' })
  checkChannel(@Param('channel') channel: string) {
    if (channel === 'telegram') return this.crosspost.checkTelegram();
    if (channel === 'max') return this.crosspost.checkMax();
    if (channel === 'vk') return this.crosspost.checkVk();
    return { ok: false, error: 'Неизвестный канал' };
  }

  @Get('journal')
  @Roles('admin')
  @ApiOperation({ summary: 'Журнал отправок в каналы (последние 50)' })
  journal() {
    return this.automation.journal();
  }

  /* Генерация */

  @Post('preview')
  @Roles('admin')
  @ApiOperation({ summary: '«Сгенерировать сейчас»: найти новость и показать текст нейросети (без сохранения)' })
  preview(@Body() body: { sourceUrl?: string | null }) {
    return this.automation.preview(body ?? {});
  }

  @Post('save')
  @Roles('admin')
  @ApiOperation({ summary: 'Сохранить сгенерированную новость черновиком или опубликовать' })
  save(@Body() body: { preview: GeneratedPreview; publish?: boolean }) {
    return this.automation.saveGenerated(body);
  }

  @Post('run')
  @Roles('admin')
  @ApiOperation({ summary: 'Запустить автоматизацию сейчас (как по расписанию)' })
  run() {
    return this.automation.run('manual');
  }
}
