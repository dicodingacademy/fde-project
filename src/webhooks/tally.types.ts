/** Bentuk payload webhook Tally (event FORM_RESPONSE). */
export interface TallyWebhookPayload {
  eventId: string;
  eventType: 'FORM_RESPONSE' | string;
  createdAt: string;
  data: {
    responseId: string;
    submissionId: string;
    respondentId?: string;
    formId: string;
    formName?: string;
    createdAt?: string;
    fields: TallyField[];
  };
}

export interface TallyField {
  key: string;
  label: string | null;
  type: string; // INPUT_TEXT, TEXTAREA, INPUT_EMAIL, INPUT_PHONE_NUMBER, MULTIPLE_CHOICE, DROPDOWN, CHECKBOXES, ...
  value: unknown;
  options?: { id: string; text: string }[];
}

/** Hasil pemetaan submission → kolom proyek & kontak (lihat tally.mapper.ts). */
export interface MappedSubmission {
  title: string | null;
  businessName: string | null;
  category: string | null;
  location: string | null;
  summary: string | null; // ringkasan kartu board (dipotong dari masalah utama)
  profile: string | null;
  problem: string | null;
  problemNote: string | null;
  needs: string | null;
  tags: string[];
  businessFacts: string | null;
  picName: string | null;
  picRole: string | null;
  whatsapp: string | null;
  email: string | null;
  address: string | null;
  notes: string | null; // catatan kontak (terlihat peserta setelah proposal disetujui)
  bannerUrl: string | null; // URL file pertama dari pertanyaan unggah foto (https saja, dicek saat insert)
}
