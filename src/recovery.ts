export type DurableRecoveryEndpoint =
  | 'lookup/person-profile' | 'lookup/person-email' | 'lookup/person-email-status'
  | 'lookup/place-permits' | 'lookup/company-private-raises' | 'lookup/company-fund-holdings' | 'physical-mail/send' | 'solve' | 'predict'
  | 'web-read' | 'search' | 'lookup/person-posts' | 'lookup/company-profile' | 'find/person' | 'find/business';

/** Endpoint names accepted by GET /v1/submissions/recover. */
export type RecoveryEndpoint = DurableRecoveryEndpoint
  | 'sms' | 'sms/send' | 'voice' | 'voice/call' | 'email' | 'email/send'
  | 'linkedin' | 'linkedin/reply' | 'linkedin/message' | 'linkedin/profile-view'
  | 'linkedin/react' | 'linkedin/invite' | 'linkedin/invite/withdraw'
  | 'crm/notes' | 'crm/contacts/upsert' | 'crm/deals/update' | 'crm/tasks' | 'commerce/buy' | 'browser';

/** Generic tools retain their original envelope; inline tools need not have job handles. */
export interface RecoveryResponse {
  request_id?: string;
  receipt_id?: string;
  status?: string;
  settlement_status?: string;
  amount_usdc?: string;
  idempotency_key?: string;
  [key: string]: unknown;
}
