import { Module } from '@nestjs/common';
import { ProposalsModule } from '../proposals/proposals.module';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { ReleaseScheduler } from './release.scheduler';

@Module({
  imports: [ProposalsModule],
  controllers: [ProjectsController],
  providers: [ProjectsService, ReleaseScheduler],
  exports: [ProjectsService],
})
export class ProjectsModule {}
