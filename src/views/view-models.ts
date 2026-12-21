/**
 * Kontrak data (view model) untuk template Eta di `views/`.
 *
 * Template hanya menerima bentuk data di bawah ini — tidak pernah baris DB mentah.
 * Pemetaan dari hasil query ada di `presenters.ts`; data contoh untuk pratinjau
 * /design ada di `src/design-preview/sample-data.ts`.
 */

export type Tone = 'open' | 'soon' | 'scheduled' | 'full' | 'full-admin' | 'progress' | 'draft' | 'closed';

export interface NavbarVM {
  active: 'projects' | 'my' | null;
  user: { name: string; email?: string; initials?: string };
  quota: { used: number; max: number };
  unread?: number; // notifikasi belum dibaca → lencana lonceng
  /** Tenggat proposal terdekat yang belum dikirim → chip "Kirim proposal: 1 jam 20 menit" di topbar. */
  proposalDue?: { iso: string; remaining: string; urgent: boolean } | null;
  links?: { projects: string; my: string; home: string; logout: string };
}

/** Satu baris di popover lonceng. */
export interface NotificationVM {
  kind: 'approved' | 'revision' | 'rejected' | 'expired' | 'reminder';
  title: string;
  body: string;
  href?: string | null;
  when: string; // "5 menit lalu" | "21 Des, 10:22"
  unread: boolean;
}

export interface AdminNavbarVM {
  user: { name: string };
  links: { label: string; href: string; current?: boolean }[];
  logoutUrl: string;
}

/** Status kartu di board: dibuka / segera rilis / penuh. */
export type CardStatus = 'open' | 'soon' | 'full';

export interface ProjectCardVM {
  id: string;
  href: string; // halaman detail
  kategori: string;
  status: CardStatus;
  slotText: string; // "Tersisa 2 dari 3 slot" | "Segera rilis: Senin 10:00" | "Kuota penuh"
  /** Isi stub tiket: angka besar + keterangan. open/full → "2" / "dari 3 slot"; soon → "10:00" / "Senin". */
  stub: { big: string; small: string };
  releaseIso?: string | null; // status soon → hitung mundur langsung di stub
  umkm: string;
  kota: string;
  ringkasan: string;
  tags: string[];
  claim: {
    label: string; // "Ambil proyek" | "Belum dibuka" | "Kuota penuh" | "Proyek Anda" | "Batas tercapai"
    disabled: boolean;
    url?: string; // POST klaim (hx-post) — hanya bila bisa diklaim
    href?: string; // tautan (mis. ke /my-projects bila sudah milik siswa)
    confirm?: string; // catatan singkat di konfirmasi dua langkah pada stub: "Kuota jadi 1/1. Klaim final."
  };
}

export interface BoardFilterVM {
  q: string;
  kategori: string; // 'Semua' | nama kategori
  status: 'all' | CardStatus;
  kategoriOptions: string[];
  statusOptions: { value: 'all' | CardStatus; label: string }[];
}

/** Halaman yang bisa dibuka siswa maupun admin memakai navbar sesuai peran. */
export type PageChrome =
  | { chrome: 'student'; navbar: NavbarVM }
  | { chrome: 'admin'; navbar: AdminNavbarVM };

export type BoardPageVM = PageChrome & {
  intro: string;
  nextRelease?: string | null; // "Senin, 21 Desember 2026 · 10:00 WIB"
  nextReleaseIso?: string | null; // hitung mundur langsung di header board
  filter: BoardFilterVM;
  actionUrl: string; // GET filter
  sseUrl?: string | null; // koneksi SSE (null di pratinjau)
  results: BoardResultsVM;
};

export interface BoardResultsVM {
  projects: ProjectCardVM[];
  total: number;
  resetUrl: string;
}

export type ClaimState = 'idle' | 'confirm' | 'done' | 'blocked';

export interface ClaimCardVM {
  projectId: string;
  state: ClaimState;
  doneTitle?: string; // judul kotak hijau saat state 'done' (default "Proyek berhasil diambil")
  slots: { taken: number; max: number };
  facts: { icon: string; label: string; value: string }[]; // batas pengerjaan, durasi, format kerja
  quota: { used: number; max: number };
  urls: { confirm: string; cancel: string; claim: string; myProjects: string };
  blockedLabel?: string; // label tombol saat state 'blocked' (mis. "Kuota penuh")
  note?: string; // catatan di bawah tombol
  proposalHours?: number; // jendela kirim proposal setelah klaim (jam)
  error?: string | null; // pesan gagal klaim (mis. kuota baru saja habis)
}

export type ProjectDetailVM = PageChrome & {
  backUrl: string;
  id: string;
  kategori: string;
  status: CardStatus;
  slotText: string;
  title: string;
  umkm: string;
  kota: string;
  briefDate: string; // "2 Desember 2026"
  curatedBy?: string | null; // "Dikurasi tim FDE"
  facts: { label: string; value: string }[]; // jenis usaha, berdiri sejak, ...
  profil: string;
  masalah: { quote?: string | null; source?: string | null; note?: string | null };
  tujuan: string[];
  outputs: { icon: string; title: string; desc: string }[];
  /** Kontak hanya ditampilkan sebagai placeholder tersamar di halaman detail. */
  contactTeaser: string[]; // ["WhatsApp +62 8•• •••• ••••", "PIC ••••• •••••"]
  /** Foto usaha di atas brief; tanpa foto → motif batik bawaan (isDefault, alt kosong karena hiasan). */
  banner: { url: string; alt: string; fallback: string; isDefault: boolean };
  claim: ClaimCardVM;
};

export interface MyProjectVM {
  id: string;
  kategori: string;
  statusLabel: string; // "Sedang dikerjakan"
  title: string;
  kota: string;
  claimedAt: string; // "16 Desember 2026, 14:52 WIB"
  deadline: string;
  remaining: string; // "46 hari"
  briefUrl: string;
  proposal: ProposalPanelVM;
  /** Kontak terbuka hanya setelah proposal disetujui; sebelum itu null dan `contactLock` menjelaskan alasannya. */
  contactLock: { title: string; message: string } | null;
  contact: {
    picName: string;
    picRole?: string | null; // "Pemilik · bersedia dihubungi 09:00–17:00 WIB"
    email?: string | null;
    whatsappDisplay?: string | null; // "+62 812-2745-0918"
    whatsappRaw?: string | null; // "+6281227450918" (untuk tombol salin)
    whatsappUrl?: string | null;
    notes?: string | null; // catatan admin untuk siswa
    address?: string | null;
    mapsUrl?: string | null;
    group?: { name: string; desc: string; url: string } | null;
  } | null;
}

/**
 * Panel proposal di kartu Proyek saya.
 *  pending   → belum dikirim, ada tenggat (hitung mundur)
 *  open      → belum dikirim, alokasi lama tanpa tenggat
 *  submitted → menunggu review admin (masih bisa diperbarui)
 *  revision  → admin minta revisi (catatan ditampilkan, form terbuka)
 *  approved  → disetujui, terkunci
 */
export type ProposalState = 'pending' | 'open' | 'submitted' | 'revision' | 'approved';

export interface ProposalPanelVM {
  domId: string; // "proposal-<allocationId>" — target swap HTMX
  state: ProposalState;
  title: string;
  message: string;
  due?: { iso: string; text: string; remaining: string } | null;
  submitUrl: string;
  form: { docUrl: string; summary: string };
  formOpen: boolean; // false → form tersembunyi di <details> "Perbarui proposal"
  submitted?: { docUrl: string; summary: string; at: string } | null;
  adminNote?: string | null;
  summaryMin: number;
}

export interface MyProjectsPageVM {
  navbar: NavbarVM;
  intro: string;
  /** Slot yang dilepas 7 hari terakhir: hangus (tenggat lewat) atau proposal ditolak (dengan alasan admin). */
  expired: { businessName: string; at: string; kind: 'expired' | 'revision_expired' | 'rejected'; note?: string | null }[];
  projects: MyProjectVM[];
  steps: { title: string; desc: string }[];
  stepCurrent?: number; // indeks langkah yang sedang berjalan (0 kirim, 1 tunggu, 2 kickoff)
  boardUrl: string;
}

export interface LoginPageVM {
  googleUrl?: string | null;
  otpRequestUrl: string;
  next?: string;
  email?: string;
  error?: string | null;
  adminContactUrl: string;
}

export interface OtpVerifyPageVM {
  email: string;
  next: string;
  verifyUrl: string;
  restartUrl: string;
  ttlMinutes: number;
  error?: string | null;
}

export type AdminStatus = 'draft' | 'scheduled' | 'open' | 'full' | 'closed';

export interface SubmissionRowVM {
  id: string;
  umkm: string;
  isNew: boolean;
  pic: string;
  kota: string;
  tallyRef: string; // "TLY-4821"
  kategori: string;
  receivedDate: string; // "16 Des 2026"
  receivedTime: string; // "08:02 WIB"
  maxSlots: number;
  minSlots?: number; // = slot terisi (kuota tidak boleh di bawahnya)
  status: AdminStatus;
  statusNote?: string | null; // "Rabu, 23 Des · 13:00 WIB" | "1 dari 3 slot terisi"
  urls: { edit: string; schedule: string; publish: string; slots: string };
}

export interface AdminProjectsPageVM {
  navbar: AdminNavbarVM;
  webhook: { active: boolean; lastSync: string };
  syncUrl?: string | null; // tombol "Sinkronkan Tally" (disembunyikan bila null)
  stats: { key: AdminStatus; label: string; value: number; note: string; dot: string }[];
  filter: { q: string; status: 'all' | AdminStatus; options: { value: 'all' | AdminStatus; label: string }[] };
  actionUrl: string;
  total: number;
  rows: SubmissionRowVM[];
}

// ── Admin: review proposal ──────────────────────────────────────────────
export type ProposalRowState = 'waiting' | 'review' | 'revision' | 'approved' | 'expired' | 'rejected' | 'inactive';

export interface ProposalRowVM {
  domId: string; // "prow-<allocationId>"
  student: { name: string; email: string; cohort?: string | null };
  project: { businessName: string; title: string; href: string };
  state: ProposalRowState;
  pill: { tone: string; label: string };
  timing: string; // "Tenggat 17:52 WIB · 2 jam 10 menit lagi" | "Dikirim 16 Des, 14:52 WIB"
  dueIso?: string | null; // countdown klien untuk status waiting
  docUrl?: string | null;
  summary?: string | null;
  adminNote?: string | null;
  meta?: string | null; // "Revisi ke-2 · direview admin@… 16 Des 15:00 WIB"
  urls: { approve: string; revise: string; reject: string };
  canApprove: boolean;
  canRevise: boolean;
  canReject: boolean;
}

export interface AdminProposalsPageVM {
  navbar: AdminNavbarVM;
  windowHours: number;
  filter: { current: string; options: { value: string; label: string; count: number }[] };
  rows: ProposalRowVM[];
}
