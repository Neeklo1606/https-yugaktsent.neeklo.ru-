import { Module } from '@nestjs/common';
import { SitemapService } from './sitemap.service';
import { SitemapController } from './sitemap.controller';
import { SitemapAdminController } from './sitemap-admin.controller';
import { IndexNowService } from './indexnow.service';

@Module({
  controllers: [SitemapController, SitemapAdminController],
  providers: [SitemapService, IndexNowService],
  exports: [SitemapService, IndexNowService],
})
export class SitemapModule {}
