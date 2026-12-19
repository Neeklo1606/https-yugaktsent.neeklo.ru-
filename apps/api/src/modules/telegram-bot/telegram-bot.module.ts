import { Module } from '@nestjs/common';
import { RequestsModule } from '../requests/requests.module';
import { ListingsModule } from '../listings/listings.module';
import { BlocksModule } from '../blocks/blocks.module';
import { RegionsModule } from '../regions/regions.module';
import { TelegramClientBotService } from './telegram-client-bot.service';

/** Клиентский Telegram-бот: подбор квартир, новостройки, ипотека, заявки, контакты. */
@Module({
  imports: [RequestsModule, ListingsModule, BlocksModule, RegionsModule],
  providers: [TelegramClientBotService],
})
export class TelegramBotModule {}
