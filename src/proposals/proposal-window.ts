/** Lama waktu kirim proposal setelah klaim (jam). Default 3, bisa diubah lewat PROPOSAL_WINDOW_HOURS. */
export function proposalWindowHours(): number {
  const n = Number(process.env.PROPOSAL_WINDOW_HOURS);
  return Number.isFinite(n) && n > 0 ? n : 3;
}

export const proposalWindowMs = () => proposalWindowHours() * 3_600_000;

/** Tenggat kirim ulang setelah admin minta revisi (jam). Default 24 (REVISION_WINDOW_HOURS). */
export function revisionWindowHours(): number {
  const n = Number(process.env.REVISION_WINDOW_HOURS);
  return Number.isFinite(n) && n > 0 ? n : 24;
}

/** Pengingat dikirim sekian menit sebelum tenggat kirim/revisi. Default 60 (PROPOSAL_REMINDER_MINUTES). */
export function reminderLeadMinutes(): number {
  const n = Number(process.env.PROPOSAL_REMINDER_MINUTES);
  return Number.isFinite(n) && n > 0 ? n : 60;
}

/** Target waktu review admin (jam), hanya untuk teks ke siswa. Default 24 (PROPOSAL_REVIEW_HOURS). */
export function proposalReviewHours(): number {
  const n = Number(process.env.PROPOSAL_REVIEW_HOURS);
  return Number.isFinite(n) && n > 0 ? n : 24;
}

/** Panjang minimal ringkasan proposal (karakter). */
export const SUMMARY_MIN = 30;
