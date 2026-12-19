import { Module } from '@nestjs/common';
import { AdminTodayController } from './admin-today.controller';

@Module({ controllers: [AdminTodayController] })
export class AdminTodayModule {}
