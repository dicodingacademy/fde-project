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
