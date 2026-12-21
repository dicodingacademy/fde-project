import { Controller, Get, Header, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { StudentGuard } from '../common/guards';
import { ViewService } from '../common/view.service';
import { toNotificationVM } from '../views/presenters';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
@UseGuards(StudentGuard)
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly views: ViewService,
  ) {}

  /**
   * Isi popover lonceng (HTMX, dimuat saat lonceng diklik). Ditampilkan dengan tanda "baru" sesuai
   * keadaan sebelum dibuka, lalu semuanya ditandai dibaca dan lencana di lonceng di-reset (OOB).
   */
  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() req: Request, @Res() res: Response) {
    const uid = req.user!.uid;
    const rows = await this.notifications.list(uid);
    await this.notifications.markAllRead(uid);
    if (req.get('HX-Request') !== 'true') return res.redirect(303, '/my-projects');
    res.send(
      this.views.render('partials/notification-list', { items: rows.map(toNotificationVM) }) +
        this.views.render('partials/notif-bell', { unread: 0, oob: true }),
    );
  }

  /** Lencana lonceng; di-poll tiap 60 detik selama tab terlihat. */
  @Get('badge')
  @Header('Cache-Control', 'no-store')
  async badge(@Req() req: Request, @Res() res: Response) {
    res.send(this.views.render('partials/notif-bell', { unread: await this.notifications.unreadCount(req.user!.uid) }));
  }
}
