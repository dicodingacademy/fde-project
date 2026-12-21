import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import { defaultBannerUrl } from '../uploads/default-banner';
import type { Request, Response } from 'express';
import { isHtmx } from '../common/session';
import { ViewService } from '../common/view.service';
import {
  ADMIN_STATS,
  ADMIN_STATUS_OPTIONS,
  adminNavbar,
  BASE,
  claimCard,
  DETAIL,
  KATEGORI,
  MY_PROJECT_APPROVED,
  MY_PROJECT_LOCKED,
  navbar,
  NEXT_STEPS,
  RAW_PROJECTS,
  RAW_ROWS,
  STATUS_OPTIONS,
  toCard,
  toRow,
} from './sample-data';
import type {
  AdminProjectsPageVM,
  AdminStatus,
  BoardPageVM,
  BoardResultsVM,
  CardStatus,
  ClaimState,
  LoginPageVM,
  MyProjectsPageVM,
  ProjectDetailVM,
} from '../views/view-models';

/**
 * Pratinjau hasil konversi desain (index.html) ke Eta, memakai data contoh — tanpa DB & tanpa login.
 * Hanya didaftarkan bila NODE_ENV !== 'production' (lihat AppModule).
 * Endpoint aksi (klaim, publish, dsb.) meniru respons HTMX yang nanti dikirim controller asli.
 */
@Controller('design')
export class DesignPreviewController {
  constructor(private readonly views: ViewService) {}

  @Get()
  index(@Res() res: Response) {
    const screens = [
      { label: '01 · Login siswa', route: '/login', href: `${BASE}/login`, template: 'views/pages/login.eta' },
      { label: '02 · Project board', route: '/projects', href: `${BASE}/projects`, template: 'views/pages/board.eta' },
      { label: '03 · Detail proyek', route: '/projects/:id', href: `${BASE}/projects/kopi-lereng-merapi`, template: 'views/pages/project-detail.eta' },
      { label: '03b · Detail — konfirmasi klaim', route: '/projects/:id', href: `${BASE}/projects/kopi-lereng-merapi?state=confirm`, template: 'views/partials/claim-card.eta' },
      { label: '03c · Detail — klaim berhasil', route: '/projects/:id', href: `${BASE}/projects/kopi-lereng-merapi?state=done`, template: 'views/partials/claim-card.eta' },
      { label: '04 · Proyek saya — kontak terkunci', route: '/my-projects', href: `${BASE}/my-projects`, template: 'views/pages/my-projects.eta' },
      { label: '04b · Proyek saya — proposal disetujui', route: '/my-projects', href: `${BASE}/my-projects?state=approved`, template: 'views/pages/my-projects.eta' },
      { label: '05 · Dashboard kurasi admin', route: '/admin/projects', href: `${BASE}/admin/projects`, template: 'views/pages/admin/projects.eta' },
      { label: 'Partial · Navbar siswa', route: '—', href: `${BASE}/partials/navbar`, template: 'views/partials/navbar.eta' },
      { label: 'Partial · Kartu proyek', route: '—', href: `${BASE}/partials/project-card`, template: 'views/partials/project-card.eta' },
    ];
    res.render('preview/index', { screens });
  }

  // ── 01 Login ───────────────────────────────────────────────────────────
  @Get('login')
  login(@Res() res: Response, @Query('error') error?: string) {
    const vm: LoginPageVM = {
      googleUrl: '/auth/google',
      otpRequestUrl: '/auth/otp/request',
      error: error ? 'Email Google Anda tidak terdaftar sebagai peserta eligible.' : null,
      adminContactUrl: 'mailto:admin@fde-umkm.id',
    };
    res.render('pages/login', vm);
  }

  @Post('login')
  logout(@Res() res: Response) {
    res.redirect(`${BASE}/login`);
  }

  // ── 02 Board ───────────────────────────────────────────────────────────
  @Get('projects')
  board(
    @Req() req: Request,
    @Res() res: Response,
    @Query('q') q = '',
    @Query('kategori') kategori = 'Semua',
    @Query('status') status: 'all' | CardStatus = 'all',
  ) {
    const qq = q.trim().toLowerCase();
    const visible = RAW_PROJECTS.filter(
      (p) =>
        (kategori === 'Semua' || p.kategori === kategori) &&
        (status === 'all' || p.st === status) &&
        (!qq || `${p.umkm} ${p.ringkasan}`.toLowerCase().includes(qq)),
    );
    const results: BoardResultsVM = {
      projects: visible.map((p) => toCard(p)),
      total: RAW_PROJECTS.length,
      resetUrl: `${BASE}/projects`,
    };
    // Filter via HTMX → cukup kirim partial hasil.
    if (isHtmx(req)) return res.send(this.views.render('partials/board-results', results));

    const vm: BoardPageVM = {
      chrome: 'student',
      navbar: navbar('projects', 0),
      intro:
        'Setiap peserta dapat mengambil 1 proyek. Slot dibagikan berdasarkan urutan klaim, jadi baca brief dengan teliti sebelum mengambil.',
      nextRelease: 'Senin, 21 Desember 2026 · 10:00 WIB',
      filter: { q, kategori, status, kategoriOptions: KATEGORI, statusOptions: STATUS_OPTIONS },
      actionUrl: `${BASE}/projects`,
      sseUrl: null,
      results,
    };
    res.render('pages/board', vm);
  }

  /** Klaim dari kartu board (HX-Target = project-<id>) atau dari panel detail (HX-Target = claim-card). */
  @Post('projects/:id/claim')
  @HttpCode(200)
  claim(@Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const toast = (kind: 'success' | 'error', message: string) =>
      `<div hx-swap-oob="afterbegin:#toasts">${this.views.render('components/toast', { kind, message })}</div>`;

    if (req.get('HX-Target') === 'claim-card') {
      const html = this.views.render('partials/claim-card', claimCard('done'));
      return res.send(html + toast('success', 'Proyek berhasil diambil. Kirim proposal dari halaman Proyek saya.'));
    }
    const raw = RAW_PROJECTS.find((p) => p.id === id);
    if (!raw) return res.send(toast('error', 'Proyek tidak ditemukan.'));
    const card = this.views.render('partials/project-card', { ...toCard(raw, true), live: true, oob: true });
    res.send(card + toast('success', `Proyek ${raw.umkm} kini milik Anda.`));
  }

  // ── 03 Detail ──────────────────────────────────────────────────────────
  @Get('projects/:id')
  detail(@Res() res: Response, @Query('state') state: ClaimState = 'idle') {
    const claim = claimCard(state);
    const taken = claim.slots.taken;
    const vm: ProjectDetailVM = {
      chrome: 'student',
      navbar: navbar('projects', state === 'done' ? 1 : 0),
      ...DETAIL,
      slotText: `Tersisa ${claim.slots.max - taken} dari ${claim.slots.max} slot`,
      claim,
      banner: { url: defaultBannerUrl(DETAIL.id), alt: '', fallback: defaultBannerUrl(DETAIL.id), isDefault: true },
    };
    res.render('pages/project-detail', vm);
  }

  @Get('projects/:id/claim-card')
  claimCardFragment(@Res() res: Response, @Query('state') state: ClaimState = 'idle') {
    res.send(this.views.render('partials/claim-card', claimCard(state)));
  }

  // ── 04 Proyek saya ─────────────────────────────────────────────────────
  @Get('my-projects')
  myProjects(@Res() res: Response, @Query('empty') empty?: string, @Query('state') state?: string) {
    const approved = state === 'approved';
    const vm: MyProjectsPageVM = {
      navbar: navbar('my', empty ? 0 : 1),
      intro: empty
        ? 'Proyek yang Anda ambil akan muncul di sini. Kontak PIC UMKM terbuka setelah proposal Anda disetujui.'
        : approved
          ? 'Kontak PIC UMKM bersifat rahasia. Gunakan hanya untuk koordinasi proyek ini.'
          : 'Anda sudah mencapai batas 1 proyek. Kirim proposal agar kontak PIC UMKM bisa dibuka.',
      expired: [],
      projects: empty ? [] : [approved ? MY_PROJECT_APPROVED : MY_PROJECT_LOCKED],
      steps: NEXT_STEPS,
      stepCurrent: approved ? 2 : 0,
      boardUrl: `${BASE}/projects`,
    };
    res.render('pages/my-projects', vm);
  }

  // ── 05 Admin ───────────────────────────────────────────────────────────
  @Get('admin/projects')
  admin(
    @Req() req: Request,
    @Res() res: Response,
    @Query('q') q = '',
    @Query('status') status: 'all' | AdminStatus = 'all',
  ) {
    const qq = q.trim().toLowerCase();
    const rows = RAW_ROWS.filter(
      (r) =>
        (status === 'all' || r.status === status) &&
        (!qq || `${r.umkm} ${r.tallyRef}`.toLowerCase().includes(qq)),
    ).map(toRow);
    if (isHtmx(req)) return res.send(this.views.render('partials/submission-rows', { rows }));

    const vm: AdminProjectsPageVM = {
      navbar: adminNavbar,
      webhook: { active: true, lastSync: 'sinkron terakhir 15:20 WIB' },
      syncUrl: `${BASE}/admin/sync`,
      stats: ADMIN_STATS,
      filter: { q, status, options: ADMIN_STATUS_OPTIONS },
      actionUrl: `${BASE}/admin/projects`,
      total: RAW_ROWS.length,
      rows,
    };
    res.render('pages/admin/projects', vm);
  }

  @Post('admin/projects/:id/publish')
  @HttpCode(200)
  publish(@Param('id') id: string, @Res() res: Response) {
    const raw = RAW_ROWS.find((r) => r.id === id);
    if (!raw) return res.status(404).send('');
    const row = toRow({ ...raw, status: 'open', isNew: false, statusNote: `0 dari ${raw.maxSlots} slot terisi` });
    const toast = this.views.render('components/toast', { kind: 'success', message: `${raw.umkm} tayang di board peserta.` });
    res.send(this.views.render('partials/submission-row', row) + `<div hx-swap-oob="afterbegin:#toasts">${toast}</div>`);
  }

  @Post('admin/projects/:id/slots')
  @HttpCode(204)
  slots(@Body('maxSlots') _maxSlots: string) {
    return;
  }

  @Post('admin/sync')
  @HttpCode(200)
  @Header('Content-Type', 'text/html; charset=utf-8')
  sync() {
    const toast = this.views.render('components/toast', { kind: 'success', message: 'Sinkronisasi Tally selesai — tidak ada submission baru.' });
    return `<div hx-swap-oob="afterbegin:#toasts">${toast}</div>`;
  }

  // ── Partial terisolasi ─────────────────────────────────────────────────
  @Get('partials/navbar')
  partialNavbar(@Res() res: Response, @Query('full') full?: string) {
    res.render('preview/partial', {
      title: 'Partial · Navbar siswa',
      partial: '/partials/navbar',
      data: navbar('projects', full ? 1 : 0),
    });
  }

  @Get('partials/project-card')
  partialCard(@Res() res: Response) {
    res.render('preview/partial', {
      title: 'Partial · Kartu proyek',
      partial: '/partials/project-card',
      data: toCard(RAW_PROJECTS[0]!),
      frameStyle: 'width: 384px; padding: 0; background: var(--muted)',
    });
  }
}
