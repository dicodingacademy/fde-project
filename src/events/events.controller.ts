import { Controller, Inject, MessageEvent, Req, Sse, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { defer, filter, interval, map, merge, mergeMap, Observable } from 'rxjs';
import { AuthenticatedGuard } from '../common/guards';
import { ViewService } from '../common/view.service';
import { DB, type Database } from '../db/db.module';
import { loadViewer, Viewer } from '../projects/viewer';
import { toCardVM } from '../views/presenters';
import { isOnBoard, ProjectEventsBus, ProjectEvent } from './project-events.bus';

@Controller('events')
export class EventsController {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly bus: ProjectEventsBus,
    private readonly views: ViewService,
  ) {}

  /**
   * Stream SSE per koneksi. Kartu dirender untuk *penonton ini* (tombol "Proyek Anda" vs
   * "Ambil" vs "Penuh"), sehingga potongan HTML bisa langsung di-swap HTMX tanpa logika klien.
   *
   * Nama event SSE:
   *   project-<id>  → ganti kartu (sse-swap pada kartu, hx-swap="outerHTML")
   *   project-new   → sisipkan kartu baru di awal daftar
   */
  @Sse('projects')
  @UseGuards(AuthenticatedGuard)
  stream(@Req() req: Request): Observable<MessageEvent> {
    const user = req.user!;
    return defer(async () => loadViewer(this.db, user)).pipe(
      mergeMap((viewer) =>
        merge(
          this.bus.events$.pipe(
            map((evt) => this.toMessage(evt, viewer)),
            filter((m): m is MessageEvent => m !== null),
          ),
          // Heartbeat agar proxy/load balancer tidak memutus koneksi idle.
          interval(25_000).pipe(map((): MessageEvent => ({ type: 'ping', data: String(Date.now()) }))),
        ),
      ),
    );
  }

  private toMessage(evt: ProjectEvent, viewer: Viewer): MessageEvent | null {
    if (evt.kind === 'removed') {
      // Fragmen kosong + outerHTML = elemen kartu terhapus.
      return { type: `project-${evt.projectId}`, data: '<template></template>' };
    }

    const { project } = evt;
    if (evt.kind === 'updated' && evt.actorStudentId && evt.actorStudentId === viewer.studentId) {
      if (evt.actorChange === 'claimed' && !viewer.claimedIds.has(project.id)) {
        viewer.claimedIds.add(project.id);
        viewer.activeCount++;
      } else if (evt.actorChange === 'released' && viewer.claimedIds.delete(project.id)) {
        viewer.activeCount = Math.max(0, viewer.activeCount - 1);
      }
    }
    if (!isOnBoard(project.status)) {
      return { type: `project-${project.id}`, data: '<template></template>' };
    }
    const html = this.views.render('partials/project-card', { ...toCardVM(project, viewer), live: true });
    return { type: evt.kind === 'published' ? 'project-new' : `project-${project.id}`, data: html };
  }
}
