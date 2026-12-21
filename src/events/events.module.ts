import { Global, Module } from '@nestjs/common';
import { EventsController } from './events.controller';
import { ProjectEventsBus } from './project-events.bus';

@Global()
@Module({
  controllers: [EventsController],
  providers: [ProjectEventsBus],
  exports: [ProjectEventsBus],
})
export class EventsModule {}
