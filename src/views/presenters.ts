/**
 * Presenter: hasil query DB + konteks penonton → view model untuk template di `views/`.
 *
 * Semua keputusan tampilan (label tombol, teks slot, status kartu) ada di sini, sehingga
 * jalur render halaman, respons HTMX, dan siaran SSE menghasilkan HTML yang identik.
 * Data kontak UMKM hanya dipetakan oleh `toMyProjectVM` — dipanggil khusus dari /my-projects.
 */
import type { SessionUser } from '../common/session';
import type { notifications } from '../db/schema';
import { defaultBannerUrl } from '../uploads/default-banner';
import { viewHelpers as h } from '../common/view.service';
import type { Project } from '../db/schema';
import type { PublicProject } from '../events/project-events.bus';
import type { ProjectsService } from '../projects/projects.service';
import type { Viewer } from '../projects/viewer';
import type {
  AdminNavbarVM,
  AdminStatus,
  CardStatus,
  ClaimCardVM,
  ClaimState,
  MyProjectVM,
  NavbarVM,
  NotificationVM,
  ProjectCardVM,
  ProjectDetailVM,
  ProposalPanelVM,
  ProposalRowVM,
  SubmissionRowVM,
} from './view-models';
import type { ProposalsService } from '../proposals/proposals.service';

export type BriefProject = NonNullable<Awaited<ReturnType<ProjectsService['findPublic']>>>;
export type MyProjectRow = Awaited<ReturnType<ProjectsService['myProjects']>>[number];
export type ProposalAdminRow = Awaited<ReturnType<ProposalsService['getAdminRow']>>;
import { proposalWindowHours, SUMMARY_MIN, proposalReviewHours } from '../proposals/proposal-window';

// ── Utilitas teks ────────────────────────────────────────────────────────
/** Pecah teks multi-baris → daftar (baris kosong & bullet "-", "•", "1." dibuang). */
export function lines(text?: string | null): string[] {
  return (text ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);
}

/** "Label: nilai" per baris → [{ label, value }]. Baris tanpa ":" dipakai utuh sebagai label. */
export function pairs(text?: string | null): { label: string; value: string }[] {
  return lines(text).map((l) => {
    const i = l.indexOf(':');
    return i > 0 ? { label: l.slice(0, i).trim(), value: l.slice(i + 1).trim() } : { label: l, value: '' };
  });
}

/** "081227450918" / "+62 812..." → { display: "+62 812-2745-0918", raw: "+6281227450918", url } */
export function formatWhatsapp(phone?: string | null) {
  if (!phone) return null;
  let d = phone.replace(/\D/g, '');
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  const local = d.startsWith('62') ? d.slice(2) : d;
  const groups = [local.slice(0, 3), local.slice(3, 7), local.slice(7)].filter(Boolean).join('-');
  return { display: d.startsWith('62') ? `+62 ${groups}` : `+${d}`, raw: `+${d}`, url: `https://wa.me/${d}` };
}

const OUTPUT_ICONS = ['code-2', 'book-open', 'upload-cloud'];
const displayName = (u: SessionUser) => u.name?.trim() || u.email.split('@')[0]!;

// ── Navbar ───────────────────────────────────────────────────────────────
export function studentNavbar(user: SessionUser, viewer: Viewer, active: NavbarVM['active']): NavbarVM {
  return {
    active,
    user: { name: displayName(user), email: user.email, initials: h.initials(displayName(user)) },
    quota: { used: viewer.activeCount, max: viewer.maxActive },
    unread: viewer.unread,
    proposalDue: viewer.proposalDue
      ? {
          iso: viewer.proposalDue.toISOString(),
          remaining: h.fmtCountdown(viewer.proposalDue),
          urgent: viewer.proposalDue.getTime() - Date.now() < 60 * 60_000,
        }
      : null,
    links: { home: '/projects', projects: '/projects', my: '/my-projects', logout: '/auth/logout' },
  };
}

const NOTIF_KINDS = ['approved', 'revision', 'rejected', 'expired', 'reminder'] as const;

export function toNotificationVM(n: typeof notifications.$inferSelect): NotificationVM {
  const mins = Math.floor((Date.now() - n.createdAt.getTime()) / 60_000);
  const when =
    mins < 1
      ? 'Baru saja'
      : mins < 60
        ? `${mins} menit lalu`
        : mins < 24 * 60
          ? `${Math.floor(mins / 60)} jam lalu`
          : `${h.fmtShortDate(n.createdAt)}, ${h.fmtTime(n.createdAt)}`;
  return {
    kind: (NOTIF_KINDS as readonly string[]).includes(n.kind) ? (n.kind as NotificationVM['kind']) : 'reminder',
    title: n.title,
    body: n.body,
    href: n.href,
    when,
    unread: !n.readAt,
  };
}

export type AdminSection = 'projects' | 'board' | 'allocations' | 'proposals' | 'students' | 'integrations';

export function adminNavbar(user: SessionUser, current: AdminSection): AdminNavbarVM {
  const items: [AdminSection, string, string][] = [
    ['projects', 'Kurasi submission', '/admin/projects'],
    ['board', 'Proyek tayang', '/projects'],
    ['allocations', 'Alokasi', '/admin/allocations'],
    ['proposals', 'Proposal', '/admin/proposals'],
    ['students', 'Peserta', '/admin/students'],
    ['integrations', 'Integrasi', '/admin/integrations'],
  ];
  return {
    user: { name: displayName(user) },
    links: items.map(([key, label, href]) => ({ label, href, current: key === current })),
    logoutUrl: '/auth/logout',
  };
}

/** Navbar sesuai peran: siswa → navbar putih + kuota; admin → navbar gelap. */
export function chromeFor(user: SessionUser, viewer: Viewer, active: NavbarVM['active']) {
  return user.role === 'admin'
    ? { chrome: 'admin' as const, navbar: adminNavbar(user, 'board') }
    : { chrome: 'student' as const, navbar: studentNavbar(user, viewer, active) };
}

// ── Board ────────────────────────────────────────────────────────────────
export function cardStatus(p: Pick<Project, 'status'>): CardStatus {
  return p.status === 'scheduled' ? 'soon' : p.status === 'full' ? 'full' : 'open';
}

function slotText(p: PublicProject): string {
  const status = cardStatus(p);
  if (status === 'soon') return p.releaseAt ? `Segera rilis: ${h.fmtWeekdayTime(p.releaseAt)}` : 'Segera rilis';
  if (status === 'full') return 'Kuota penuh';
  return `Tersisa ${Math.max(0, p.maxSlots - p.takenSlots)} dari ${p.maxSlots} slot`;
}

function stubFor(p: PublicProject): ProjectCardVM['stub'] {
  if (cardStatus(p) === 'soon') {
    return p.releaseAt
      ? { big: h.fmtTime(p.releaseAt), small: h.fmtWeekdayTime(p.releaseAt).split(' ')[0]! }
      : { big: '—', small: 'segera' };
  }
  return { big: String(Math.max(0, p.maxSlots - p.takenSlots)), small: `dari ${p.maxSlots} slot` };
}

/** Kenapa penonton ini tidak bisa mengklaim (null = bisa). */
function blockReason(p: PublicProject, viewer: Viewer): { label: string; note: string } | null {
  if (viewer.role !== 'student') return { label: 'Khusus peserta', note: 'Admin tidak dapat mengambil proyek.' };
  if (viewer.rejectedIds?.has(p.id)) {
    return { label: 'Pernah ditolak', note: 'Proposal Anda untuk proyek ini sudah ditolak, jadi proyek ini tidak bisa diambil lagi.' };
  }
  const status = cardStatus(p);
  if (status === 'soon') {
    return {
      label: 'Belum dibuka',
      note: p.releaseAt ? `Klaim dibuka ${h.fmtRelease(p.releaseAt)}.` : 'Proyek ini belum dibuka untuk klaim.',
    };
  }
  if (status === 'full') return { label: 'Kuota penuh', note: 'Semua slot proyek ini sudah diambil.' };
  if (viewer.activeCount >= viewer.maxActive) {
    return {
      label: 'Batas tercapai',
      note: `Anda sudah memiliki ${viewer.activeCount}/${viewer.maxActive} proyek aktif.`,
    };
  }
  return null;
}

const confirmText = (_p: PublicProject, viewer: Viewer) =>
  `Kuota jadi ${viewer.activeCount + 1}/${viewer.maxActive}. Klaim final.`;

export function toCardVM(p: PublicProject, viewer: Viewer): ProjectCardVM {
  const blocked = blockReason(p, viewer);
  const claim: ProjectCardVM['claim'] = viewer.claimedIds.has(p.id)
    ? { label: 'Proyek Anda', disabled: false, href: '/my-projects' }
    : blocked
      ? { label: blocked.label, disabled: true }
      : { label: 'Ambil proyek', disabled: false, url: `/projects/${p.id}/claim`, confirm: confirmText(p, viewer) };
  return {
    id: p.id,
    href: `/projects/${p.id}`,
    kategori: p.category ?? 'Lainnya',
    status: cardStatus(p),
    slotText: slotText(p),
    stub: stubFor(p),
    releaseIso: cardStatus(p) === 'soon' && p.releaseAt ? p.releaseAt.toISOString() : null,
    umkm: p.businessName,
    kota: p.location ?? '—',
    ringkasan: p.summary ?? '',
    tags: p.tags ?? [],
    claim,
  };
}

// ── Detail & panel klaim ─────────────────────────────────────────────────
export function toClaimCardVM(
  p: BriefProject,
  viewer: Viewer,
  requested: 'idle' | 'confirm' = 'idle',
  error?: string | null,
): ClaimCardVM {
  const blocked = blockReason(p, viewer);
  const owned = viewer.claimedIds.has(p.id);
  const state: ClaimState = owned ? 'done' : blocked ? 'blocked' : requested;
  const facts: ClaimCardVM['facts'] = [];
  if (p.deadline) facts.push({ icon: 'calendar-days', label: 'Batas pengerjaan', value: h.fmtLongDate(p.deadline) });
  if (p.duration) facts.push({ icon: 'clock', label: 'Estimasi durasi', value: p.duration });
  if (p.workFormat) facts.push({ icon: 'route', label: 'Format kerja', value: p.workFormat });
  const base = `/projects/${p.id}`;
  return {
    projectId: p.id,
    state,
    doneTitle: owned ? 'Proyek ini milik Anda' : undefined,
    slots: { taken: p.takenSlots, max: p.maxSlots },
    facts,
    quota: { used: viewer.activeCount, max: viewer.maxActive },
    urls: {
      confirm: `${base}/claim-card?state=confirm`,
      cancel: `${base}/claim-card?state=idle`,
      claim: `${base}/claim`,
      myProjects: '/my-projects',
    },
    blockedLabel: blocked?.label,
    note: state === 'blocked' ? blocked?.note : undefined,
    proposalHours: proposalWindowHours(),
    error,
  };
}

export function toDetailVM(
  p: BriefProject,
  claim: ClaimCardVM,
  chrome: ReturnType<typeof chromeFor>,
): ProjectDetailVM {
  return {
    ...chrome,
    backUrl: '/projects',
    id: p.id,
    kategori: p.category ?? 'Lainnya',
    status: cardStatus(p),
    slotText: slotText(p),
    title: p.title,
    umkm: p.businessName,
    kota: p.location ?? '—',
    briefDate: h.fmtLongDate(p.createdAt),
    curatedBy: p.publishedAt || p.status === 'scheduled' ? 'Dikurasi tim FDE' : null,
    facts: pairs(p.businessFacts).filter((f) => f.value),
    profil: p.profile ?? p.summary ?? '',
    masalah: {
      quote: p.problem ? quoted(p.problem) : null,
      source: p.problem && p.submissionId ? 'Dari formulir pengajuan UMKM' : null,
      note: p.problemNote,
    },
    tujuan: lines(p.needs),
    outputs: pairs(p.outputs).map((o, i) => ({
      icon: OUTPUT_ICONS[i % OUTPUT_ICONS.length]!,
      title: o.label,
      desc: o.value,
    })),
    contactTeaser: ['WhatsApp +62 8•• •••• ••••', 'PIC ••••• •••••'],
    banner: {
      url: p.bannerUrl ?? defaultBannerUrl(p.id),
      alt: p.bannerUrl ? `Foto usaha ${p.businessName}` : '',
      fallback: defaultBannerUrl(p.id),
      isDefault: !p.bannerUrl,
    },
    claim,
  };
}

const quoted = (t: string) => (/^["“]/.test(t.trim()) ? t.trim() : `"${t.trim()}"`);

// ── Proyek saya (SATU-SATUNYA presenter yang memetakan kontak) ────────────
export function toMyProjectVM(row: MyProjectRow): MyProjectVM {
  const p = row.project;
  const c = row.contact;
  const wa = formatWhatsapp(c?.whatsapp);
  return {
    id: p.id,
    kategori: p.category ?? 'Lainnya',
    statusLabel: row.allocationStatus === 'completed' ? 'Selesai' : 'Sedang dikerjakan',
    title: p.title,
    kota: p.location ?? '—',
    claimedAt: h.fmtDateTimeLong(row.claimedAt),
    deadline: p.deadline ? h.fmtLongDate(p.deadline) : 'Belum ditentukan',
    remaining: remainingDays(p.deadline),
    briefUrl: `/projects/${p.id}`,
    proposal: toProposalPanelVM(row),
    contactLock: c ? null : contactLock(row),
    contact: !c ? null : {
      picName: c.picName ?? 'Belum diisi admin',
      picRole: c?.picRole,
      email: c?.email,
      whatsappDisplay: wa?.display,
      whatsappRaw: wa?.raw,
      whatsappUrl: wa?.url,
      address: c?.address,
      mapsUrl: c?.mapsUrl ?? (c?.address ? `https://maps.google.com/?q=${encodeURIComponent(c.address)}` : null),
      group: c?.groupUrl
        ? {
            name: c.groupName ?? `FDE · ${p.businessName}`,
            desc: 'Berisi PIC UMKM, mentor FDE, dan anggota tim Anda.',
            url: c.groupUrl,
          }
        : null,
      notes: c?.notes,
    },
  };
}

/** Panel proposal untuk satu alokasi. `form` = nilai yang diketik ulang (mis. setelah error). */
export function toProposalPanelVM(
  row: Pick<MyProjectRow, 'allocationId' | 'proposalDueAt' | 'proposal'>,
  form?: { docUrl?: string; summary?: string },
): ProposalPanelVM {
  const pr = row.proposal?.id ? row.proposal : null;
  const base = {
    domId: `proposal-${row.allocationId}`,
    submitUrl: `/my-projects/${row.allocationId}/proposal`,
    form: { docUrl: form?.docUrl ?? pr?.docUrl ?? '', summary: form?.summary ?? pr?.summary ?? '' },
    submitted: pr ? { docUrl: pr.docUrl!, summary: pr.summary!, at: h.fmtDateTimeLong(pr.submittedAt) } : null,
    adminNote: pr?.adminNote,
    summaryMin: SUMMARY_MIN,
  };
  if (!pr) {
    const due = row.proposalDueAt
      ? { iso: row.proposalDueAt.toISOString(), text: h.fmtRelease(row.proposalDueAt), remaining: h.fmtCountdown(row.proposalDueAt) }
      : null;
    return {
      ...base,
      state: due ? 'pending' : 'open',
      title: 'Kirim proposal Anda',
      message: due
        ? 'Slot ditahan sampai batas waktu di bawah. Jika proposal belum dikirim, slot otomatis dilepas dan bisa diambil peserta lain.'
        : 'Kirim tautan dokumen proposal dan ringkasan rencana kerja Anda untuk direview admin.',
      due,
      formOpen: true,
    };
  }
  switch (pr.status) {
    case 'approved':
      return { ...base, state: 'approved', title: 'Proposal disetujui', message: `Disetujui ${h.fmtDateTimeLong(pr.reviewedAt)}. Kontak PIC UMKM sudah terbuka di bawah; mulai dengan perkenalan dan jadwalkan kickoff.`, formOpen: false };
    case 'revision_requested': {
      const due = row.proposalDueAt
        ? { iso: row.proposalDueAt.toISOString(), text: h.fmtRelease(row.proposalDueAt), remaining: h.fmtCountdown(row.proposalDueAt) }
        : null;
      return {
        ...base,
        state: 'revision',
        title: 'Proposal perlu revisi',
        message: 'Perbaiki proposal sesuai catatan admin, lalu kirim ulang sebelum batas waktu. Jika lewat, slot otomatis dilepas.',
        due,
        formOpen: true,
      };
    }
    default:
      return { ...base, state: 'submitted', title: 'Proposal terkirim', message: `Menunggu review admin, biasanya dalam ${reviewWindowText()}. Anda masih bisa memperbaruinya sebelum direview.`, formOpen: false };
  }
}

/** Teks bagian kontak yang masih terkunci, mengikuti tahap proposal. */
function contactLock(row: MyProjectRow): { title: string; message: string } {
  const status = row.proposal?.id ? row.proposal.status : null;
  if (status === 'submitted') {
    return {
      title: 'Terbuka setelah proposal disetujui',
      message: `Proposal Anda sedang direview, biasanya dalam ${reviewWindowText()}. Kami kirim email begitu disetujui, lalu kontak PIC dan grup koordinasi terbuka di sini.`,
    };
  }
  if (status === 'revision_requested') {
    return {
      title: 'Terbuka setelah proposal disetujui',
      message: 'Perbaiki proposal sesuai catatan admin dan kirim ulang. Kontak PIC dan grup koordinasi terbuka setelah proposal disetujui.',
    };
  }
  return {
    title: 'Terbuka setelah proposal disetujui',
    message: 'Kirim proposal dari brief yang ada. Kalau ada yang belum jelas, tanyakan ke admin program, bukan langsung ke UMKM. Kontak PIC dan grup koordinasi terbuka setelah proposal disetujui.',
  };
}

const reviewWindowText = () => {
  const hrs = proposalReviewHours();
  return hrs % 24 === 0 ? `${hrs / 24}×24 jam` : `${hrs} jam`;
};

function remainingDays(deadline?: string | null): string {
  if (!deadline) return '—';
  // Hitung dalam tanggal WIB agar "hari ini" konsisten dengan tampilan.
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const days = Math.round((Date.parse(deadline) - Date.parse(today)) / 86_400_000);
  if (days < 0) return `Lewat ${-days} hari`;
  return days === 0 ? 'Hari ini' : `${days} hari`;
}

// ── Admin ────────────────────────────────────────────────────────────────
export interface AdminRowSource {
  id: string;
  businessName: string;
  category: string | null;
  location: string | null;
  submissionId: string | null;
  status: Project['status'];
  maxSlots: number;
  takenSlots: number;
  releaseAt: Date | null;
  createdAt: Date;
  picName: string | null;
}

export function toRowVM(r: AdminRowSource): SubmissionRowVM {
  const statusNote =
    r.status === 'scheduled'
      ? r.releaseAt
        ? h.fmtReleaseShort(r.releaseAt)
        : 'Belum ada jadwal'
      : r.status === 'open' || r.status === 'full'
        ? `${r.takenSlots} dari ${r.maxSlots} slot terisi`
        : null;
  return {
    id: r.id,
    umkm: r.businessName,
    isNew: r.status === 'draft' && Date.now() - r.createdAt.getTime() < 24 * 3600_000,
    pic: r.picName ?? 'PIC belum diisi',
    kota: r.location ?? '—',
    tallyRef: r.submissionId ? `Tally ${r.submissionId}` : 'Input manual',
    kategori: r.category ?? '—',
    receivedDate: h.fmtShortDate(r.createdAt),
    receivedTime: `${h.fmtTime(r.createdAt)} WIB`,
    maxSlots: r.maxSlots,
    minSlots: Math.max(1, r.takenSlots),
    status: r.status as AdminStatus,
    statusNote,
    urls: {
      edit: `/admin/projects/${r.id}`,
      schedule: `/admin/projects/${r.id}#rilis`,
      publish: `/admin/projects/${r.id}/publish`,
      slots: `/admin/projects/${r.id}/slots`,
    },
  };
}

// ── Admin: review proposal ──────────────────────────────────────────────
const PROPOSAL_PILLS: Record<ProposalRowVM['state'], { tone: string; label: string }> = {
  waiting: { tone: 'soon', label: 'Belum dikirim' },
  review: { tone: 'progress', label: 'Menunggu review' },
  revision: { tone: 'closed', label: 'Perlu revisi' },
  approved: { tone: 'open', label: 'Disetujui' },
  expired: { tone: 'full', label: 'Hangus' },
  rejected: { tone: 'full', label: 'Ditolak' },
  inactive: { tone: 'draft', label: 'Alokasi batal' },
};

export function toProposalRowVM(r: ProposalAdminRow): ProposalRowVM {
  const active = r.allocationStatus === 'active';
  const state: ProposalRowVM['state'] =
    r.cancelReason === 'proposal_expired'
      ? 'expired'
      : r.cancelReason === 'proposal_rejected'
        ? 'rejected'
      : r.proposalStatus === 'approved'
        ? 'approved'
        : !active
          ? 'inactive'
          : r.proposalStatus === 'submitted'
            ? 'review'
            : r.proposalStatus === 'revision_requested'
              ? 'revision'
              : 'waiting';

  let timing: string;
  if (state === 'waiting') {
    timing = r.proposalDueAt
      ? `Tenggat ${h.fmtReleaseShort(r.proposalDueAt)}`
      : 'Tanpa tenggat (alokasi lama)';
  } else if (state === 'expired' || state === 'rejected') {
    timing = `Dilepas ${h.fmtShortDate(r.cancelledAt)}, ${h.fmtTime(r.cancelledAt)} WIB`;
  } else if (state === 'revision' && r.proposalDueAt) {
    timing = `Tenggat kirim ulang ${h.fmtReleaseShort(r.proposalDueAt)}`;
  } else if (r.submittedAt) {
    timing = `Dikirim ${h.fmtShortDate(r.submittedAt)}, ${h.fmtTime(r.submittedAt)} WIB`;
  } else {
    timing = `Diambil ${h.fmtShortDate(r.claimedAt)}, ${h.fmtTime(r.claimedAt)} WIB`;
  }

  const meta = [
    r.revisionCount ? `Kiriman ulang ke-${r.revisionCount}` : null,
    r.reviewedAt ? `Direview ${h.fmtShortDate(r.reviewedAt)}, ${h.fmtTime(r.reviewedAt)} WIB oleh ${r.reviewedBy ?? 'admin'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    domId: `prow-${r.allocationId}`,
    student: { name: r.studentName || r.studentEmail, email: r.studentEmail, cohort: r.cohort },
    project: { businessName: r.businessName, title: r.projectTitle, href: `/admin/projects/${r.projectId}` },
    state,
    pill: PROPOSAL_PILLS[state],
    timing,
    dueIso: (state === 'waiting' || state === 'revision') && r.proposalDueAt ? r.proposalDueAt.toISOString() : null,
    docUrl: r.docUrl,
    summary: r.summary,
    adminNote: r.adminNote,
    meta: meta || null,
    urls: {
      approve: `/admin/proposals/${r.allocationId}/approve`,
      revise: `/admin/proposals/${r.allocationId}/revise`,
      reject: `/admin/proposals/${r.allocationId}/reject`,
    },
    canApprove: active && (state === 'review' || state === 'revision'),
    canRevise: active && state === 'review',
    canReject: active && (state === 'review' || state === 'revision'),
  };
}
