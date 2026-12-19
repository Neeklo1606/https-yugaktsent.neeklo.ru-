import { Module } from '@nestjs/common';
import { ExportFeedsAdminController, ExportFeedsController } from './export-feeds.controller';
import { ExportFeedsService } from './export-feeds.service';

@Module({
  controllers: [ExportFeedsController, ExportFeedsAdminController],
  providers: [ExportFeedsService],
})
export class ExportFeedsModule {}
