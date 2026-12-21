import { Module } from '@nestjs/common';
import { ProposalExpiryScheduler } from './proposal-expiry.scheduler';
import { ProposalsController } from './proposals.controller';
import { ProposalsService } from './proposals.service';

@Module({
  controllers: [ProposalsController],
  providers: [ProposalsService, ProposalExpiryScheduler],
  exports: [ProposalsService],
})
export class ProposalsModule {}
