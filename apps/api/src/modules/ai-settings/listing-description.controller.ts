import { BadRequestException, Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Roles } from '../../auth/decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { AiRewriteService } from './ai-rewrite.service';
import { AiSettingsService } from './ai-settings.service';
import {
  LISTING_DESCRIPTION_SYSTEM_PROMPT,
  buildListingDescriptionPrompt,
  tidyGeneratedDescription,
} from './listing-description-prompt';

class FactParamDto {
  @IsString() @MaxLength(80) label!: string;
  @IsString() @MaxLength(200) value!: string;
}

class ListingDescriptionDto {
  @IsString() @MaxLength(60) kindLabel!: string;
  @IsOptional() @IsString() @MaxLength(200) city?: string;
  @IsOptional() @IsString() @MaxLength(300) address?: string;
  @IsOptional() @IsString() @MaxLength(200) complexName?: string;
  @IsOptional() @IsString() @MaxLength(40) price?: string;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => FactParamDto) params?: FactParamDto[];
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

/** Мастер объектов → кнопка «Написать описание с ИИ». Работает, только если в «Настройки ИИ» выбрана модель. */
@ApiTags('Admin / Listings Wizard')
@ApiBearerAuth()
@Controller('admin/listings/ai-description')
export class ListingDescriptionController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly rewrite: AiRewriteService,
  ) {}

  @Get('status')
  @Roles('agent')
  @ApiOperation({ summary: 'Доступна ли генерация описания (выбрана и включена модель)' })
  async status(): Promise<{ available: boolean; reason?: string }> {
    const global = await this.prisma.newsAiGlobalSetting.findUnique({ where: { id: 1 } });
    if (!global?.activeProvider) return { available: false, reason: 'Модель ИИ не выбрана в «Настройки ИИ»' };
    const row = await this.prisma.aiProviderSetting.findUnique({ where: { provider: global.activeProvider } });
    if (!row?.isEnabled || !row.apiKeyEnc) return { available: false, reason: 'У выбранной модели нет ключа или она выключена' };
    return { available: true };
  }

  @Post()
  @Roles('agent')
  @ApiOperation({ summary: 'Сгенерировать описание объекта по параметрам' })
  async generate(@Body() dto: ListingDescriptionDto): Promise<{ text: string }> {
    const runtime = await this.settings.getActiveProviderRuntime();
    try {
      const result = await this.rewrite.rewriteNewsText(buildListingDescriptionPrompt(dto), {
        ...runtime,
        systemPrompt: LISTING_DESCRIPTION_SYSTEM_PROMPT,
        maxTokens: Math.max(runtime.maxTokens, 900),
      });
      const text = tidyGeneratedDescription(result.text);
      if (!text) throw new Error('пустой ответ');
      return { text };
    } catch {
      throw new BadRequestException('Модель не ответила. Попробуйте ещё раз через минуту или напишите описание вручную.');
    }
  }
}
