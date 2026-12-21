import { Global, Module } from '@nestjs/common';
import { AdminGuard, AuthenticatedGuard, StudentGuard } from './guards';
import { MailService } from './mail.service';
import { ViewService } from './view.service';

@Global()
@Module({
  providers: [ViewService, MailService, StudentGuard, AdminGuard, AuthenticatedGuard],
  exports: [ViewService, MailService, StudentGuard, AdminGuard, AuthenticatedGuard],
})
export class CommonModule {}
