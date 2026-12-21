import {
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AdminGuard, AuthenticatedGuard, StudentGuard } from '../common/guards';
import { isHtmx } from '../common/session';
import { ViewService } from '../common/view.service';
import { DB, type Database } from '../db/db.module';
import type { PublicProject } from '../events/project-events.bus';
import { adminNavbar, cardStatus, chromeFor, studentNavbar, toCardVM, toClaimCardVM, toDetailVM, toMyProjectVM } from '../views/presenters';
import type { BoardPageVM, BoardResultsVM, CardStatus, MyProjectsPageVM } from '../views/view-models';
import { ProposalsService } from '../proposals/proposals.service';
import { proposalWindowHours } from '../proposals/proposal-window';
import { type ClaimResult, ProjectsService } from './projects.service';
import { loadViewer, Viewer } from './viewer';

const STATUS_OPTIONS: BoardPageVM['filter']['statusOptions'] = [
  { value: 'all', label: 'Semua' },
  { value: 'open', label: 'Tersedia' },
  { value: 'soon', label: 'Segera rilis' },
  { value: 'full', label: 'Penuh' },
];

const nextSteps = () => [
  { title: 'Kirim proposal', desc: `Paling lambat ${proposalWindowHours()} jam setelah klaim, atau slot dilepas otomatis. Susun dari brief; pertanyaan ke admin program.` },
  { title: 'Tunggu persetujuan', desc: 'Admin mereview proposal Anda. Jika diminta revisi, perbaiki lalu kirim ulang.' },
  { title: 'Perkenalan & kickoff', desc: 'Setelah disetujui, kontak PIC terbuka. Kirim salam dan jadwalkan kickoff dalam 2×24 jam.' },
];

/** Tahap proyek terbaru → langkah yang disorot di "Langkah berikutnya". */
const currentStep = (status: string | null) => (status === 'approved' ? 2 : status === 'submitted' ? 1 : 0);

interface BoardQuery {
  q?: string;
  kategori?: string;
  status?: string;
}

@Controller()
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly proposals: ProposalsService,
    private readonly views: ViewService,
    @Inject(DB) private readonly db: Database,
  ) {}

  @Get()
  home(@Req() req: Request, @Res() res: Response) {
    if (!req.user) return res.redirect('/auth/login');
    return res.redirect(req.user.role === 'admin' ? '/admin' : '/projects');
  }

  // ── Board ──────────────────────────────────────────────────────────────
  /**
   * Halaman board. Filter berupa form GET biasa; permintaan HTMX dari form filter
   * (atau pemicu `project-claimed`) hanya menerima partial hasil (#project-results).
   */
  @Get('projects')
  @UseGuards(AuthenticatedGuard)
  async board(@Req() req: Request, @Res() res: Response, @Query() query: BoardQuery) {
    const [all, viewer] = await Promise.all([this.projects.listBoard(), loadViewer(this.db, req.user!)]);
    const filter = normalizeFilter(query);
    const results = this.boardResults(all, viewer, filter);

    if (isHtmx(req) && !req.get('HX-History-Restore-Request')) {
      return res.send(this.views.render('partials/board-results', results));
    }

    const categories = [...new Set(all.map((p) => p.category).filter((c): c is string => !!c))].sort();
    if (filter.kategori !== 'Semua' && !categories.includes(filter.kategori)) categories.push(filter.kategori);
    const nextRelease = await this.projects.nextRelease();
    const vm: BoardPageVM = {
      ...chromeFor(req.user!, viewer, 'projects'),
      intro:
        viewer.role === 'student'
          ? `Setiap peserta dapat mengambil ${viewer.maxActive} proyek. Slot dibagikan berdasarkan urutan klaim, dan proposal wajib dikirim dalam ${proposalWindowHours()} jam setelah klaim.`
          : 'Tampilan board seperti yang dilihat peserta. Admin tidak dapat mengambil proyek.',
      nextRelease: nextRelease ? this.views.helpers.fmtRelease(nextRelease) : null,
      nextReleaseIso: nextRelease ? nextRelease.toISOString() : null,
      filter: { ...filter, kategoriOptions: ['Semua', ...categories], statusOptions: STATUS_OPTIONS },
      actionUrl: '/projects',
      sseUrl: '/events/projects',
      results,
    };
    res.render('pages/board', { title: 'Daftar proyek', ...vm });
  }

  private boardResults(all: PublicProject[], viewer: Viewer, f: ReturnType<typeof normalizeFilter>): BoardResultsVM {
    const q = f.q.toLowerCase();
    const visible = all.filter(
      (p) =>
        (f.kategori === 'Semua' || p.category === f.kategori) &&
        (f.status === 'all' || cardStatus(p) === f.status) &&
        (!q || [p.businessName, p.title, p.summary, p.location, ...(p.tags ?? [])].join(' ').toLowerCase().includes(q)),
    );
    return { projects: visible.map((p) => toCardVM(p, viewer)), total: all.length, resetUrl: '/projects' };
  }

  // ── Detail ─────────────────────────────────────────────────────────────
  @Get('projects/:id')
  @UseGuards(AuthenticatedGuard)
  async detail(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    const [project, viewer] = await Promise.all([this.projects.findPublic(id), loadViewer(this.db, req.user!)]);
    if (!project) throw new NotFoundException('Proyek tidak ditemukan atau belum dibuka.');
    const vm = toDetailVM(project, toClaimCardVM(project, viewer), chromeFor(req.user!, viewer, 'projects'));
    res.render('pages/project-detail', vm);
  }

  /**
   * "Lihat sebagai siswa": halaman detail persis seperti dilihat peserta yang kuotanya masih kosong,
   * untuk status apa pun (draft/scheduled juga), supaya admin bisa mengecek hasil kurasi sebelum tayang.
   * Panel klaim ditampilkan tapi tidak bisa dipakai (inert).
   */
  @Get('admin/projects/:id/preview')
  @UseGuards(AdminGuard)
  async adminPreview(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    const project = await this.projects.findBrief(id);
    if (!project) throw new NotFoundException('Proyek tidak ditemukan.');
    const student: Viewer = {
      role: 'student',
      studentId: null,
      claimedIds: new Set(),
      activeCount: 0,
      maxActive: 1,
      unread: 0,
      rejectedIds: new Set(),
      proposalDue: null,
    };
    const h = this.views.helpers;
    const statusNote: Record<string, string> = {
      draft: 'Draft: belum terlihat oleh peserta.',
      scheduled: `Terjadwal: tayang ${project.releaseAt ? h.fmtRelease(project.releaseAt) : 'sesuai jadwal'}.`,
      open: 'Sedang tayang di board.',
      full: 'Sedang tayang di board (kuota penuh).',
      closed: 'Ditutup: tidak terlihat di board.',
    };
    const vm = toDetailVM(project, toClaimCardVM(project, student), {
      chrome: 'admin' as const,
      navbar: adminNavbar(req.user!, 'projects'),
    });
    res.render('pages/project-detail', {
      ...vm,
      backUrl: `/admin/projects/${id}`,
      preview: { note: statusNote[project.status] ?? '', editUrl: `/admin/projects/${id}` },
    });
  }

  /** Panel klaim: idle ⇄ confirm (tombol "Ambil proyek ini" / "Batal"). */
  @Get('projects/:id/claim-card')
  @UseGuards(AuthenticatedGuard)
  async claimCard(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('state') state: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const [project, viewer] = await Promise.all([this.projects.findPublic(id), loadViewer(this.db, req.user!)]);
    if (!project) throw new NotFoundException('Proyek tidak ditemukan atau belum dibuka.');
    const vm = toClaimCardVM(project, viewer, state === 'confirm' ? 'confirm' : 'idle');
    res.send(this.views.render('partials/claim-card', vm));
  }

  // ── Klaim ──────────────────────────────────────────────────────────────
  /**
   * Klaim atomik (lihat ProjectsService.claim). Respons bergantung pada elemen pemicu:
   *  - HX-Target = claim-card   → panel klaim di halaman detail (done / idle + error)
   *  - lainnya (kartu board)    → kartu terbaru sebagai OOB (lihat partials/project-card)
   * Keduanya + toast OOB + pill kuota OOB. Sukses juga memicu `project-claimed`
   * agar board memuat ulang hasil (tombol proyek lain ikut terkunci bila batas tercapai).
   * Tanpa HTMX (JS mati) → redirect ke halaman detail.
   */
  @Post('projects/:id/claim')
  @HttpCode(200)
  @UseGuards(StudentGuard)
  async claim(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    const result = await this.projects.claim(id, req.user!.uid);
    if (result.ok) void this.proposals.notifyClaimed(req.user!.uid, id);
    if (!isHtmx(req)) return res.redirect(303, result.ok ? '/my-projects' : `/projects/${id}`);

    const [project, viewer] = await Promise.all([this.projects.findPublic(id), loadViewer(this.db, req.user!)]);
    const toast = result.ok
      ? this.views.toast(
          'success',
          `Proyek ${result.project.businessName} berhasil diambil. Kirim proposal sebelum ${this.views.helpers.fmtTime(result.proposalDueAt)} WIB di Proyek saya.`,
        )
      : await this.claimFailedToast(id, project?.category ?? null, project?.businessName ?? null, result);
    const quota = this.views.render('partials/quota-pill', { ...studentNavbar(req.user!, viewer, null).quota, oob: true });
    // Dipicu pada <body> (bukan elemen pemicu, yang mungkin sudah diganti SSE) → form filter board memuat ulang hasil.
    if (result.ok) res.set('HX-Trigger', JSON.stringify({ 'project-claimed': { target: 'body' } }));

    let main = '';
    if (project) {
      main =
        req.get('HX-Target') === 'claim-card'
          ? this.views.render('partials/claim-card', {
              ...toClaimCardVM(project, viewer, 'idle', result.ok ? null : result.message),
              ...(result.ok ? { doneTitle: undefined } : {}), // "Proyek berhasil diambil"
            })
          : this.views.render('partials/project-card', { ...toCardVM(project, viewer), live: true, oob: true });
    } else {
      res.set('HX-Reswap', 'none');
    }
    res.send(main + toast + quota);
  }

  /**
   * Kalah cepat (slot habis) → jangan berhenti di "Penuh": arahkan langsung ke proyek lain yang
   * masih punya slot, diutamakan kategori yang sama, dengan filter board sudah terpasang.
   */
  private async claimFailedToast(
    id: string,
    category: string | null,
    businessName: string | null,
    result: Extract<ClaimResult, { ok: false }>,
  ) {
    if (result.reason !== 'unavailable' && result.reason !== 'rejected_before') {
      return this.views.toast('error', result.message);
    }
    const alt = await this.projects.alternatives(id, category);
    const title = result.reason === 'unavailable' ? 'Slot sudah habis' : 'Tidak bisa diambil';
    const lead = result.reason === 'unavailable' ? `Slot ${businessName ?? 'proyek ini'} baru saja habis.` : result.message;
    if (alt.same > 0 && category) {
      const qs = new URLSearchParams({ status: 'open', kategori: category });
      return this.views.toast('error', `${lead} ${alt.same} proyek ${category} lain masih punya slot.`, title, {
        label: `Lihat ${alt.same} proyek ${category}`,
        href: `/projects?${qs}`,
      });
    }
    if (alt.total > 0) {
      return this.views.toast('error', `${lead} ${alt.total} proyek lain masih punya slot.`, title, {
        label: `Lihat ${alt.total} proyek tersedia`,
        href: '/projects?status=open',
      });
    }
    const next = await this.projects.nextRelease();
    return this.views.toast(
      'error',
      `${lead} Semua slot yang dibuka saat ini sudah terambil.${next ? ` Batch berikutnya dibuka ${this.views.helpers.fmtRelease(next)}.` : ''}`,
      title,
    );
  }

  // ── Proyek saya ────────────────────────────────────────────────────────
  @Get('my-projects')
  @UseGuards(StudentGuard)
  async myProjects(
    @Req() req: Request,
    @Res() res: Response,
    @Query('flash') flash?: string,
    @Query('flashKind') flashKind?: string,
  ) {
    const [rows, viewer, expired] = await Promise.all([
      this.projects.myProjects(req.user!.uid),
      loadViewer(this.db, req.user!),
      this.proposals.recentlyExpired(req.user!.uid),
    ]);
    const full = viewer.activeCount >= viewer.maxActive;
    const vm: MyProjectsPageVM = {
      navbar: studentNavbar(req.user!, viewer, 'my'),
      intro: !rows.length
        ? 'Proyek yang Anda ambil akan muncul di sini. Kontak PIC UMKM terbuka setelah proposal Anda disetujui.'
        : rows.some((r) => r.contact)
          ? 'Kontak PIC UMKM bersifat rahasia. Gunakan hanya untuk koordinasi proyek ini.'
          : full
            ? `Anda sudah mencapai batas ${viewer.maxActive} proyek. Kirim proposal agar kontak PIC UMKM bisa dibuka.`
            : 'Kirim proposal agar kontak PIC UMKM bisa dibuka.',
      // Lewati pemberitahuan bila proyek yang sama sudah diambil ulang.
      expired: expired
        .filter((e) => !rows.some((r) => r.project.id === e.projectId && r.allocationStatus === 'active'))
        .map((e) => ({
          businessName: e.businessName,
          at: this.views.helpers.fmtDateTimeLong(e.cancelledAt),
          kind:
            e.cancelReason === 'proposal_rejected'
              ? ('rejected' as const)
              : e.proposalStatus === 'revision_requested'
                ? ('revision_expired' as const)
                : ('expired' as const),
          note: e.cancelReason === 'proposal_rejected' ? e.adminNote : null,
        })),
      projects: rows.map(toMyProjectVM),
      steps: nextSteps(),
      stepCurrent: currentStep(rows[0]?.proposal?.id ? rows[0].proposal.status : null),
      boardUrl: '/projects',
    };
    res.render('pages/my-projects', { title: 'Proyek saya', flash, flashKind: flashKind === 'error' ? 'error' : undefined, ...vm });
  }
}

function normalizeFilter(query: BoardQuery) {
  const status = ['open', 'soon', 'full'].includes(query.status ?? '') ? (query.status as CardStatus) : 'all';
  return {
    q: (query.q ?? '').trim().slice(0, 100),
    kategori: (query.kategori ?? '').trim() || 'Semua',
    status: status as 'all' | CardStatus,
  };
}
