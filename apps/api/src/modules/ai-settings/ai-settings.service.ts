import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiProviderKind, Prisma, SiteSettingFieldType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SecretCryptoService } from '../../common/crypto/secret-crypto.service';
import { AiRewriteService } from './ai-rewrite.service';
import {
  AI_ENGINES,
  engineLabel,
  fetchOpenRouterModels,
  isAiEngine,
  isDbProvider,
  normalizeBaseUrl,
  type AiEngine,
  type AiRuntimeConfig,
} from './ai-engines';
import {
  AI_PROVIDER_MODELS,
  DALL_E_IMAGE_MODELS,
  DALL_E_IMAGE_SIZES,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_IMAGE_SIZE,
  DEFAULT_IMAGE_TIMEOUT_MS,
  DEFAULT_NEWS_SYSTEM_PROMPT,
} from './ai-settings.constants';
import { makeAiFetch } from '../requests/telegram-proxy';

/** Модели, которые сняты с поддержки у провайдеров: при старте меняем на актуальную по умолчанию. */
export const RETIRED_AI_MODELS = new Set([
  'claude-3-5-haiku-latest',
  'claude-3-5-sonnet-latest',
  'gemini-1.5-flash',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'google/gemini-2.0-flash-lite',
  'anthropic/claude-3.5-haiku',
]);

/** Настройки нейросетей, которых нет в таблице ai_provider_settings (YandexGPT, GigaChat, свой адрес OpenAI). */
export const AI_ENGINE_SETTING_KEYS = {
  engine: 'news_ai_engine',
  openAiBaseUrl: 'ai_openai_base_url',
  yandexKey: 'ai_yandexgpt_api_key',
  yandexFolder: 'ai_yandexgpt_folder_id',
  yandexModel: 'ai_yandexgpt_model',
  gigaKey: 'ai_gigachat_api_key',
  gigaScope: 'ai_gigachat_scope',
  gigaModel: 'ai_gigachat_model',
} as const;
const AI_ENGINE_GROUP = 'news_automation';
const SECRET_ENGINE_KEYS = new Set<string>([AI_ENGINE_SETTING_KEYS.yandexKey, AI_ENGINE_SETTING_KEYS.gigaKey]);

export type AiEngineStateDto = {
  activeEngine: AiEngine | null;
  engines: Array<{
    engine: AiEngine;
    label: string;
    keySet: boolean;
    keyMasked: string | null;
    model: string | null;
    availableModels: string[];
    folderId?: string | null;
    scope?: string | null;
    baseUrl?: string | null;
    totalCostUsd?: string;
  }>;
};

export type NewsImageGenerationAdminDto = {
  enabled: boolean;
  model: string;
  size: string;
  timeoutMs: number;
  availableModels: string[];
  availableSizes: string[];
  openAiConfigured: boolean;
};

export type AiProviderAdminDto = {
  provider: AiProviderKind;
  isEnabled: boolean;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  defaultModel: string | null;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  retryCount: number;
  systemPrompt: string;
  totalCostUsd: string;
  totalTokens: number;
  availableModels: string[];
};

@Injectable()
export class AiSettingsService implements OnModuleInit {
  private readonly log = new Logger(AiSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: SecretCryptoService,
    private readonly rewrite: AiRewriteService,
  ) {}

  async onModuleInit() {
    await this.ensureDefaults();
  }

  async ensureDefaults() {
    const providers: AiProviderKind[] = ['OPENAI', 'OPENROUTER', 'GEMINI', 'CLAUDE'];
    for (const provider of providers) {
      await this.prisma.aiProviderSetting.upsert({
        where: { provider },
        create: {
          provider,
          systemPrompt: DEFAULT_NEWS_SYSTEM_PROMPT,
          defaultModel: AI_PROVIDER_MODELS[provider]?.[0] ?? null,
        },
        update: {},
      });
    }
    // Старые модели больше не отвечают — переключаем на актуальную по умолчанию
    await this.prisma.aiProviderSetting.updateMany({
      where: { defaultModel: { in: [...RETIRED_AI_MODELS] } },
      data: { defaultModel: null },
    });
    for (const provider of providers) {
      await this.prisma.aiProviderSetting.updateMany({
        where: { provider, defaultModel: null },
        data: { defaultModel: AI_PROVIDER_MODELS[provider]?.[0] ?? null },
      });
    }
    await this.prisma.newsAiGlobalSetting.upsert({
      where: { id: 1 },
      create: {
        id: 1,
        imageModel: DEFAULT_IMAGE_MODEL,
        imageSize: DEFAULT_IMAGE_SIZE,
        imageTimeoutMs: DEFAULT_IMAGE_TIMEOUT_MS,
        imageGenerationEnabled: false,
      },
      update: {},
    });
  }

  async getAdminSettings(): Promise<{
    activeProvider: AiProviderKind | null;
    imageGeneration: NewsImageGenerationAdminDto;
    providers: AiProviderAdminDto[];
  }> {
    await this.ensureDefaults();
    const [global, rows, openAi] = await Promise.all([
      this.prisma.newsAiGlobalSetting.findUnique({ where: { id: 1 } }),
      this.prisma.aiProviderSetting.findMany({ orderBy: { provider: 'asc' } }),
      this.prisma.aiProviderSetting.findUnique({ where: { provider: 'OPENAI' } }),
    ]);
    const model = global?.imageModel?.trim() || DEFAULT_IMAGE_MODEL;
    return {
      activeProvider: global?.activeProvider ?? null,
      imageGeneration: {
        enabled: global?.imageGenerationEnabled ?? false,
        model,
        size: global?.imageSize?.trim() || DEFAULT_IMAGE_SIZE,
        timeoutMs: global?.imageTimeoutMs ?? DEFAULT_IMAGE_TIMEOUT_MS,
        availableModels: [...DALL_E_IMAGE_MODELS],
        availableSizes: this.imageSizesForModel(model),
        openAiConfigured: Boolean(openAi?.isEnabled && openAi?.apiKeyEnc),
      },
      providers: rows.map((r) => this.toAdminDto(r)),
    };
  }

  async updateImageGeneration(dto: {
    enabled?: boolean;
    model?: string;
    size?: string;
    timeoutMs?: number;
  }): Promise<NewsImageGenerationAdminDto> {
    await this.ensureDefaults();
    const existing = await this.prisma.newsAiGlobalSetting.findUnique({ where: { id: 1 } });
    const model = dto.model?.trim() || existing?.imageModel?.trim() || DEFAULT_IMAGE_MODEL;
    if (!DALL_E_IMAGE_MODELS.includes(model as (typeof DALL_E_IMAGE_MODELS)[number])) {
      throw new BadRequestException('Недопустимая модель DALL-E');
    }
    const size = dto.size?.trim() || existing?.imageSize?.trim() || DEFAULT_IMAGE_SIZE;
    const allowedSizes = this.imageSizesForModel(model);
    if (!allowedSizes.includes(size)) {
      throw new BadRequestException(`Недопустимый размер для ${model}: ${allowedSizes.join(', ')}`);
    }
    const timeoutMs = dto.timeoutMs ?? existing?.imageTimeoutMs ?? DEFAULT_IMAGE_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs < 10_000 || timeoutMs > 300_000) {
      throw new BadRequestException('Таймаут должен быть от 10000 до 300000 мс');
    }

    const data: Prisma.NewsAiGlobalSettingUpdateInput = {
      imageModel: model,
      imageSize: size,
      imageTimeoutMs: Math.trunc(timeoutMs),
    };
    if (dto.enabled !== undefined) data.imageGenerationEnabled = dto.enabled;

    const global = await this.prisma.newsAiGlobalSetting.update({
      where: { id: 1 },
      data,
    });

    const openAi = await this.prisma.aiProviderSetting.findUnique({ where: { provider: 'OPENAI' } });
    return {
      enabled: global.imageGenerationEnabled,
      model: global.imageModel,
      size: global.imageSize,
      timeoutMs: global.imageTimeoutMs,
      availableModels: [...DALL_E_IMAGE_MODELS],
      availableSizes: this.imageSizesForModel(global.imageModel),
      openAiConfigured: Boolean(openAi?.isEnabled && openAi?.apiKeyEnc),
    };
  }

  /** Runtime config for DALL-E news covers — только из админки, без env. */
  async getImageGenerationRuntime(): Promise<{
    apiKey: string;
    model: string;
    size: string;
    timeoutMs: number;
  }> {
    await this.ensureDefaults();
    const global = await this.prisma.newsAiGlobalSetting.findUnique({ where: { id: 1 } });
    if (!global?.imageGenerationEnabled) {
      throw new BadRequestException(
        'Генерация обложек отключена. Включите в /admin/settings/ai → «Обложки новостей (DALL-E)».',
      );
    }
    const openAi = await this.getProviderRuntime('OPENAI');
    const model = global.imageModel?.trim() || DEFAULT_IMAGE_MODEL;
    const size = global.imageSize?.trim() || DEFAULT_IMAGE_SIZE;
    if (!this.imageSizesForModel(model).includes(size)) {
      throw new BadRequestException('Некорректный размер изображения в настройках AI');
    }
    return {
      apiKey: openAi.apiKey,
      model,
      size,
      timeoutMs: global.imageTimeoutMs ?? DEFAULT_IMAGE_TIMEOUT_MS,
    };
  }

  private imageSizesForModel(model: string): string[] {
    const key = model as (typeof DALL_E_IMAGE_MODELS)[number];
    return DALL_E_IMAGE_SIZES[key] ?? DALL_E_IMAGE_SIZES[DEFAULT_IMAGE_MODEL];
  }

  async updateProvider(
    provider: AiProviderKind,
    dto: {
      isEnabled?: boolean;
      apiKey?: string | null;
      defaultModel?: string | null;
      temperature?: number;
      maxTokens?: number;
      timeoutMs?: number;
      retryCount?: number;
      systemPrompt?: string;
    },
  ) {
    await this.ensureDefaults();
    const existing = await this.prisma.aiProviderSetting.findUnique({ where: { provider } });
    if (!existing) throw new NotFoundException(`Provider ${provider} not found`);

    const data: Prisma.AiProviderSettingUpdateInput = {};
    if (dto.isEnabled != null) data.isEnabled = dto.isEnabled;
    if (dto.defaultModel !== undefined) data.defaultModel = dto.defaultModel;
    if (dto.temperature != null) data.temperature = dto.temperature;
    if (dto.maxTokens != null) data.maxTokens = dto.maxTokens;
    if (dto.timeoutMs != null) data.timeoutMs = dto.timeoutMs;
    if (dto.retryCount != null) data.retryCount = dto.retryCount;
    if (dto.systemPrompt != null) data.systemPrompt = dto.systemPrompt;

    if (dto.apiKey !== undefined) {
      const trimmed = (dto.apiKey ?? '').trim();
      if (trimmed === '') {
        data.apiKeyEnc = null;
      } else if (trimmed === '__UNCHANGED__') {
        // sentinel from frontend when key not edited
      } else {
        if (!this.crypto.isConfigured()) {
          throw new BadRequestException(
            'AI_SETTINGS_ENCRYPTION_KEY не настроен на сервере. Невозможно сохранить API-ключ.',
          );
        }
        data.apiKeyEnc = this.crypto.encrypt(trimmed);
      }
    }

    const updated = await this.prisma.aiProviderSetting.update({
      where: { provider },
      data,
    });
    return this.toAdminDto(updated);
  }

  async setActiveProvider(provider: AiProviderKind | null) {
    await this.ensureDefaults();
    if (provider) {
      const row = await this.prisma.aiProviderSetting.findUnique({ where: { provider } });
      if (!row?.isEnabled) {
        throw new BadRequestException('Выберите включённого провайдера');
      }
    }
    await this.prisma.newsAiGlobalSetting.upsert({
      where: { id: 1 },
      create: { id: 1, activeProvider: provider },
      update: { activeProvider: provider },
    });
    // Выбор на старой странице «Нейросети» отменяет YandexGPT/GigaChat из мастера
    if (provider) await this.writeEngineSetting(AI_ENGINE_SETTING_KEYS.engine, provider, 'Нейросеть для новостей');
    return { activeProvider: provider };
  }

  async testConnection(provider: AiProviderKind) {
    const settings = await this.getProviderRuntime(provider);
    return this.rewrite.testProvider(settings);
  }

  async getActiveProviderRuntime(): Promise<AiRuntimeConfig> {
    const engine = await this.getActiveEngine();
    if (!engine) {
      throw new BadRequestException('Нейросеть не выбрана. Настройте её в «Новости: автоматизация» → шаг 1.');
    }
    return this.getEngineRuntime(engine);
  }

  /** Активная нейросеть: YandexGPT/GigaChat — из настроек сайта, остальные — из news_ai_global_settings. */
  async getActiveEngine(): Promise<AiEngine | null> {
    const s = await this.readEngineSettings();
    const fromSettings = s[AI_ENGINE_SETTING_KEYS.engine]?.trim();
    if (fromSettings === 'YANDEXGPT' || fromSettings === 'GIGACHAT') return fromSettings;
    const global = await this.prisma.newsAiGlobalSetting.findUnique({ where: { id: 1 } });
    return global?.activeProvider ?? null;
  }

  async getEngineRuntime(engine: AiEngine): Promise<AiRuntimeConfig> {
    if (isDbProvider(engine)) {
      const rt = await this.getProviderRuntime(engine);
      if (engine === 'OPENAI') {
        const s = await this.readEngineSettings();
        return { ...rt, baseUrl: normalizeBaseUrl(s[AI_ENGINE_SETTING_KEYS.openAiBaseUrl]) };
      }
      return rt;
    }
    const s = await this.readEngineSettings();
    const base = {
      temperature: 0.4,
      maxTokens: 3000,
      timeoutMs: 90_000,
      retryCount: 1,
      systemPrompt: DEFAULT_NEWS_SYSTEM_PROMPT,
    };
    if (engine === 'YANDEXGPT') {
      const apiKey = this.revealSecret(s[AI_ENGINE_SETTING_KEYS.yandexKey]);
      if (!apiKey) throw new BadRequestException('Ключ YandexGPT не задан');
      return {
        ...base,
        provider: 'YANDEXGPT',
        apiKey,
        folderId: (s[AI_ENGINE_SETTING_KEYS.yandexFolder] ?? '').trim() || null,
        model: (s[AI_ENGINE_SETTING_KEYS.yandexModel] ?? '').trim() || AI_PROVIDER_MODELS.YANDEXGPT[0],
      };
    }
    const apiKey = this.revealSecret(s[AI_ENGINE_SETTING_KEYS.gigaKey]);
    if (!apiKey) throw new BadRequestException('Ключ авторизации GigaChat не задан');
    return {
      ...base,
      provider: 'GIGACHAT',
      apiKey,
      scope: (s[AI_ENGINE_SETTING_KEYS.gigaScope] ?? '').trim() || 'GIGACHAT_API_PERS',
      model: (s[AI_ENGINE_SETTING_KEYS.gigaModel] ?? '').trim() || AI_PROVIDER_MODELS.GIGACHAT[0],
    };
  }

  /** Состояние всех нейросетей для мастера — только «ключ задан» и маска, без значений. */
  async getEngineState(): Promise<AiEngineStateDto> {
    await this.ensureDefaults();
    const [rows, s, activeEngine] = await Promise.all([
      this.prisma.aiProviderSetting.findMany(),
      this.readEngineSettings(),
      this.getActiveEngine(),
    ]);
    const engines: AiEngineStateDto['engines'] = AI_ENGINES.map((engine) => {
      if (isDbProvider(engine)) {
        const row = rows.find((r) => r.provider === engine);
        const dto = row ? this.toAdminDto(row) : null;
        return {
          engine,
          label: engineLabel(engine),
          keySet: Boolean(dto?.hasApiKey),
          keyMasked: dto?.apiKeyMasked ?? null,
          model: dto?.defaultModel ?? AI_PROVIDER_MODELS[engine]?.[0] ?? null,
          availableModels: AI_PROVIDER_MODELS[engine] ?? [],
          totalCostUsd: dto?.totalCostUsd ?? '0',
          ...(engine === 'OPENAI' ? { baseUrl: normalizeBaseUrl(s[AI_ENGINE_SETTING_KEYS.openAiBaseUrl]) } : {}),
        };
      }
      const keyName = engine === 'YANDEXGPT' ? AI_ENGINE_SETTING_KEYS.yandexKey : AI_ENGINE_SETTING_KEYS.gigaKey;
      const plain = this.revealSecret(s[keyName]);
      return {
        engine,
        label: engineLabel(engine),
        keySet: Boolean(plain),
        keyMasked: plain ? this.crypto.maskKey(plain) : null,
        model:
          (engine === 'YANDEXGPT' ? s[AI_ENGINE_SETTING_KEYS.yandexModel] : s[AI_ENGINE_SETTING_KEYS.gigaModel])?.trim() ||
          AI_PROVIDER_MODELS[engine][0],
        availableModels: AI_PROVIDER_MODELS[engine] ?? [],
        ...(engine === 'YANDEXGPT'
          ? { folderId: (s[AI_ENGINE_SETTING_KEYS.yandexFolder] ?? '').trim() || null }
          : { scope: (s[AI_ENGINE_SETTING_KEYS.gigaScope] ?? '').trim() || 'GIGACHAT_API_PERS' }),
      };
    });
    return { activeEngine, engines };
  }

  /**
   * Шаг 1 мастера: выбрать нейросеть, ключ (пусто — не менять), модель. Делает её активной.
   * Ключ сохраняется зашифрованным и наружу не отдаётся.
   */
  async saveEngine(dto: {
    engine: string;
    apiKey?: string | null;
    model?: string | null;
    folderId?: string | null;
    scope?: string | null;
    baseUrl?: string | null;
  }): Promise<AiEngineStateDto> {
    if (!isAiEngine(dto.engine)) throw new BadRequestException('Неизвестная нейросеть');
    const engine = dto.engine;
    const apiKey = (dto.apiKey ?? '').trim();
    const model = (dto.model ?? '').trim();
    if (model && !/^[\w.:/@-]{2,128}$/.test(model)) throw new BadRequestException('Некорректное название модели');

    if (isDbProvider(engine)) {
      await this.updateProvider(engine, {
        isEnabled: true,
        ...(apiKey ? { apiKey } : {}),
        ...(model ? { defaultModel: model } : {}),
      });
      if (engine === 'OPENAI' && dto.baseUrl !== undefined) {
        const raw = (dto.baseUrl ?? '').trim();
        const normalized = normalizeBaseUrl(raw);
        if (raw && !normalized) throw new BadRequestException('Адрес API должен начинаться с https://');
        await this.writeEngineSetting(AI_ENGINE_SETTING_KEYS.openAiBaseUrl, normalized ?? '', 'OpenAI-совместимый адрес API (пусто — api.openai.com)');
      }
      await this.setActiveProvider(engine);
      await this.writeEngineSetting(AI_ENGINE_SETTING_KEYS.engine, engine, 'Нейросеть для новостей');
      return this.getEngineState();
    }

    if (apiKey) {
      if (!this.crypto.isConfigured()) {
        throw new BadRequestException('На сервере не настроено шифрование (AI_SETTINGS_ENCRYPTION_KEY). Ключ сохранить нельзя.');
      }
      const key = engine === 'YANDEXGPT' ? AI_ENGINE_SETTING_KEYS.yandexKey : AI_ENGINE_SETTING_KEYS.gigaKey;
      await this.writeEngineSetting(key, this.crypto.encrypt(apiKey), `${engineLabel(engine)}: ключ (зашифрован)`, true);
    }
    if (engine === 'YANDEXGPT') {
      if (dto.folderId !== undefined) {
        const folder = (dto.folderId ?? '').trim();
        if (folder && !/^[a-z0-9]{10,40}$/i.test(folder)) throw new BadRequestException('ID каталога Yandex Cloud — латинские буквы и цифры (например, b1g…)');
        await this.writeEngineSetting(AI_ENGINE_SETTING_KEYS.yandexFolder, folder, 'YandexGPT: ID каталога Yandex Cloud');
      }
      if (model) await this.writeEngineSetting(AI_ENGINE_SETTING_KEYS.yandexModel, model, 'YandexGPT: модель');
    } else {
      if (dto.scope !== undefined) {
        const scope = (dto.scope ?? '').trim() || 'GIGACHAT_API_PERS';
        if (!/^GIGACHAT_API_(PERS|B2B|CORP)$/.test(scope)) throw new BadRequestException('Тип доступа GigaChat: GIGACHAT_API_PERS, GIGACHAT_API_B2B или GIGACHAT_API_CORP');
        await this.writeEngineSetting(AI_ENGINE_SETTING_KEYS.gigaScope, scope, 'GigaChat: тип доступа (scope)');
      }
      if (model) await this.writeEngineSetting(AI_ENGINE_SETTING_KEYS.gigaModel, model, 'GigaChat: модель');
    }
    await this.writeEngineSetting(AI_ENGINE_SETTING_KEYS.engine, engine, 'Нейросеть для новостей');
    return this.getEngineState();
  }

  async testEngine(engine: string) {
    if (!isAiEngine(engine)) throw new BadRequestException('Неизвестная нейросеть');
    const rt = await this.getEngineRuntime(engine);
    return this.rewrite.testProvider(rt);
  }

  async listEngineModels(engine: string): Promise<Array<{ id: string; name: string; priceIn: number | null; priceOut: number | null }>> {
    if (engine === 'OPENROUTER') {
      try {
        return await fetchOpenRouterModels(makeAiFetch());
      } catch (e) {
        throw new ServiceUnavailableException(e instanceof Error ? e.message : 'OpenRouter недоступен');
      }
    }
    if (!isAiEngine(engine)) throw new BadRequestException('Неизвестная нейросеть');
    return (AI_PROVIDER_MODELS[engine] ?? []).map((id) => ({ id, name: id, priceIn: null, priceOut: null }));
  }

  private async readEngineSettings(): Promise<Record<string, string>> {
    const rows = await this.prisma.siteSetting.findMany({
      where: { key: { in: Object.values(AI_ENGINE_SETTING_KEYS) } },
      select: { key: true, value: true },
    });
    return Object.fromEntries(rows.map((r) => [r.key, r.value ?? '']));
  }

  private async writeEngineSetting(key: string, value: string, label: string, secret = SECRET_ENGINE_KEYS.has(key)) {
    await this.prisma.siteSetting.upsert({
      where: { key },
      create: {
        key,
        value,
        groupName: AI_ENGINE_GROUP,
        label,
        fieldType: secret ? SiteSettingFieldType.SECRET : SiteSettingFieldType.TEXT,
      },
      update: { value },
    });
  }

  /** Расшифровка ключа из настроек сайта; незашифрованное значение (введено вручную) принимается как есть. */
  private revealSecret(stored?: string | null): string {
    const v = (stored ?? '').trim();
    if (!v) return '';
    if (!v.startsWith('enc:v1:')) return v;
    if (!this.crypto.isConfigured()) return '';
    try {
      return this.crypto.decrypt(v);
    } catch {
      this.log.error('Не удалось расшифровать ключ нейросети из настроек сайта');
      return '';
    }
  }

  async getProviderRuntime(provider: AiProviderKind) {
    const row = await this.prisma.aiProviderSetting.findUnique({ where: { provider } });
    if (!row?.isEnabled) {
      throw new BadRequestException(`Провайдер ${provider} отключён`);
    }
    if (!row.apiKeyEnc) {
      throw new BadRequestException(`API-ключ для ${provider} не задан`);
    }
    if (!this.crypto.isConfigured()) {
      throw new ServiceUnavailableException('Шифрование не настроено на сервере');
    }
    let apiKey: string;
    try {
      apiKey = this.crypto.decrypt(row.apiKeyEnc);
    } catch (e) {
      this.log.error(`Failed to decrypt API key for ${provider}`);
      throw new ServiceUnavailableException('Не удалось расшифровать API-ключ');
    }
    return {
      provider,
      apiKey,
      model: row.defaultModel ?? AI_PROVIDER_MODELS[provider]?.[0] ?? '',
      temperature: row.temperature,
      maxTokens: row.maxTokens,
      timeoutMs: row.timeoutMs,
      retryCount: row.retryCount,
      systemPrompt: row.systemPrompt || DEFAULT_NEWS_SYSTEM_PROMPT,
    };
  }

  async recordUsage(
    provider: AiEngine,
    tokens: number,
    costUsd: number,
  ) {
    if (!isDbProvider(provider)) return;
    await this.prisma.aiProviderSetting.update({
      where: { provider },
      data: {
        totalTokens: { increment: tokens },
        totalCostUsd: { increment: costUsd },
      },
    });
  }

  private toAdminDto(row: {
    provider: AiProviderKind;
    isEnabled: boolean;
    apiKeyEnc: string | null;
    defaultModel: string | null;
    temperature: number;
    maxTokens: number;
    timeoutMs: number;
    retryCount: number;
    systemPrompt: string;
    totalCostUsd: Prisma.Decimal;
    totalTokens: number;
  }): AiProviderAdminDto {
    let masked: string | null = null;
    if (row.apiKeyEnc) {
      try {
        const plain = this.crypto.isConfigured() ? this.crypto.decrypt(row.apiKeyEnc) : null;
        masked = this.crypto.maskKey(plain);
      } catch {
        masked = '••••••••';
      }
    }
    return {
      provider: row.provider,
      isEnabled: row.isEnabled,
      hasApiKey: Boolean(row.apiKeyEnc),
      apiKeyMasked: masked,
      defaultModel: row.defaultModel,
      temperature: row.temperature,
      maxTokens: row.maxTokens,
      timeoutMs: row.timeoutMs,
      retryCount: row.retryCount,
      systemPrompt: row.systemPrompt,
      totalCostUsd: row.totalCostUsd.toString(),
      totalTokens: row.totalTokens,
      availableModels: AI_PROVIDER_MODELS[row.provider] ?? [],
    };
  }
}
