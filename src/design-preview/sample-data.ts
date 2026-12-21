/**
 * Data contoh — disalin dari desain (index.html) agar pratinjau /design identik dengan mockup.
 */
import type {
  AdminNavbarVM,
  AdminStatus,
  CardStatus,
  ClaimCardVM,
  ClaimState,
  MyProjectVM,
  NavbarVM,
  ProjectCardVM,
  SubmissionRowVM,
} from '../views/view-models';

export const BASE = '/design';

export function navbar(active: NavbarVM['active'], used = 0): NavbarVM {
  return {
    active,
    user: { name: 'Rizky Aditya' },
    quota: { used, max: 1 },
    links: {
      home: `${BASE}/projects`,
      projects: `${BASE}/projects`,
      my: `${BASE}/my-projects`,
      logout: `${BASE}/login`,
    },
  };
}

export const adminNavbar: AdminNavbarVM = {
  user: { name: 'Admin kurasi' },
  links: [
    { label: 'Kurasi submission', href: `${BASE}/admin/projects`, current: true },
    { label: 'Proyek tayang', href: `${BASE}/projects` },
    { label: 'Peserta', href: '#peserta' },
  ],
  logoutUrl: `${BASE}/login`,
};

interface RawProject {
  id: string;
  kategori: string;
  st: CardStatus;
  slotText: string;
  umkm: string;
  kota: string;
  ringkasan: string;
  tags: string[];
}

export const RAW_PROJECTS: RawProject[] = [
  { id: 'kopi-lereng-merapi', kategori: 'Website/Company Profile', st: 'open', slotText: 'Tersisa 2 dari 3 slot', umkm: 'Kopi Lereng Merapi', kota: 'Sleman, DI Yogyakarta', ringkasan: 'Roastery rumahan yang 80% pesanannya masih lewat DM Instagram. Butuh website profil dengan katalog biji kopi dan tombol pesan via WhatsApp agar pembeli luar kota lebih percaya.', tags: ['Landing page', 'Katalog produk', 'SEO lokal'] },
  { id: 'warung-bu-sari', kategori: 'Kasir/POS', st: 'open', slotText: 'Tersisa 1 dari 2 slot', umkm: 'Warung Makan Bu Sari', kota: 'Semarang, Jawa Tengah', ringkasan: 'Penjualan harian masih dicatat di buku tulis dan rekap stok bahan sering selisih. Membutuhkan aplikasi kasir web sederhana yang nyaman dipakai di tablet.', tags: ['Web app kasir', 'Laporan harian', 'Mode tablet'] },
  { id: 'batik-lasem-rahayu', kategori: 'Otomasi & AI', st: 'soon', slotText: 'Segera rilis: Senin 10:00', umkm: 'Batik Tulis Lasem Rahayu', kota: 'Rembang, Jawa Tengah', ringkasan: 'Admin kewalahan menjawab pertanyaan ukuran, motif, dan ongkir yang berulang. Ingin chatbot WhatsApp yang menjawab FAQ lalu meneruskan pesanan ke admin.', tags: ['Chatbot', 'WhatsApp API', 'FAQ otomatis'] },
  { id: 'toko-tani-subur', kategori: 'Inventaris', st: 'open', slotText: 'Tersisa 3 dari 3 slot', umkm: 'Toko Tani Subur Makmur', kota: 'Malang, Jawa Timur', ringkasan: 'Toko pupuk dan bibit dengan lebih dari 400 SKU. Stok gudang dan toko sering tidak sinkron sehingga barang habis tanpa disadari.', tags: ['Manajemen stok', 'Stok minimum', 'Barcode'] },
  { id: 'laundry-kilat', kategori: 'Kasir/POS', st: 'full', slotText: 'Kuota penuh', umkm: 'Laundry Kilat Bersih', kota: 'Bandung, Jawa Barat', ringkasan: 'Butuh nota digital dan halaman status cucian yang bisa dicek pelanggan lewat tautan, supaya admin tidak perlu membalas chat satu per satu.', tags: ['Nota digital', 'Lacak status', 'Web app'] },
  { id: 'keripik-mbok-darmi', kategori: 'Otomasi & AI', st: 'open', slotText: 'Tersisa 1 dari 3 slot', umkm: 'Keripik Tempe Mbok Darmi', kota: 'Surakarta, Jawa Tengah', ringkasan: 'Ingin membuat deskripsi produk dan caption promosi marketplace secara otomatis dari foto produk, karena pemilik belum sempat menulis konten rutin.', tags: ['Generative AI', 'Marketplace', 'Konten promosi'] },
];

export const KATEGORI = ['Semua', 'Website/Company Profile', 'Kasir/POS', 'Otomasi & AI', 'Inventaris'];
export const STATUS_OPTIONS: { value: 'all' | CardStatus; label: string }[] = [
  { value: 'all', label: 'Semua' },
  { value: 'open', label: 'Tersedia' },
  { value: 'soon', label: 'Segera rilis' },
  { value: 'full', label: 'Penuh' },
];

export function toCard(p: RawProject, claimedByMe = false): ProjectCardVM {
  const claim: ProjectCardVM['claim'] = claimedByMe
    ? { label: 'Proyek Anda', disabled: false, href: `${BASE}/my-projects` }
    : p.st === 'soon'
      ? { label: 'Belum dibuka', disabled: true }
      : p.st === 'full'
        ? { label: 'Kuota penuh', disabled: true }
        : {
            label: 'Ambil proyek',
            disabled: false,
            url: `${BASE}/projects/${p.id}/claim`,
            confirm: `Ambil proyek ${p.umkm}? Kuota Anda akan terpakai (1/1) dan klaim bersifat final.`,
          };
  return {
    id: p.id,
    href: `${BASE}/projects/${p.id}`,
    kategori: p.kategori,
    status: p.st,
    slotText: p.slotText,
    stub:
      p.st === 'soon'
        ? { big: p.slotText.match(/\d{2}:\d{2}/)?.[0] ?? '—', small: p.slotText.match(/: (\S+)/)?.[1] ?? 'segera' }
        : p.st === 'full'
          ? { big: '0', small: 'slot tersisa' }
          : { big: p.slotText.match(/(\d+) dari/)![1]!, small: `dari ${p.slotText.match(/dari (\d+)/)![1]} slot` },
    umkm: p.umkm,
    kota: p.kota,
    ringkasan: p.ringkasan,
    tags: p.tags,
    claim,
  };
}

export function claimCard(state: ClaimState, error?: string | null): ClaimCardVM {
  const taken = state === 'done' ? 2 : 1;
  return {
    projectId: 'kopi-lereng-merapi',
    state,
    slots: { taken, max: 3 },
    facts: [
      { icon: 'calendar-days', label: 'Batas pengerjaan', value: '31 Januari 2027' },
      { icon: 'clock', label: 'Estimasi durasi', value: '6 minggu' },
      { icon: 'route', label: 'Format kerja', value: 'Tim, maks. 3 orang' },
    ],
    quota: { used: state === 'done' ? 1 : 0, max: 1 },
    urls: {
      confirm: `${BASE}/projects/kopi-lereng-merapi/claim-card?state=confirm`,
      cancel: `${BASE}/projects/kopi-lereng-merapi/claim-card?state=idle`,
      claim: `${BASE}/projects/kopi-lereng-merapi/claim`,
      myProjects: `${BASE}/my-projects`,
    },
    error,
  };
}

export const DETAIL = {
  backUrl: `${BASE}/projects`,
  id: 'kopi-lereng-merapi',
  kategori: 'Website/Company Profile',
  status: 'open' as CardStatus,
  title: 'Website profil & katalog untuk Kopi Lereng Merapi',
  umkm: 'Kopi Lereng Merapi',
  kota: 'Sleman, DI Yogyakarta',
  briefDate: '2 Desember 2026',
  curatedBy: 'Dikurasi tim FDE',
  facts: [
    { label: 'Jenis usaha', value: 'Roastery & kedai kopi' },
    { label: 'Berdiri sejak', value: '2019' },
    { label: 'Jumlah karyawan', value: '4 orang' },
    { label: 'Kanal penjualan', value: 'Instagram, WhatsApp' },
  ],
  profil:
    'Kopi Lereng Merapi adalah roastery rumahan di lereng selatan Merapi yang mengolah biji arabika dan robusta dari petani sekitar Turi dan Pakem. Selain menjual biji sangrai dalam kemasan 200 g dan 1 kg, mereka mengelola kedai kecil yang ramai dikunjungi pesepeda di akhir pekan.',
  masalah: {
    quote:
      '"Hampir semua pesanan masuk lewat DM Instagram, jadi sering ada yang terlewat kalau sedang ramai. Pembeli dari luar Jogja juga sering ragu karena kami tidak punya website, dan harga serta stok biji kopi harus kami jelaskan satu per satu."',
    source: 'Dari formulir pengajuan UMKM',
    note: 'Pemilik memperkirakan 15–20 pesanan per minggu tertunda karena pesan menumpuk. Daftar harga saat ini berupa foto di highlight Instagram yang jarang diperbarui.',
  },
  tujuan: [
    'Memberi pembeli luar kota rasa percaya lewat profil usaha, cerita asal biji, dan alamat yang jelas.',
    'Menampilkan katalog biji kopi dengan harga dan status stok yang bisa diperbarui sendiri oleh pemilik.',
    'Mengarahkan pesanan ke WhatsApp dengan pesan otomatis berisi produk yang dipilih, agar tidak ada lagi DM yang terlewat.',
  ],
  outputs: [
    { icon: 'code-2', title: 'Website responsif', desc: 'Beranda, tentang kami, katalog, kontak. Siap tayang di domain milik UMKM.' },
    { icon: 'book-open', title: 'Katalog yang bisa diedit', desc: 'Panel sederhana atau Google Sheets sebagai sumber data produk.' },
    { icon: 'upload-cloud', title: 'Serah terima & panduan', desc: 'Repositori, kredensial hosting, dan video panduan singkat untuk pemilik.' },
  ],
  contactTeaser: ['WhatsApp +62 8•• •••• ••••', 'PIC ••••• •••••'],
};

export const MY_PROJECT: MyProjectVM = {
  id: 'kopi-lereng-merapi',
  kategori: 'Website/Company Profile',
  statusLabel: 'Sedang dikerjakan',
  title: 'Website profil & katalog untuk Kopi Lereng Merapi',
  proposal: {
    domId: 'proposal-preview',
    state: 'pending',
    title: 'Kirim proposal Anda',
    message: 'Slot ditahan sampai batas waktu di bawah. Jika proposal belum dikirim, slot otomatis dilepas dan bisa diambil peserta lain.',
    due: { iso: new Date(Date.now() + 2 * 3600_000).toISOString(), text: 'Rabu, 16 Desember 2026 · 17:52 WIB', remaining: '2 jam' },
    submitUrl: '#',
    form: { docUrl: '', summary: '' },
    formOpen: true,
    summaryMin: 30,
  },
  kota: 'Sleman, DI Yogyakarta',
  claimedAt: '16 Desember 2026, 14:52 WIB',
  deadline: '31 Januari 2027',
  remaining: '46 hari',
  briefUrl: `${BASE}/projects/kopi-lereng-merapi`,
  contactLock: null,
  contact: {
    picName: 'Dimas Wicaksono',
    picRole: 'Pemilik · bersedia dihubungi 09:00–17:00 WIB',
    whatsappDisplay: '+62 812-2745-0918',
    whatsappRaw: '+6281227450918',
    whatsappUrl: 'https://wa.me/6281227450918',
    address: 'Jl. Kaliurang Km 17,5, Pakembinangun, Pakem, Sleman, DI Yogyakarta 55582',
    mapsUrl: 'https://maps.google.com/?q=Pakembinangun+Pakem+Sleman',
    group: {
      name: 'FDE · Kopi Lereng Merapi',
      desc: 'Berisi PIC UMKM, mentor FDE, dan anggota tim Anda.',
      url: 'https://chat.whatsapp.com/',
    },
  },
};

export const NEXT_STEPS = [
  { title: 'Kirim proposal', desc: 'Paling lambat 3 jam setelah klaim, atau slot dilepas otomatis. Susun dari brief; pertanyaan ke admin program.' },
  { title: 'Tunggu persetujuan', desc: 'Admin mereview proposal Anda. Jika diminta revisi, perbaiki lalu kirim ulang.' },
  { title: 'Perkenalan & kickoff', desc: 'Setelah disetujui, kontak PIC terbuka. Kirim salam dan jadwalkan kickoff dalam 2×24 jam.' },
];

/** Proyek saya sebelum proposal disetujui: kontak terkunci (default pratinjau). */
export const MY_PROJECT_LOCKED: MyProjectVM = {
  ...MY_PROJECT,
  contact: null,
  contactLock: {
    title: 'Terbuka setelah proposal disetujui',
    message: 'Kirim proposal dari brief yang ada. Kalau ada yang belum jelas, tanyakan ke admin program, bukan langsung ke UMKM. Kontak PIC dan grup koordinasi terbuka setelah proposal disetujui.',
  },
};

/** Proyek saya setelah proposal disetujui: kontak terbuka (?state=approved). */
export const MY_PROJECT_APPROVED: MyProjectVM = {
  ...MY_PROJECT,
  proposal: {
    ...MY_PROJECT.proposal,
    state: 'approved',
    title: 'Proposal disetujui',
    message: 'Disetujui 16 Desember 2026, 19:10 WIB. Kontak PIC UMKM sudah terbuka di bawah; mulai dengan perkenalan dan jadwalkan kickoff.',
    due: null,
    formOpen: false,
    submitted: { docUrl: 'https://docs.google.com/document/d/contoh', summary: 'Website profil dan katalog dengan tombol pesan WhatsApp; katalog dikelola lewat Google Sheets. Timeline 6 minggu.', at: '16 Desember 2026, 16:40 WIB' },
  },
};

type RawRow = Omit<SubmissionRowVM, 'urls'>;
export const RAW_ROWS: RawRow[] = [
  { id: 'tly-4821', umkm: 'Konveksi Seragam Amanah', isNew: true, pic: 'Arif Hidayat', kota: 'Depok', tallyRef: 'TLY-4821', kategori: 'Inventaris', receivedDate: '16 Des 2026', receivedTime: '08:02 WIB', maxSlots: 1, status: 'draft' },
  { id: 'tly-4817', umkm: 'Catering Dapur Ibu Nia', isNew: false, pic: 'Nia Kurniasih', kota: 'Bekasi', tallyRef: 'TLY-4817', kategori: 'Kasir/POS', receivedDate: '15 Des 2026', receivedTime: '19:40 WIB', maxSlots: 2, status: 'draft' },
  { id: 'tly-4809', umkm: 'Bengkel Las Jaya Abadi', isNew: false, pic: 'Slamet Riyadi', kota: 'Klaten', tallyRef: 'TLY-4809', kategori: 'Website/Company Profile', receivedDate: '14 Des 2026', receivedTime: '10:11 WIB', maxSlots: 1, status: 'draft' },
  { id: 'tly-4790', umkm: 'Madu Hutan Sumbawa', isNew: false, pic: 'Rahmawati', kota: 'Sumbawa Besar', tallyRef: 'TLY-4790', kategori: 'Otomasi & AI', receivedDate: '10 Des 2026', receivedTime: '16:25 WIB', maxSlots: 2, status: 'scheduled', statusNote: 'Rabu, 23 Des · 13:00 WIB' },
  { id: 'tly-4771', umkm: 'Batik Tulis Lasem Rahayu', isNew: false, pic: 'Siti Rahayu', kota: 'Rembang', tallyRef: 'TLY-4771', kategori: 'Otomasi & AI', receivedDate: '5 Des 2026', receivedTime: '09:03 WIB', maxSlots: 2, status: 'scheduled', statusNote: 'Senin, 21 Des · 10:00 WIB' },
  { id: 'tly-4752', umkm: 'Kopi Lereng Merapi', isNew: false, pic: 'Dimas Wicaksono', kota: 'Sleman', tallyRef: 'TLY-4752', kategori: 'Website/Company Profile', receivedDate: '2 Des 2026', receivedTime: '09:14 WIB', maxSlots: 3, status: 'open', statusNote: '1 dari 3 slot terisi' },
  { id: 'tly-4718', umkm: 'Toko Tani Subur Makmur', isNew: false, pic: 'Hendra Gunawan', kota: 'Malang', tallyRef: 'TLY-4718', kategori: 'Inventaris', receivedDate: '28 Nov 2026', receivedTime: '13:47 WIB', maxSlots: 3, status: 'open', statusNote: '0 dari 3 slot terisi' },
  { id: 'tly-4702', umkm: 'Laundry Kilat Bersih', isNew: false, pic: 'Yuni Astuti', kota: 'Bandung', tallyRef: 'TLY-4702', kategori: 'Kasir/POS', receivedDate: '25 Nov 2026', receivedTime: '11:30 WIB', maxSlots: 2, status: 'full', statusNote: '2 dari 2 slot terisi' },
];

export function toRow(r: RawRow): SubmissionRowVM {
  return {
    ...r,
    urls: {
      edit: `${BASE}/admin/projects#${r.id}`,
      schedule: `${BASE}/admin/projects#${r.id}-jadwal`,
      publish: `${BASE}/admin/projects/${r.id}/publish`,
      slots: `${BASE}/admin/projects/${r.id}/slots`,
    },
  };
}

export const ADMIN_STATUS_OPTIONS: { value: 'all' | AdminStatus; label: string }[] = [
  { value: 'all', label: 'Semua' },
  { value: 'draft', label: 'Draft' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'open', label: 'Open' },
  { value: 'full', label: 'Full' },
];

export const ADMIN_STATS = [
  { key: 'draft' as const, label: 'Draft', value: 3, note: '1 masuk hari ini', dot: '#a1a1aa' },
  { key: 'scheduled' as const, label: 'Scheduled', value: 2, note: 'Rilis terdekat Senin 10:00', dot: '#f59e0b' },
  { key: 'open' as const, label: 'Open', value: 2, note: '5 slot masih tersedia', dot: '#16a34a' },
  { key: 'full' as const, label: 'Full', value: 1, note: 'Semua slot sudah diklaim', dot: '#71717a' },
];
