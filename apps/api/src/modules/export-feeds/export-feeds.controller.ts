import { Controller, Get, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public, Roles } from '../../auth/decorators';
import { ExportFeedsService, type ExportFeedName } from './export-feeds.service';

/**
 * Публичные XML-фиды для площадок. Только опубликованные объекты; кэш 30 минут.
 * Площадки забирают фид по ссылке сами — ссылки и инструкция в админке «Выгрузка на площадки».
 */
@ApiTags('Export feeds')
@Controller('export')
export class ExportFeedsController {
  constructor(private readonly service: ExportFeedsService) {}

  @Public()
  @Get('yandex-realty.xml')
  @ApiOperation({ summary: 'Фид Яндекс Недвижимости (realty-feed)' })
  yandex(@Res() res: Response) {
    return this.send('yandex', res);
  }

  @Public()
  @Get('avito.xml')
  @ApiOperation({ summary: 'Фид Авито (Autoload, formatVersion 3)' })
  avito(@Res() res: Response) {
    return this.send('avito', res);
  }

  @Public()
  @Get('cian.xml')
  @ApiOperation({ summary: 'Фид ЦИАН (feed_version 2)' })
  cian(@Res() res: Response) {
    return this.send('cian', res);
  }

  private async send(name: ExportFeedName, res: Response) {
    const feed = await this.service.getFeed(name);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.setHeader('Last-Modified', feed.generatedAt.toUTCString());
    res.setHeader('X-Robots-Tag', 'noindex');
    res.send(feed.xml);
  }
}

@ApiTags('Admin / Export feeds')
@ApiBearerAuth()
@Controller('admin/export-feeds')
export class ExportFeedsAdminController {
  constructor(private readonly service: ExportFeedsService) {}

  @Get('summary')
  @Roles('editor')
  @ApiOperation({ summary: 'Сколько объектов уходит на каждую площадку и почему остальные пропущены' })
  summary() {
    return this.service.summary();
  }
}
