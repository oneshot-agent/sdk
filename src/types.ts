import type { UntrustedContent } from './untrusted-content';
// Public types are re-exported from @oneshot-agent/sdk.

import type { WalletProvider } from './wallet-provider';


export interface TokenInfo {
  address: string;
  symbol: string;
  decimals: number;
}

export interface PaymentInfo {
  protocol: 'x402';
  network: string;
  payTo: string;
  amount: string;
  currency: string;
  facilitator_url: string;
  token: TokenInfo;
  context?: Record<string, unknown>;
}

export interface PaymentRequirements {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra?: Record<string, unknown>;
}

export interface PaymentAuthorization {
  x402Version: 2;
  resource?: { url: string; description?: string; mimeType?: string };
  extensions?: Record<string, unknown>;
  accepted: PaymentRequirements;
  payload: {
    signature: string;
    authorization: {
      from: string;
      to: string;
      value: string;
      validAfter: string;
      validBefore: string;
      nonce: string;
    };
  };
}

export type LoggerFn = (message: string) => void;
/**
 * Observes the first status and subsequent changes, including completed/failed
 * before the job wait settles. Status strings are passed through from the API.
 * With waitForPhones, completed is deferred until the optional phone wait returns.
 * Throws and rejected promises are ignored. Async callbacks are not awaited.
 */
export type StatusUpdateFn = (status: string, requestId: string) => void;

export interface OneShotConfig {
  /** Raw private key for wallet authentication. */
  privateKey?: string;
  /** Use Coinbase CDP Server Wallet (reads CDP_* env vars). Pass true or { address } to reuse existing. */
  cdp?: boolean | { address?: string };
  /** Bring your own WalletProvider implementation */
  walletProvider?: WalletProvider;
  /**
   * An agent access token (`oneshot_<64 hex>`), for code that runs
   * where the wallet key cannot be - hosted MCP clients, cloud runners. The
   * session identifies the agent with the token, pays every call from the
   * agent's prepaid credit balance, and never signs x402: a shortfall throws
   * `InsufficientCreditsError`. Budgets are read-only in this mode (set them
   * from a wallet session). Mint one with `agent.createAccessToken()`.
   */
  accessToken?: string;
  /**
   * The token's agent wallet address. Required with `accessToken` in the
   * sync constructor; `OneShot.create()` resolves it from the API when omitted.
   */
  address?: string;
  /** Extra headers sent on every request (e.g. forwarded client IP by a hosted server). */
  defaultHeaders?: Record<string, string>;
  /** Approved staging credential; independent of Sepolia payment or access-token auth. */
  stagingKey?: string;
  /** Override API URL */
  baseUrl?: string;
  /** Override Hunt API URL (default: https://api.soulhunt.ai) */
  huntUrl?: string;
  /** Override RPC URL */
  rpcUrl?: string;
  /** Enable debug logging */
  debug?: boolean;
  /** Custom logger function */
  logger?: LoggerFn;
  /**
   * Payment currency: "USDC" (default, no swap) or "ETH". In ETH mode the SDK
   * checks the wallet's USDC before each payment and only swaps ETH→USDC (Uniswap
   * V3, Base mainnet) when it does not cover the charge - buying a buffer so one
   * swap covers many calls. See `swapBufferMultiplier`.
   */
  currency?: 'USDC' | 'ETH';
  /** Slippage tolerance for ETH→USDC swaps (default: 0.01 = 1%). Only used when currency is "ETH". */
  slippage?: number;
  /**
   * ETH mode only. When a swap is needed, top the wallet up to this many
   * payments' worth of USDC (default 10, range 1–1000) so one swap covers many
   * calls. Payments signed but not yet settled on-chain are counted against the
   * balance for ~90s, so a burst of calls never double-spends the same USDC.
   * If the provider exposes `getBalance` and its ETH cannot cover the buffer,
   * only the shortfall is swapped. Set to 1 to swap only the exact shortfall.
   * Up to 6 decimal places are honoured.
   */
  swapBufferMultiplier?: number;
  /**
   * Spend budget for this agent. Synced to the server once, before the first
   * paid call, and enforced there against the receipts ledger - so the daily
   * figure is a real per-agent total, shared across every process and restart
   * running this wallet, not a per-instance counter.
   *
   * Omitted fields keep their stored values. Null clears a cap or resets a threshold to its default.
   */
  budgets?: AgentBudgetConfig;
  /** Where budget alerts are delivered, in addition to in-app notifications. */
  alerts?: { email?: string };
}

export interface AgentBudgetConfig {
  /** Max USDC the agent may spend per UTC day. */
  daily?: number | null;
  /** Max USDC for any single call. */
  perTransaction?: number | null;
  /** Fraction of `daily` that triggers a warning notification (default 0.8). */
  alertAt?: number | null;
  /** Fraction of `daily` at which paid calls stop (default 1.0). */
  pauseAt?: number | null;
}

/** A freshly minted access token. `token` is shown once and never stored server-side. */
export interface AccessTokenCreated {
  expires_at: string | null;
  created_by: string | null;
  id: string;
  token: string;
  token_prefix: string;
  name: string | null;
  created_at: string;
}

/** One row of GET /v1/agents/me/access-tokens. Never carries the token itself. */
export interface AccessTokenInfo {
  expires_at: string | null;
  created_by: string | null;
  id: string;
  token_prefix: string;
  name: string | null;
  source: 'wallet' | 'internal';
  last_used_at: string | null;
  created_at: string;
  revoked_at: string | null;
  /** Credit-funded spend attributed to this token in the current UTC day. */
  spent_today_usdc: string;
}

/** Live budget utilization, from GET /v1/agents/me/budgets. */
export interface AgentBudgetStatus {
  daily_usdc: number | null;
  per_transaction_usdc: number | null;
  alert_at: number | null;
  pause_at: number | null;
  spent_today_usdc: string;
  remaining_usdc: string | null;
  pct_used: number | null;
  resets_at: string;
}

/**
 * Structured decision context for a tool call. Machine-readable metadata
 * that explains WHY this tool was called - consumed by auditor agents
 * and programmatic oversight. Open schema: known fields are typed,
 * extra keys are allowed.
 */
export interface DecisionContext {
  /** Goal or objective this tool call serves */
  goal?: string;
  /** Compute goal ID if linked to an orchestrated goal */
  goalId?: string;
  /** Alternative tools/approaches that were considered */
  alternatives?: string[];
  /** Confidence in this being the right tool choice (0-1) */
  confidence?: number;
  /** Any additional context */
  [key: string]: unknown;
}

/** The HTTP methods a declared route of the API uses. */
export type RouteMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** What {@link OneShot.route} sends to a declared route, besides the {@link ToolOptions} of a paid one. */
export interface RouteOptions extends ToolOptions {
  /** Values for the `{name}` (or `:name`) parameters of the path; each is URL-encoded. */
  params?: Record<string, string | number>;
  /** The query string. null/undefined are left out; booleans are `true`/`false`; objects and arrays are JSON. */
  query?: Record<string, unknown>;
  /** The JSON body of a POST, PUT or PATCH. An object field is sent as it is. */
  body?: Record<string, unknown>;
  /** The route is paid for (fixed or quoted): go through the quote-to-pay flow. POST only. */
  paid?: boolean;
}

export interface ToolOptions {
  /** End-to-end deadline in milliseconds. Existing timeout remains the polling limit in seconds. */
  totalTimeoutMs?: number;
  /**
   * Release a call the agent's action policy held for approval. Pass the
   * `approvalId` from the ApprovalRequiredError once a human approved it; the
   * server runs the call once if it is the same action that was approved.
   */
  approvalId?: string;
  /** Called before submission, so the recovery key can be persisted immediately. */
  onRequestCreated?: (event: { idempotencyKey: string }) => void;
  /** Called when the server returns durable job and receipt handles. */
  onAccepted?: (event: { request_id: string; receipt_id?: string; idempotencyKey?: string }) => void;
  maxCost?: number;
  /** Polling limit in seconds. Overrides a tool's manifest timeout or its existing default. */
  timeout?: number;
  signal?: AbortSignal;
  onStatusUpdate?: StatusUpdateFn;
  wait?: boolean;
  /** Optional value tag for RoCS tracking - stored in the receipt at creation time */
  valueTag?: { type: string; amount?: number; label?: string };
  /**
   * Short human-readable reason for this tool call. Stored on the receipt
   * for debugging and audit. Max 1000 chars. The SDK warns (does not error)
   * if a paid tool is called without a memo.
   */
  memo?: string;
  /**
   * Structured decision context - goal linkage, alternatives considered,
   * confidence score. Machine-readable counterpart to memo. Stored alongside
   * the receipt for programmatic auditing by supervisor agents.
   */
  decisionContext?: DecisionContext;
  /**
   * Async phone-reveal opt-in. For person-intelligence tools, phone numbers
   * sometimes arrive via an asynchronous webhook minutes AFTER the initial
   * enrichment completes. By default the SDK returns as soon as the worker
   * writes status=completed (phones=null, phones_pending=true). Set
   * `waitForPhones: true` to keep polling at a slower cadence (every 5s)
   * until phones land or `phoneTimeoutSec` expires (default 360s = 6 min).
   * Only meaningful for tools whose upstream enrichment supports async
   * phone reveals (person-dossier, person-profile, …). For other tools
   * the flag is a no-op.
   */
  waitForPhones?: boolean;
  phoneTimeoutSec?: number;
  /**
   * Client-supplied idempotency key sent as the `Idempotency-Key` header.
   * If a call times out client-side, retrying with the same key (and the
   * same request intent) returns the original job where the endpoint applies
   * idempotency. Those endpoints reject a conflicting body with 422.
   * Access-token enrichment requests do not receive replay or conflict
   * checks. Replay window and requirement differ by endpoint: email.send
   * is optional with a 24h cached-response replay window; personProfile /
   * personEmail / personEmailStatus are honored when durable enrichment is enabled
   * on the server AND the session authenticates with a wallet, not an
   * `accessToken` - an access-token session skips the durable-replay check
   * on these three routes entirely and always dispatches a fresh job, even
   * with durable enrichment on (no expiry otherwise - backed by a durable
   * row, not a cache); physical-mail/send is mandatory and likewise never
   * expires. Save the key before submission.
   */
  idempotencyKey?: string;
}

export interface EmailToolOptions extends ToolOptions {
  /** Required unless reply_to_email_id is set (defaults to the other party). */
  to?: string | string[];
  /** Required unless reply_to_email_id is set (defaults to "Re: <original subject>"). */
  subject?: string;
  body: string;
  /**
   * Reply within a thread: id of an inbound email (from inbox()/inboxGet()),
   * or one this agent sent.
   * The server resolves In-Reply-To/References headers and thread_id, and
   * derives to/subject when omitted.
   */
  reply_to_email_id?: string;
  from_domain?: string;
  /**
   * Sender address / local-part on `from_domain`. Defaults to the domain's main
   * address (its `default_from` in `listDomains()`). Requires `from_domain` -
   * pinning `from_mailbox` alone throws a `ValidationError`. The address must be
   * one the domain has: an address it does not have answers
   * `status: 'confirmation_required'` with the quote that adds it (see
   * `quoteDomain`), and nothing is sent.
   */
  from_mailbox?: string;
  /**
   * Accept the exact setup quote (a new domain, or an address added to one).
   * Buys setup only; no email is sent. Wait for setup to finish, then call
   * email again without this option. A bare true is not confirmation; expired
   * or used quotes are refused.
   */
  confirmNewDomain?: string;
  /** Display name shown to the recipient, e.g. "Jane Doe" → "Jane Doe <jane@domain>". */
  from_name?: string;
  attachments?: Array<{
    filename?: string;
    content?: string;
    url?: string;
    content_type?: string;
  }>;
}

/**
 * The shared lookup cache's bypass. Every person, company and business lookup is served from
 * OneShot's store when the same subject (or the same search) was looked up within its freshness window
 * (profiles, dossiers, social accounts, email finds, company profiles and resolves 30 days; email status
 * and searches 7 days; posts, articles, followers and interests 3 days); a stored record costs the same.
 */
export interface FreshLookupOption {
  /** Look the record up again instead of using OneShot's stored copy, and refresh that copy. Off by default. */
  fresh?: boolean;
}

/** What a person, company or business result says about where it came from. */
export interface CachedRecordFields {
  /** True when the record came from OneShot's store of earlier lookups. */
  cached?: boolean;
  /** When the record was obtained from its source, ISO 8601 UTC. */
  fetched_at?: string;
}

export interface ResearchToolOptions extends ToolOptions {
  topic: string;
  depth?: 'deep' | 'quick';
}

export interface PersonFindOptions extends ToolOptions, FreshLookupOption {
  /** Off by default. Adds the per-person add-on on the pricing page × requested limit (default 25) for up to that many people; no phone hit guaranteed. */
  includePhone?: boolean;
  job_titles?: string[];
  keywords?: string[];
  companies?: string[];
  company_domains?: string[];
  location?: string[];
  skills?: string[];
  /** Seniority levels: owner, founder, c_suite, partner, vp, head, director, manager, senior, entry, intern. Common variants ("Vice President",
   * "C-Level", "executive") are accepted. A value that matches no level fails
   * the search with `invalid_input`. */
  seniority?: string[];
  /** Industries as free text, e.g. `['fintech', 'software']`. */
  industry?: string[];
  company_size?: string;
  /** People to ask for and pay for, found or not, 1-500 (default 25). Large
   * requests are paginated server-side, so one response can hold up to `limit` rows.
   * The search runs under a time limit: if it is reached, the response holds
   * the rows found so far (possibly fewer than `limit`) - continue with
   * `offset`. With `include_phone`, every row reports its `phone_lookup`
   * outcome (see `PersonResult.phone_lookup`); a row whose lookup did not
   * finish in time is `not_attempted` or `unavailable`, never silently empty. */
  limit?: number;
  /** Row offset into the result set, 0-indexed (server default 0). Combine
   * with `limit` to page through results, e.g. `{ limit: 100, offset: 100 }`
   * for the second page of 100. The offset addresses the same row boundary
   * regardless of which provider answers the search. */
  offset?: number;
}

/**
 * What a caller knows about one person. Every single-person tool takes
 * these same optional fields; at least one of `name`, `email`, `phone` or
 * `profile_url` is required. The API resolves the rest (a LinkedIn URL from a
 * name and company or an email, the other handles, the employer).
 */
export interface PersonIdentity {
  /** Full name. Works best with `company`. */
  name?: string;
  /** Employer name or domain, e.g. `'Coinbase'` or `'coinbase.com'`. */
  company?: string;
  email?: string;
  phone?: string;
  /** Profile URL on LinkedIn, X or GitHub. */
  profile_url?: string;
  /** Same as `profile_url` (older name). */
  linkedin_url?: string;
  /** Same as `profile_url` (older name). */
  social_media_url?: string;
}

export interface PersonProfileOptions extends ToolOptions, PersonIdentity, FreshLookupOption {
  /** Off by default. Adds the per-person add-on on the pricing page for up to one person; no phone hit guaranteed. */
  includePhone?: boolean;
  /** Employer domain (older name; `company` takes a name or a domain). */
  company_domain?: string;
  /** Employer name (older name; `company` takes a name or a domain). */
  company_name?: string;
}

export interface CompanyFindOptions extends ToolOptions, FreshLookupOption {
  name?: string;
  domain?: string;
  industry?: string[];
  location?: string[];
  size?: string;
  min_employee_count?: number;
  max_employee_count?: number;
  funding_stage?: string;
  tags?: string[];
  limit?: number;
}

export interface CompanyProfileOptions extends ToolOptions, FreshLookupOption {
  domain?: string;
  name?: string;
  linkedin_url?: string;
  ticker?: string;
}

export interface PersonEmailOptions extends ToolOptions, PersonIdentity, FreshLookupOption {
  /** Same as `name` (older name). */
  full_name?: string;
  first_name?: string;
  last_name?: string;
  /** Employer domain (older name; `company` takes a name or a domain). */
  company_domain?: string;
  /** Employer name (older name; `company` takes a name or a domain). */
  company_name?: string;
}

export interface PersonEmailStatusOptions extends ToolOptions, FreshLookupOption {
  email: string;
}

export interface PersonDossierOptions extends ToolOptions, PersonIdentity, FreshLookupOption {
  /** Off by default. Adds the per-person add-on on the pricing page for up to one person; no phone hit guaranteed. */
  includePhone?: boolean;
}

export interface PersonSocialAccountsOptions extends ToolOptions, PersonIdentity, FreshLookupOption {}

export interface PersonArticlesOptions extends ToolOptions, FreshLookupOption {
  name: string;
  company: string;
  sort?: 'recent' | 'popular';
  limit?: number;
}

export interface PersonPostsOptions extends ToolOptions, PersonIdentity, FreshLookupOption {}

export interface PersonInterestsOptions extends ToolOptions, PersonIdentity, FreshLookupOption {}

export interface PersonFollowersOptions extends ToolOptions, PersonIdentity, FreshLookupOption {
  type?: 'replies' | 'followers' | 'following' | 'followers,following';
  max_results?: number;
}

export interface InboxListOptions {
  since?: string;
  limit?: number;
  include_body?: boolean;
  /** `next_cursor` from the previous page. Keep the other options unchanged between pages. */
  cursor?: string;
}

export interface ShippingAddress {
  first_name: string;
  last_name: string;
  street: string;
  street2?: string;
  city: string;
  state: string;
  zip_code: string;
  country?: string;
  email?: string;
  phone: string;
}

export interface CommerceBuyOptions extends ToolOptions {
  product_url: string;
  shipping_address: ShippingAddress;
  quantity?: number;
  variant_id?: string;
}

export interface ProductFindOptions extends ToolOptions {
  query: string;
  limit?: number;
}

export interface WebSearchOptions extends ToolOptions {
  query: string;
  max_results?: number;
  /** Only results published within the last day, week, month or year. */
  published_within?: 'day' | 'week' | 'month' | 'year';
}

export interface WebSearchResult {
  query: string;
  /** `published_at` is the publication date (YYYY-MM-DD) when the provider gives one, otherwise null. */
  results: Array<{ url: string; title: string; description: string; published_at: string | null }>;
  result_count: number;
  memo?: string;
  cost?: number;
}

export interface WebReadOptions extends ToolOptions {
  /** URL of the web page to read */
  url: string;
}

export interface WebReadResult extends UntrustedContent {
  hidden_removed: number;
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  url: string;
  markdown: string;
  /** Private org artifacts: authenticated GET returns download_url/expires_at; GET that URL with the same org session within five minutes. */
  screenshot_url?: string;
  metadata?: { title: string; description: string; statusCode?: number; published_at?: string };
  truncated?: boolean;
  /** Present when the page could not be filtered safely: `markdown` is empty. */
  content_withheld?: true;
  memo?: string;
  cost?: number;
}

/** The caller's attestation that the called party agreed to calls with an artificial or prerecorded voice. */
export interface VoiceConsent {
  /** `prior_express_written` is needed for telemarketing. */
  type: 'prior_express' | 'prior_express_written';
  /** When consent was given: an ISO 8601 date or date-time, not in the future. */
  obtained_at: string;
  /** Where the consent is on record, e.g. a signed form URL or a CRM record id (max 500 characters). */
  source: string;
}

export interface VoiceCallOptions extends ToolOptions {
  voiceProfile?: string;
  voice_profile?: string;
  /** A named voice, female, male or auto. Omit to follow the saved agent preference. */
  voice?: string;
  /** The objective of the call - what should the OneShot Agent accomplish */
  objective: string;
  /** Target phone number(s) in E.164 format. Array triggers conference mode analysis. */
  target_number: string | string[];
  /** IANA time zone for quiet hours when the number may not reflect the recipient's location. */
  recipient_timezone?: string;
  /** Optional persona for the OneShot Agent caller */
  caller_persona?: string;
  /** Name the call speaks as: the person or agent it is made for (max 100 characters) */
  caller_name?: string;
  /** Additional context about the call */
  context?: string;
  /** Maximum call duration in minutes (1-30). Without `timeout`, the SDK waits this long (default 10) plus 2 minutes. */
  max_duration_minutes?: number;
  /** Longest the call may wait on hold for a person, in minutes (0-60, default 0), on top of `max_duration_minutes`. Unused hold minutes are credited back. Without `timeout`, the SDK waits this much longer. */
  max_hold_minutes?: number;
  /**
   * Consent attestation, required for a US number: one for every number in `target_number`, or an array with one
   * entry (or null) per number in the same order. Without it the call is refused with `consent_required` before payment.
   */
  consent?: VoiceConsent | Array<VoiceConsent | null>;
}

export interface SmsOptions extends ToolOptions {
  /** The SMS message body (max 1600 characters) */
  message: string;
  /** Target phone number(s) in E.164 format (max 10 recipients) */
  to_number: string | string[];
  /** IANA time zone for quiet hours when the number may not reflect the recipient's location. */
  recipient_timezone?: string;
}

export interface SmsInboxOptions {
  /** Filter messages received after this ISO timestamp */
  since?: string;
  /** Maximum number of messages to return (default: 50, max: 100) */
  limit?: number;
  /** Filter by sender phone number */
  from?: string;
  /** Opaque next_cursor from the previous page; repeat the same filters. */
  cursor?: string;
}


export interface Experience {
  company?: { name?: string; website?: string };
  title?: { name?: string };
  start_date?: string;
  end_date?: string;
  is_primary?: boolean;
}

export interface Education {
  school?: { name?: string };
  degrees?: string[];
  majors?: string[];
  start_date?: string;
  end_date?: string;
}

/**
 * A normalized person record. The worker returns every scalar field below and
 * uses `null`, not a missing key, for a value the provider did not have; the
 * declared person_dossier schema requires exactly that shape.
 */
export interface PersonResult {
  company_address?: BusinessAddress | null;
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  title?: string | null;
  company?: string | null;
  company_domain?: string | null;
  linkedin_url?: string | null;
  location?: string | null;
  email?: string | null;
  phone?: string | null;
  summary?: string | null;
  skills?: string[];
  experience?: Experience[];
  education?: Education[];
  // Normalized fields (present regardless of which provider answered)
  fullphone?: Array<{ fullphone: string }>;
  altemails?: string[];
  best_work_email?: string | null;
  best_personal_email?: string | null;
  /** Outcome of the optional phone lookup for this person (present when the
   * call asked for phones). `found`: a number is on the row. `none`: every
   * provider asked answered no match. `not_attempted`: no lookup ran (the
   * prepaid quantity was reached, or time ran out first). `unavailable`: a
   * provider outage or exhausted credits, or a lookup still in flight at the
   * deadline. `pending`: an async reveal was accepted, or was dispatched
   * without a definite answer; the number arrives later if the provider has
   * it (see `phones_pending`). A retry of the same request never buys a
   * person twice: it returns the number already found. */
  phone_lookup?: 'found' | 'none' | 'not_attempted' | 'unavailable' | 'pending';
}

export interface PersonFindResult extends CachedRecordFields {
  status: string;
  results: PersonResult[];
  total_found: number;
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  completed_at?: string;
  filters?: Record<string, unknown>;
  memo?: string;
  cost?: number;
}

export interface ResearchResult {
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  report_content: string;
  sources: Array<{ url: string; title?: string }>;
  sources_count: number;
  topic: string;
  depth: string;
  workspace: string;
  report_path: string;
  completed_at: string;
  report_gcs_uri: string;
  memo?: string;
  cost?: number;
}

/**
 * How a domain's addresses work, chosen when the domain is bought and fixed after:
 *  - `relay` (default): each address sends and receives through the platform, with no hosted inbox. Free per address.
 *  - `mailbox`: each address is a hosted inbox, warmed before it joins rotation. Each carries a one-time per-address fee.
 */
export type MailboxMode = 'relay' | 'mailbox';

/** What to buy with a domain: its mode and the addresses it has. */
export interface DomainSetupChoice {
  /** Defaults to `relay`. On a domain the agent already has, the domain's own mode applies. */
  mailbox_mode?: MailboxMode;
  /**
   * Local parts, such as `['sales', 'support']`: 1 to 10, lowercased, unique. The first is the main
   * address that rotation and goals send from. Defaults to `['agent']`. The domain has exactly these
   * addresses: mail to any other is dropped, and a send from one is refused with `address_not_set_up`.
   * On a verified domain the agent already has, the quote prices only the addresses it does not have yet.
   */
  addresses?: string[];
}

export interface DomainSetupQuote {
  domain: string;
  /** Absent on an address purchase for a domain the agent already has. */
  available?: boolean;
  premium?: boolean;
  purchasable: boolean;
  reason?: string;
  /** `sending_domain` buys the domain; `domain_addresses` adds addresses to one the agent already has. */
  setup?: 'sending_domain' | 'domain_addresses';
  mailbox_mode?: MailboxMode;
  /** The local parts this quote buys. */
  addresses?: string[];
  /** Named addresses the domain already has; not charged. */
  already_set_up?: string[];
  registration_fee?: number;
  /** The per-address fee times the number of addresses; 0 on relay. */
  mailbox_provisioning_fee?: number;
  quote_id?: string;
  total_cost?: number;
  currency?: string;
  expires_at?: string;
  billing?: { one_time: boolean; term_years: number; renewal_charged: boolean; summary: string };
}

export interface DomainSetupPurchase {
  request_id?: string;
  receipt_id?: string;
  /** Present on the queued response; completed job results report domain_status instead. */
  status?: string;
  setup?: 'sending_domain' | 'domain_addresses';
  domain?: string;
  mailbox_mode?: MailboxMode;
  addresses?: string[];
  domain_status?: string | null;
  registered?: boolean | null;
  message?: string;
}

/** Account setup a call needs before it can run, as `/email/quote` reports it. */
export interface SetupRequirement {
  kind: string;
  state: string;
  action_url?: string;
  setup?: {
    price: number; currency: 'USD'; estimated: boolean;
    choice?: 'domain_name'; choices?: Array<'domain_name' | 'mailbox_mode' | 'addresses'>;
    domain?: string; addresses?: string[];
    alternatives?: Array<{ action_url: string; price: number; currency: 'USD'; choice: 'domain_name'; choices?: Array<'domain_name' | 'mailbox_mode' | 'addresses'> }>;
  };
  [key: string]: unknown;
}

export interface EmailResult {
  /** Account setup is separate from this email; inspect its quote or purchase result. */
  setup?: DomainSetupQuote | DomainSetupPurchase;
  /**
   * On `status: 'setup_required'` or `'setup_pending'`: the setup the send needs, from the server's
   * `no_sending_domain` or `address_not_set_up` answer. Nothing was charged.
   */
  requirements?: SetupRequirement[];
  request_id?: string;
  /** On `status: 'confirmation_required'`: the quote to pass back as `confirmNewDomain` to accept exactly this cost. */
  quote_id?: string;
  /** On `status: 'confirmation_required'`: the setup instructions; the exact cost and billing terms are in setup. */
  message?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  status: string;
  timeline?: Array<Record<string, unknown>>;
  error?: string;
  /**
   * Non-blocking advisory from the server. Values:
   * - `pinned_domain_warming` - a pinned sender's domain is still warming (low warmup score)
   * - `pinned_over_limit` - a pinned sender's domain is over its daily_send_limit
   * The send still proceeds; read this to back off / defer. (A send with no
   * verified domain answers `status: 'setup_required'` with `requirements`, not a
   * warning - there is no shared fallback sender.)
   */
  warning?: string;
  email?: {
    id: string;
    provider_message_id: string;
    status: string;
  };
  domain?: {
    domain: string;
    status: string;
    was_provisioned: boolean;
  };
  memo?: string;
  cost?: number;
}

/**
 * Reputation health, orthogonal to rotation eligibility. `not_warmed`: a relay domain or address, which is
 * never warmed and joins rotation at once on a daily limit that rises with the domain's age.
 */
export type DomainWarmupState = 'warming' | 'warmed' | 'degraded' | 'not_warmed';
/** Why a domain is out of rotation (null when active). 'low_reputation' auto-recovers; 'manual' needs a resume. */
export type DomainPauseReason = 'warming' | 'low_reputation' | 'manual' | null;

/** An address on a domain (from `/email/domains` `addresses[]`). */
export interface DomainAddressEntry {
  /** Full email address, lowercased - e.g. `sales@yourdomain.com`. */
  address: string;
  /** Only `active` addresses send and receive. `provisioning` is being set up; `failed` was refunded and can be bought again. */
  status: 'active' | 'provisioning' | 'failed';
  /** Per-address reputation health: mailbox addresses are warmed one by one; relay addresses are `not_warmed`. */
  warmup_state: DomainWarmupState;
}

export interface DomainPoolEntry {
  domain: string;
  /** The domain's main address (e.g. `agent@yourdomain.com`): rotation and goals send from it. */
  default_from: string;
  /**
   * The addresses this domain has. It sends and receives only at these; add more with
   * `quoteDomain(domain, { addresses })` and `buyDomain`.
   */
  addresses: DomainAddressEntry[];
  /**
   * The domain's mode, fixed when it was bought. `mailbox`: each address is a hosted inbox, with a
   * one-time per-address fee when it is added. `relay`: addresses send and receive with no hosted
   * inbox, free to add.
   */
  mailbox_mode: MailboxMode;
  /** A mailbox domain's signing key: `published` means it is in DNS, not that mail is signed. `null` on a relay domain. */
  email_authentication: 'pending' | 'published' | null;
  /** Rotation eligibility - the selector only picks `active`. */
  pool_status: 'active' | 'paused' | 'removed';
  /** Reputation health - a domain can be `paused` AND still `warming`/recovering. */
  warmup_state: DomainWarmupState;
  pause_reason: DomainPauseReason;
  provisioning_status: string;
  warmup_score: number | null;
  warmup_score_updated_at: string | null;
  warmup_started_at: string | null;
  daily_send_limit: number;
  daily_sent_count: number;
  daily_sent_date: string | null;
  last_used_at: string | null;
}

export interface DomainPoolListResult {
  agent_id: string;
  domains: DomainPoolEntry[];
}

export interface DomainPoolStatusResult {
  domain: string;
  pool_status: 'active' | 'paused';
  warmup_state: DomainWarmupState;
  pause_reason: DomainPauseReason;
}

export interface SocialAccount {
  platform: string;
  url: string;
  handle: string | null;
}

export interface DossierSection<T> {
  state: 'found' | 'none' | 'unavailable';
  data: T;
}

export interface PersonProfileResult extends CachedRecordFields {
  status: string;
  profile: PersonResult & { social_accounts: SocialAccount[] };
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  completed_at?: string;
  memo?: string;
  cost?: number;
}

/** Provider-sourced business address; components may be missing. Not postal validation. */
export interface BusinessAddress {
  address_line1?: string;
  address_line2?: string;
  address_city?: string;
  address_state?: string;
  address_zip?: string;
  address_country?: string;
}

export interface CompanyResult {
  business_address?: BusinessAddress | null;
  name?: string;
  domain?: string;
  industry?: string;
  location?: string;
  size?: string;
  employee_count?: number;
  funding_stage?: string;
  description?: string;
  linkedin_url?: string;
  [key: string]: unknown;
}

export interface CompanyFindResult extends CachedRecordFields {
  status: string;
  results: CompanyResult[];
  total_found: number;
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  completed_at?: string;
  filters?: Record<string, unknown>;
  memo?: string;
  cost?: number;
}

export interface CompanyProfileResult extends CachedRecordFields {
  status: string;
  company: CompanyResult;
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  completed_at?: string;
  memo?: string;
  cost?: number;
}

export interface PersonEmailResult extends CachedRecordFields {
  status: string;
  email: string | null;
  found: boolean;
  full_name?: string;
  company_domain?: string;
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  completed_at?: string;
  memo?: string;
  cost?: number;
}

export interface AsyncJobResult {
  request_id: string;
  receipt_id?: string;
  status: string;
}



/** Legacy enrichment fields retained for consumers of earlier result shapes. */
export interface PersonEnrichment {
  displayname?: string;
  firstname?: string;
  lastname?: string;
  bio?: string;
  location?: string;
  altemails?: string[];
  best_work_email?: string;
  best_personal_email?: string;
  fullphone?: Array<{ fullphone: string; type: string }>;
  organizations?: Array<{
    name?: string;
    title?: string;
    startDate?: string;
    endDate?: string;
    endDate_formatted?: { is_current: boolean };
  }>;
  schools_info?: Array<{ name?: string; degree?: string; title?: string }>;
  social_profiles?: Record<string, {
    url?: string;
    username?: string;
    followers?: number;
  }>;
  newsfeed?: Array<{
    source?: string;
    type?: string;
    content?: string;
    date_posted?: string;
    engagement?: { likes?: number; replies?: number; shares?: number };
  }>;
}

/** A post can retain null metadata when the collector had no value. */
export type PersonDossierPost = Omit<PersonPostsResult['result'][number],
  'platform' | 'content' | 'url' | 'posted_at'> & {
  platform?: string | null;
  content?: string | null;
  url?: string | null;
  posted_at?: string | null;
};

export interface PersonDossierResult extends CachedRecordFields {
  status: string;
  result: {
    profile: { state: 'found'; data: PersonProfileResult['profile'] };
    social_accounts: DossierSection<SocialAccount[]>;
    articles: DossierSection<Array<{
      title: string | null;
      url: string | null;
      source: string | null;
      published_date: string | null;
      snippet: string | null;
    }>>;
    /** At most ten recent posts, using the person_posts representation. */
    posts: DossierSection<PersonDossierPost[]>;
    /** Section-grounded prose; one line when only the profile was found. */
    summary: string;
  };
  request_id: string;
  completed_at: string;
  receipt_id?: string;
  decisionContext?: Record<string, unknown>;
  memo?: string;
  cost?: number;
}

export interface PersonSocialAccountsResult extends CachedRecordFields {
  status: string;
  result: Record<string, {
    url?: string;
    username?: string;
    followers?: number;
    bio?: string;
  }>;
  request_id: string;
  completed_at: string;
  memo?: string;
  cost?: number;
}

export interface PersonArticlesResult extends CachedRecordFields {
  status: string;
  result: Array<{
    title?: string;
    url?: string;
    source?: string;
    published_date?: string;
    snippet?: string;
  }>;
  request_id: string;
  completed_at: string;
  memo?: string;
  cost?: number;
}

export interface PersonPostsResult extends CachedRecordFields {
  status: string;
  result: Array<{
    platform?: string;
    content?: string;
    url?: string;
    posted_at?: string;
    likes?: number;
    replies?: number;
    shares?: number;
  }>;
  request_id: string;
  completed_at: string;
  memo?: string;
  cost?: number;
}

export interface PersonInterestsResult extends CachedRecordFields {
  status: string;
  result: Record<string, unknown>;
  request_id: string;
  completed_at: string;
  memo?: string;
  cost?: number;
}

export interface PersonFollowersResult extends CachedRecordFields {
  status: string;
  result: {
    followers?: Array<Record<string, unknown>>;
    following?: Array<Record<string, unknown>>;
    replies?: Array<Record<string, unknown>>;
  };
  request_id: string;
  completed_at: string;
  memo?: string;
  cost?: number;
}

export interface PersonEmailStatusResult extends CachedRecordFields {
  status: string;
  email: string;
  valid: boolean;
  deliverable: boolean;
  catch_all: boolean;
  disposable: boolean;
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  completed_at?: string;
  memo?: string;
  cost?: number;
}

export interface InboxEmail extends UntrustedContent {
  hidden_removed: number;
  authenticated: boolean;
  id: string;
  from: string;
  subject: string;
  received_at: string;
  thread_id?: string;
  body?: string | null;
  body_html?: string | null;
  /** Present when the HTML body could not be filtered safely: `body` is null, and `body_html` too unless it was filtered. */
  content_withheld?: true;
  attachments?: Array<{
    filename: string;
    content_type: string;
    size: number;
    content?: string;
    download_url?: string;
  }>;
}

export interface InboxListResult extends UntrustedContent {
  hidden_removed: number;
  emails: InboxEmail[];
  count: number;
  has_more: boolean;
  /** Pass as `cursor` to read the next page; null on the last page. */
  next_cursor: string | null;
  agent_id: string;
}

export interface CommerceQuote {
  quote_id: string;
  product_title: string;
  subtotal: string;
  shipping: string;
  tax: string;
  fee: string;
  total: string;
}

export interface CommerceBuyResult {
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  status: string;
  order_id: string;
  order_status: string;
  tracking_url?: string;
  memo?: string;
  cost?: number;
}

export interface ProductFindProduct {
  product_url: string;
  title: string;
  price: number;
  currency: string;
  image_url?: string;
  vendor?: string;
  rating?: number;
  review_count?: number;
  in_stock?: boolean;
  description?: string;
}

export interface ProductFindResult {
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  status: string;
  query: string;
  products: ProductFindProduct[];
  count: number;
  memo?: string;
  cost?: number;
}

export interface VoiceQuote {
  quote_id: string;
  target_numbers: string[];
  conference_mode: boolean;
  success_criteria: string[];
  estimated_duration_minutes: number;
  complexity_score: number;
  pipeline_fee: string;
  phone_registration_fee: string;
  estimated_call_cost: string;
  total: string;
  needs_phone_registration: boolean;
  expires_at: string;
}

export type VoiceCallOutcome =
  | 'reached_person'
  | 'voicemail_left'
  | 'no_answer'
  | 'refused'
  | 'phone_menu_dead_end'
  | 'wrong_number';

export interface VoiceCallResult {
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  status: string;
  /** `customer_ended`, `assistant_ended`, `transferred`, `no_answer`, `busy`, `voicemail`, `silence_timeout`, `max_duration`, `canceled`, `failed_to_connect`, `error` or `other`. */
  ended_reason?: string;
  duration_seconds?: number;
  transcript?: string;
  summary?: string;
  success_evaluation?: string;
  structured_data?: Record<string, unknown>;
  /** How the call ended. Null when the call report does not say. */
  outcome?: VoiceCallOutcome | null;
  /** Url of the call recording, or null when there is none. */
  recording_url?: string | null;
  memo?: string;
  cost?: number;
  credit_issued?: number;
  /** Seconds the call waited on hold for a person. */
  hold_seconds?: number;
}

export interface SmsQuote {
  quote_id: string;
  recipient_count: number;
  message_length: number;
  segment_count: number;
  per_message_rate: string;
  messaging_fee: string;
  phone_registration_fee: string;
  total: string;
  needs_phone_registration: boolean;
  expires_at: string;
}

export interface SmsSendResult {
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  status: string;
  sent: number;
  failed: number;
  total: number;
  details: Array<{
    to: string;
    from?: string;
    status: string;
    message_sid?: string;
    error?: string;
  }>;
  memo?: string;
  cost?: number;
}

export interface SmsInboxMessage {
  id: string;
  from: string;
  to: string;
  body: string;
  num_media: number;
  media_urls?: string[];
  thread_id?: string;
  related_outbound_id?: string;
  received_at: string;
  created_at: string;
}

export interface SmsInboxResult {
  messages: SmsInboxMessage[];
  count: number;
  has_more: boolean;
  next_cursor: string | null;
}


export interface VoiceNumber {
  id: string;
  phone_number: string;
  status: string;
  voice_capable: boolean;
  sms_capable: boolean;
  inbound_enabled: boolean;
  last_used_at: string | null;
}

/** Result of `provisionVoiceNumber`. */
export interface ProvisionedVoiceNumber {
  id: string;
  phone_number: string;
  voice_capable: boolean;
  sms_capable: boolean;
  /** True when the number has inbound settings (see `setInboundVoice`). */
  inbound_configured: boolean;
  inbound_enabled: boolean;
  /** True only on the request that bought the number. */
  is_new: boolean;
  /** Amount debited from credits by this request ("0.000000" for an existing number). */
  charged: string;
  receipt_id: string | null;
}

export type InboundWeekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface InboundBusinessHours {
  /** IANA zone, e.g. "America/New_York". */
  timezone: string;
  /** Open windows; `end` must be after `start` ("HH:MM", 24h). */
  windows: Array<{ days: InboundWeekday[]; start: string; end: string }>;
}

export interface InboundVoiceConfig {
  /** How the assistant answers this number. */
  prompt: string;
  first_message?: string;
  /** Voice id; omit for the default voice. */
  voice_id?: string;
  language?: 'en' | 'es' | 'fr' | 'de' | 'pt' | 'it' | 'nl' | 'multi';
  /** Call tools the assistant may use. Default: ['end_call']. */
  allowed_tools?: Array<'transfer_call' | 'end_call'>;
  /** E.164. Required with transfer_call or after_hours: 'transfer'. */
  transfer_number?: string;
  /** Omit or null for always open. */
  business_hours?: InboundBusinessHours | null;
  /** Default 'take_message'. */
  after_hours?: 'take_message' | 'transfer' | 'decline';
  after_hours_message?: string;
  /** 1–60, default 10. Calls also stop when prepaid credits run out. */
  max_minutes?: number;
  /** HTTPS, public host. Receives a signed `voice.inbound.completed` event after each call. */
  webhook_url?: string | null;
  enabled?: boolean;
}

export interface InboundVoiceConfigResult extends Required<Pick<InboundVoiceConfig, 'prompt'>> {
  phone_number: string;
  phone_number_id: string;
  enabled: boolean;
  webhook_url: string | null;
  /** Returned once, when webhook_url is first set or changed. Verify `X-OneShot-Signature` with it. */
  webhook_secret?: string;
  updated_at: string;
  [key: string]: unknown;
}

export interface InboundCall {
  id: string;
  phone_number_id: string | null;
  from: string;
  to: string;
  /** 'in-progress' | 'ended' | 'declined' */
  status: string;
  /** 'in_hours' | 'take_message' | 'transfer' | 'decline' */
  mode: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number;
  summary: string | null;
  transcript?: string | null;
  recording_url?: string | null;
  /** Debited from prepaid credits. */
  charge_usdc: string | null;
  receipt_id: string | null;
  created_at: string;
}

export interface InboundCallsOptions {
  limit?: number;
  /** ISO timestamp; returns calls created before it. */
  before?: string;
  cursor?: string;
  phone_number_id?: string;
  include_transcript?: boolean;
}

export interface Notification {
  visibility?: 'withheld' | 'unknown';
  withheld_reason?: string;
  id: string;
  agentId: string;
  type: 'job_completed' | 'job_failed' | 'voice_completed' | 'sms_completed' | 'credit_issued' | 'domain_expiring' | 'phone_expiring'
    | 'goal_awaiting_budget' | 'goal_budget_warning' | 'watch_change';
  title: string;
  body?: string;
  metadata?: Record<string, unknown> | null;
  read: boolean;
  createdAt: string;
}

export interface NotificationsListOptions {
  /** Only return unread notifications */
  unread?: boolean;
  /** Maximum number of notifications to return (default: 50, max: 100) */
  limit?: number;
  /** Opaque next_cursor from the previous page. Keep the same filters. */
  cursor?: string;
  /** Fetch a single notification by its UUID. Omit unread to include already-read notifications. */
  id?: string;
}

export interface NotificationsResult {
  notifications: Notification[];
  count: number;
  /** Null on the last page. */
  next_cursor: string | null;
}

export interface MarkAllNotificationsReadResult {
  success: boolean;
  updated: number;
}

export type WatchCreate = {
  max_spend: number;
  webhook_url?: string;
} & ({
  source?: 'dataset';
  entity_type: string;
  attribute: string;
  key: string;
  source_tool?: never;
  input?: never;
  selection?: never;
  every_minutes?: never;
} | {
  source?: 'tool';
  source_tool: string;
  input?: Record<string, unknown>;
  selection?: Record<string, unknown>;
  every_minutes?: number;
  entity_type?: never;
  attribute?: never;
  key?: never;
});

export type WatchUpdate =
  | { max_spend: number; webhook_url?: string | null; paused?: boolean }
  | { max_spend?: number; webhook_url: string | null; paused?: boolean }
  | { max_spend?: number; webhook_url?: string | null; paused: boolean };

export interface Watch {
  id: string;
  source: 'dataset' | 'tool';
  entity_type: string | null;
  attribute: string | null;
  key: string | null;
  source_tool: string | null;
  input: Record<string, unknown> | null;
  selection: Record<string, unknown> | null;
  every_minutes: number | null;
  next_check_at: string | null;
  last_checked_at: string | null;
  checks: number;
  delivery: 'webhook' | 'notification' | 'goal';
  goal_id: string | null;
  max_spend: number;
  spent: number;
  changes_delivered: number;
  status: 'running' | 'paused' | 'stopped';
  pause_reason: 'cap' | 'credits' | 'agent' | null;
  stop_reason: string | null;
  until: string | null;
  webhook_url: string | null;
  price_per_change: number;
  last_delivery_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WatchMutationResult extends Watch {
  webhook_secret?: string;
}

export interface WatchListResult {
  watches: Watch[];
  count: number;
  price_per_change: number;
}

export interface WatchDeleteResult {
  id: string;
  deleted: true;
}

export interface BuildProduct {
  /** Product or business name */
  name: string;
  /** Description of the product/service (min 10 chars) */
  description: string;
  /** Industry category */
  industry?: string;
  /** Pricing information to display */
  pricing?: string;
}

export interface BuildLeadCapture {
  /** Enable lead capture form */
  enabled: boolean;
  /** Email to receive leads (defaults to agent inbox) */
  inbox_email?: string;
}

export interface BuildBrand {
  /** Primary brand color (hex format, e.g., #FF5733) */
  primary_color?: string;
  /** Font family preference */
  font?: string;
  /** Brand tone */
  tone?: 'professional' | 'playful' | 'bold' | 'minimal';
}

export interface BuildImages {
  /** Hero image URL */
  hero?: string;
  /** Logo image URL */
  logo?: string;
}

export interface BuildPage {
  /** Route, e.g. `/pricing` or `/blog/launch` (lowercase, hyphens) */
  path: string;
  /** Nav label, e.g. `Pricing` */
  name: string;
  /** What the page is for; steers its content */
  purpose?: string;
  /** Specific sections for this page */
  sections?: string[];
}

export interface BuildOptions extends ToolOptions {
  /** Website type */
  type?: 'saas' | 'portfolio' | 'agency' | 'personal' | 'product' | 'funnel' | 'restaurant' | 'event';
  /** Product/business information */
  product: BuildProduct;
  /** URL to analyze for content/inspiration */
  source_url?: string;
  /** Specific sections to include */
  sections?: string[];
  /** Extra pages beyond the home page (max 8), each priced separately */
  pages?: BuildPage[];
  /** Lead capture configuration */
  lead_capture?: BuildLeadCapture;
  /** Brand customization */
  brand?: BuildBrand;
  /** Image URLs to use */
  images?: BuildImages;
  /** Custom domain (e.g., mysite.com) */
  domain?: string;
  /** Existing build ID to update */
  build_id?: string;
}

export interface BuildQuote {
  quote_id: string;
  type: string;
  product_name: string;
  /** Routes the site will have, home first */
  pages?: string[];
  /** True when the quote applies `changes` to an existing build */
  is_refine?: boolean;
  analysis: {
    inferred_type: string;
    estimated_sections: number;
    estimated_ai_images: number;
    needs_lead_capture: boolean;
    needs_video: boolean;
    video_type?: string;
    complexity_score: number;
    reasoning: string;
  };
  pricing: {
    base_price: string;
    extra_sections_fee: string;
    extra_pages_fee?: string;
    ai_images_fee: string;
    video_embed_fee: string;
    lead_capture_fee: string;
    source_analysis_fee: string;
    custom_domain_fee: string;
    total: string;
  };
  expires_at: string;
}

export interface BuildResult {
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  status: string;
  success: boolean;
  production_url?: string;
  preview_url?: string;
  design_score?: number;
  iterations?: number;
  v0_chat_id?: string;
  vercel_deployment_id?: string;
  vercel_project_id?: string;
  github_repo?: string;
  error?: string;
  memo?: string;
  cost?: number;
}


export interface BrowserTaskOptions extends ToolOptions {
  /** Natural language instruction for what to do in the browser (min 10 chars) */
  task: string;
  /** JSON schema for structured output extraction */
  output_schema?: Record<string, unknown>;
  /** Initial URL to navigate to */
  start_url?: string;
  /** Stay within these domains (subdomains included). Checked after each recorded navigation, not a network block: one outside the list ends the task with `browser_domain_not_allowed`. */
  allowed_domains?: string[];
  /** Reuse an existing browser session */
  session_id?: string;
  /** Persistent browser profile ID for reusing cookies/localStorage across sessions */
  profile_id?: string;
  /** Legacy step-derived budget allowance (default: 50, supported: 25–100); not an exact action limit. */
  max_steps?: number;
  /** Longest the task may run, including time in a site's waiting room, in minutes (default: 30, supported: 5–120). The quote holds this many minutes of waiting; only the minutes waited are charged. */
  max_wait_minutes?: number;
}

export interface BrowserCookie {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
  partitionKey?: string;
}

export interface BrowserStorageState {
  cookies: BrowserCookie[];
  origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }>;
}

export type BrowserProfileCreateOptions =
  | { cookies?: BrowserCookie[]; storage_state?: never }
  | { cookies?: never; storage_state?: BrowserStorageState };

export interface BrowserProfile {
  id: string;
  name: string;
}

export interface BrowserQuote {
  quote_id: string;
  task_preview: string;
  estimated_steps: number;
  max_steps: number;
  max_wait_minutes?: number;
  /** The most the quote holds for waiting-room time. */
  wait_ceiling?: string;
  estimated_cost: string;
  has_output_schema: boolean;
  start_url: string | null;
  expires_at: string;
}

export interface BrowserResult {
  status?: string;
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  output?: string | Record<string, unknown>;
  steps?: Array<{ number: number; goal: string; url: string }>;
  memo?: string;
  cost?: number | null;
  output_files?: string[];
  browser_task_id?: string;
  session_id?: string;
  /** Provider cost for this task, excluding OneShot fees. */
  total_cost_usd?: number | null;
  /** Final customer charge, including applied credits, net of reconciliation credits. */
  billed_cost?: number | null;
  step_count?: number;
  steps_incomplete?: boolean;
  final_url?: string;
  success?: boolean | null;
  error_reason?: string;
  error_ref?: string;
  /** Seconds the task spent in a site's waiting room. */
  waited_seconds?: number;
  /** The waiting room seen (`queue-it`, `cloudflare`, `imperva` or `generic`), or null. */
  waiting_room?: string | null;
  /** Queue hosts the task visited; a task restricted by `allowed_domains` may visit these only to wait. */
  queue_hosts_visited?: string[];
  /** Distinct task state when the browser stopped before entering payment details. */
  state?: 'awaiting_owner_payment';
  /** Payment surface detected before stopping (`card_fields` or `payment_iframe`). */
  payment_step?: 'card_fields' | 'payment_iframe';
  /** True when the browser session was kept alive for owner handoff. */
  session_kept?: boolean;
}

export interface RefineBuildOptions extends ToolOptions {
  /** The build to change (its request_id) */
  build_id: string;
  /** What to change, in plain language (max 5000 chars) */
  changes: string;
}

export interface UpdateBuildOptions extends ToolOptions {
  /** Existing build ID to update (required) */
  build_id: string;
  /** Updated product/business information */
  product: BuildProduct;
  /** Website type (optional, defaults to existing) */
  type?: 'saas' | 'portfolio' | 'agency' | 'personal' | 'product' | 'funnel' | 'restaurant' | 'event';
  /** URL to analyze for content/inspiration */
  source_url?: string;
  /** Specific sections to include */
  sections?: string[];
  /** Extra pages beyond the home page (max 8) */
  pages?: BuildPage[];
  /** Lead capture configuration */
  lead_capture?: BuildLeadCapture;
  /** Brand customization */
  brand?: BuildBrand;
  /** Image URLs to use */
  images?: BuildImages;
  /** Custom domain */
  domain?: string;
}


export interface SpendSubcategory {
  subcategory: string;
  total: string;
  count: number;
  pct: number;
}

export interface SpendCategory {
  category: string;
  total: string;
  count: number;
  pct: number;
  subcategories?: SpendSubcategory[];
}

export interface SpendBreakdown {
  categories: SpendCategory[];
  total: string;
  period_days: number;
}

export interface RoCSResult {
  rocs: number;
  total_spend: string;
  total_value: string;
  pending_value?: string;
  period_days: number;
}

export interface ValueVerification {
  connection_id: string;
  company_id?: string;
  invoice_id: string;
  reason: string;
  observed_at: string;
  confirmed_amount: number;
  pending_amount: number;
}

export interface Receipt {
  visibility?: 'withheld' | 'unknown';
  withheld_reason?: string;
  partial?: true;
  verifiable?: false;
  id: string;
  receipt_id: string;
  agent_id: string;
  soul_agent_id: string | null;
  category: string;
  subcategory: string;
  amount_usdc: string;
  service_fee: string;
  status: string;
  execution_status: string;
  /** Base64url Ed25519 signature over the canonical receipt JSON, if signing is configured. */
  signature: string | null;
  /** Signing-time revision counter bound into the signed payload; increments on every re-sign. Absent means 1. */
  revision?: number;
  /** Hex SHA-256 digest of the canonical receipt JSON, if signing is configured. */
  digest: string | null;
  key_id: string | null;
  alg: string | null;
  goal_id: string | null;
  settlement_tx: string | null;
  value_tag: { type: string; amount?: number; label?: string; status?: 'pending' | 'confirmed' | 'rejected'; verification?: ValueVerification } | null;
  job_id: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  settled_at: string | null;
}

export interface ReceiptsListResult {
  receipts: Receipt[];
  count: number;
  has_more: boolean;
}

/** A GTM outcome's value, recorded against a cadence correlation key (goalId). */
export interface ValueOutcome {
  verification?: ValueVerification;
  outcome_id: string;
  goal_id: string;
  type: string;
  amount: number;
  label?: string | null;
  status: 'pending' | 'confirmed' | 'rejected';
  created_at: string;
  updated_at: string;
  confirmed_at: string | null;
}

/** Per-cadence RoCS includes both receipt tags and grouped outcomes. */
export interface RoCSByGoalResult {
  goals: Array<{
    goal_id: string;
    spend: string;
    value: string;
    pending_value: string;
    rocs: number;
    receipt_count: number;
    outcomes: ValueOutcome[];
  }>;
  period_days: number;
}

/** Result of `agent.topUpCredits(amount)` (POST /v1/credits/top-up). */
export interface CreditsTopUpResult {
  /** USDC credited, 6 decimals. */
  topped_up: string;
  /** Credit balance after the top-up. */
  credits_balance: string;
  /** agent_credits ledger row id. */
  transaction_id: string;
  /** On-chain settlement transaction hash (also the idempotency key). */
  settlement_tx: string;
  /** true when this settlement had already been credited (idempotent replay). */
  already_credited: boolean;
}

export interface UnifiedBalance {
  on_chain_balance: string;
  credits_balance: string;
  currency: string;
  address: string;
  chain_id: number;
}



export interface ComputeSchedule {
  /** Cron expression, read in `timezone`. Minimum interval: 15 minutes. */
  cron: string;
  /** IANA time zone the cron is read in, such as "America/New_York"; omitted means UTC. */
  timezone?: string;
  /** USDC budget per run */
  budget_per_run: number;
  /** Maximum number of runs (optional - runs indefinitely if omitted) */
  max_runs?: number;
}

export interface ComputeOptions extends ToolOptions {
  /** Natural language objective for the orchestrator */
  objective: string;
  /**
   * Additional parameters / constraints. `owner_profile: { profile_id, allow?: { domains?, numbers? } }` binds an owner
   * profile and where its values may be sent (registrable domains; E.164 numbers).
   */
  params?: Record<string, unknown>;
  /** Suggested budget in USDC (server will estimate if omitted) */
  budget_usdc?: number;
  /** ISO deadline for completion */
  deadline?: string;
  /** Route to a specific Soul agent */
  soul_slug?: string;
  /** Route to a specific Soul service */
  soul_service_slug?: string;
  /** Make this a recurring goal */
  schedule?: ComputeSchedule;
  /**
   * What "done" means, written before the goal runs. The agent running the
   * goal can propose that it is complete; this check, evaluated in code, or
   * you as the owner decide. Omit it and the goal waits in
   * `awaiting_confirmation` until you call `confirmComputeGoal`.
   */
  done_check?: ComputeDoneCheck;
  /**
   * Enforced approvals: any single tool call costing more than
   * `spend_over_usdc`, or using a tool in `tools`, waits for your approval
   * (respond to its `human_approval` task) before anything is spent. Each
   * approval covers exactly one call: that tool, those params, at most that amount.
   */
  approvals?: ComputeApprovals;
  /**
   * Hosts the goal's sandboxes may reach besides OneShot's API: hostnames, IPv4
   * addresses or IPv4 ranges, at most 50. Setting it (even to []) limits every
   * sandbox of the goal to OneShot's API and these hosts; an organization with
   * sandbox default-deny on gets the same for all its goals.
   */
  egress_allowlist?: string[];
  /**
   * The most you would pay for one purchase, all in: product, shipping, tax and fee. It is added to
   * the total and unused money comes back as credit. A live total above it waits for your approval.
   * 0 funds nothing and every purchase waits for your approval. Without it, the quote does not fund
   * purchases and the goal pauses at one it can't afford.
   */
  purchase_limit_usdc?: number;
  /**
   * Your reading of the goal: the unit, how a unit starts, what each unit needs, the overhead, the
   * volume and what no price list covers. It replaces the quote's reading and is priced again in
   * code; a tool the goal cannot call is refused. Omit it and the quote proposes one.
   */
  scope?: ComputeGoalScope;
  /**
   * Called with the quote before anything is paid: read `quote.scope`, `quote.price` and
   * `quote.done_check` there, and throw to stop without paying. `maxCost` still caps the total.
   */
  onQuote?: (quote: ComputeQuote) => void;
}

type ComputeEvidenceRequirement = {
  verifier: { name: string; email?: string; phone?: string; timezone?: string };
  accepts: string;
};

export type ComputeDoneCheck =
  /** At least `at_least` calls of `tool` that reached `status` (default `completed`). */
  | { kind: 'count'; of: 'tasks'; tool: string; status?: 'completed' | 'failed'; at_least: number }
  /** At least `at_least` events of one type, e.g. replies to the goal's emails. */
  | { kind: 'count'; of: 'events'; event_type: 'email_reply' | 'sms_reply' | 'voice_completed' | 'task_completed' | 'task_failed' | 'watch_changed'; at_least: number }
  /** At least `at_least` of the goal's emails that got at least as far as `status` (default `sent`). */
  | { kind: 'count'; of: 'emails'; status?: 'sent' | 'delivered' | 'opened'; at_least: number }
  /** The latest completed result of `tool`, at `path` (dot-separated; omit for the whole result). Give `equals` or `at_least`. */
  | { kind: 'tool_result'; tool: string; path?: string; equals?: string | number | boolean; at_least?: number }
  /** `unreached` meets the state test. With `evidence`, every case also needs independent acceptance of its current revision. */
  | { kind: 'cases'; finished_states: string[]; success_states?: string[]; owner_required_for?: string[]; min_cases?: number; evidence?: ComputeEvidenceRequirement }
  /**
   * A named person accepts proof the agent submits (a document, photo, link or extracted fields). `verifier` needs an
   * email or a phone number. With `fields`, the proof's document is read first and a field that is missing or breaks
   * its constraint means the verifier is not asked.
   */
  | (ComputeEvidenceRequirement & {
    kind: 'evidence';
    fields?: Array<{ name: string; description: string; type: 'string' | 'number' | 'boolean'; equals?: string | number | boolean; one_of?: string[]; at_least?: number; at_most?: number }>;
  })
  /** No check can be written: you confirm with `confirmComputeGoal`. */
  | { kind: 'owner' };

/** What an evaluation of the done-check found. */
export interface ComputeCheckResult {
  kind: 'count' | 'tool_result' | 'cases' | 'evidence' | 'owner';
  /** `null` while waiting for the owner. */
  passed: boolean | null;
  observed?: unknown;
  required?: unknown;
  detail: string;
  evaluated_at: string;
  attempt?: number;
}

export type ComputeEndReason = 'check_passed' | 'limit_reached' | 'owner_confirmed' | 'check_failed' | 'budget_exhausted' | 'deadline_passed' | 'planner_failed' | 'impossible' | 'impossible_unverified' | 'connection_timeout' | 'tool_timeout' | 'setup_timeout' | 'runner_retired';

export interface ComputeApprovals {
  purchase_review?: {
    proposal_id: string;
    revision: number;
    scope: string;
    amount_usdc: number;
    currency: 'USD';
    expires_at: string;
    finance: { name: string; email: string };
    it: { name: string; email: string };
  };
  /** Hold any single call whose cost exceeds this many USDC. */
  spend_over_usdc?: number;
  /** Hold every call of these tools, whatever the cost (e.g. ["commerce_buy", "physical_mail", "voice", "soul_hire"]). */
  tools?: string[];
}

/** A connected system, or the agent's LinkedIn account, required by the scoped tools or read from the objective. */
export interface ComputeRequirement {
  family: 'crm' | 'ledger' | 'shipping' | 'tax' | 'procurement' | 'meetings' | 'mailbox' | 'files' | 'field_service' | 'matters' | 'client_work' | 'portfolio' | 'practice' | 'calls' | 'helpdesk' | 'signatures' | 'people' | 'projects' | 'repository' | 'linkedin';
  /** The product the objective names (e.g. "QuickBooks"); null when only the kind of system was named. */
  product: string | null;
  /** The system can be connected on OneShot right now. */
  available: boolean;
  /** The goal owner has an active connection to it. null for a caller that has not proven it holds the agent wallet (access token or signed proof). */
  connected: boolean | null;
  /** Where the owner connects a system; only for a caller proven to hold the agent wallet. */
  connect_url?: string;
}

/**
 * Whether a goal can be done, as the quote judged it. `refuse` comes only with a proof and no quote;
 * `hold` means a supported system is not connected yet (the quote is still issued); an unproven caller instead gets
 * `accept` with the reason `connection_checked_at_payment`. Warnings never change the verdict.
 */
export interface ComputeFeasibility {
  verdict: 'accept' | 'hold' | 'refuse';
  reasons: {
    code: 'system_unsupported' | 'deadline_in_past' | 'infeasible_input' | 'verifier_unreachable' | 'connection_checked_at_payment';
    message: string;
    conflicts?: { constraints: { family: string; ref: string; label: string }[]; explanation: string }[];
  }[];
  warnings: { code: 'need_limit_exceeded' | 'no_tool_matched' | 'tight_deadline' | 'finish_line_unknowable' | 'product_unverified' | 'similar_goal_was_impossible' | 'purchase_limit_over_budget' | 'finished_states_unreachable' | 'value_field_without_result_address'; message: string }[];
  finish_line?: { kind: 'measurable' | 'needs_owner' | 'unknowable'; done_check?: ComputeDoneCheck };
  /** What the goal needs that no tool does, as the estimate read it; each is a `no_tool_matched` warning, and the quote is still issued. */
  missing?: { entity: string; attribute?: string; action?: string; operation: 'lookup' | 'list' | 'act'; purpose: string }[];
}

/** One tool use inside a unit of a goal's scope. */
export interface ComputeScopeUse {
  tool: string;
  qty: number;
  max_attempts: number;
  /** Request sizes (recipients, segments, pages, minutes, problem size); never prices. */
  drivers?: Record<string, number | boolean | string>;
  /** Whom or what the use is pointed at, in your words. */
  target?: string;
  persistence?: { max_attempts: number; spacing_seconds: number; escalate_to?: string; then: 'owner' | 'give_up' };
}

/** A goal's scope: the unit the goal works in, what one unit takes, and how many units there are. */
export interface ComputeGoalScope {
  unit: { name: string; starts_on: 'list' | 'event' | 'schedule' | 'once' };
  per_unit: { uses: ComputeScopeUse[]; step_allowance: number; done: string[] };
  overhead: { uses: Pick<ComputeScopeUse, 'tool' | 'qty' | 'max_attempts' | 'drivers'>[]; step_allowance: number };
  volume: { kind: 'list'; count: number } | { kind: 'open' };
  unpriced: { name: string; reason: 'connection' | 'quoted_tool'; assumption?: string }[];
  /** The most per purchase, all in; 0 holds every purchase for approval. `purchase_limit_usdc` on the request wins over this. */
  purchase_limit_usdc?: number;
}

/** A bound soul's public identity and service, with the fixed price read by the server. */
export interface ComputeQuotedHire {
  need: string | null;
  soul_slug: string;
  display_name: string;
  service_slug: string;
  service_name: string;
  price_usd: number;
}

/** What a quote prices: one unit, the overhead, the whole goal or the units a budget covers, and what it cannot price. */
export interface ComputeScopePrice {
  review?: {
    version?: 1;
    level: 'light' | 'investigate'; reason: string;
    allowance_usd: number; execution_usd: number; independent_review_usd: number;
    shortfall?: { missing_usd: number; minimum_ceiling_usd: number };
  };
  per_unit: { expected: number; ceiling: number };
  overhead: { expected: number; ceiling: number };
  /** A listed volume: the whole goal. */
  total?: { expected: number; ceiling: number };
  /** An open volume with a budget: whole units after overhead; null for a zero-cost unit. */
  units_covered?: number | null;
  unpriced: ComputeGoalScope['unpriced'];
  unmeasured: string[];
  hires?: ComputeQuotedHire[];
  /** What the amounts above include to fund purchases, at your limit per purchase. */
  purchases?: { limit_usdc: number; per_unit: number; overhead: number; total: number };
}

export interface GoalQualityContract {
  version: 1;
  revision: string;
  source_text: string;
  controls: Record<string, string>;
  criteria: Array<{
    id: string;
    kind: 'outcome' | 'requirement' | 'exclusion' | 'evidence' | 'decision';
    conflicts_with_done_check?: boolean;
    source: 'user';
    text: string;
    check: 'informational';
  }>;
  unknowns: string[];
}

export interface GoalRecordsView {
  question: string;
  instructions: Array<{ text: string; at: string; version: number }>;
  state: 'ready' | 'unknown' | 'conflict';
  items: Array<{ status: 'unknown'; reason?: string } | {
    status: 'observed' | 'open' | 'advisory' | 'confirmed' | 'instruction';
    source_id: string; source: string; scope: string; at: string; revision: string; text: string;
    refresh_usdc?: number;
    as_of?: string | null; retrieved_at?: string | null; changed?: boolean; previous_revision?: string; conflict?: boolean; choice_expired?: boolean; choice_id?: string;
  }>;
  refresh_usdc?: number;
}

export interface ComputeQuote {
  goal_records?: GoalRecordsView;
  quality_contract?: GoalQualityContract;
  /** Account prerequisites and unmatched specialist decisions. Setup is purchased separately. */
  requirements: ComputeToolRequirement[];
  connection_requirements: ComputeRequirement[];
  quote_id: string;
  objective_summary: string;
  estimated_phases: number;
  estimated_tasks: number;
  estimated_duration_days: number;
  budget_breakdown: Record<string, string>;
  /** One entry per connected system the goal needs. */
  requires: ComputeRequirement[];
  feasibility: ComputeFeasibility;
  /** The recipe the goal is held to: yours, or the quote's reading. */
  scope: ComputeGoalScope;
  price: ComputeScopePrice;
  /** The done check the goal is held to: yours, else the proposed one; null means you confirm. */
  done_check: ComputeDoneCheck | null;
  total_budget: string;
  expires_at: string;
  schedule_cron?: string;
  schedule_timezone?: string;
  budget_per_run?: number;
  max_runs?: number;
  projected_runs?: number;
}

export interface ComputeToolRequirement {
  kind: 'sending_domain' | 'caller_number' | 'browser_login' | 'connection' | 'specialist';
  /** For a specialist: the step's need and the owner's choice to proceed without one. */
  need?: string;
  question?: string;
  family?: ComputeRequirement['family'];
  product?: string | null;
  state: 'ready' | 'setup' | 'owner';
  checked_at_payment?: boolean;
  action_url?: string;
  /** Account setup the owner completes at `action_url`. With no `choice`, code picks what is bought. */
  setup?: { price: number; currency: 'USD'; estimated: boolean; choice?: 'domain_name'; alternatives?: { action_url: string; price: number; currency: 'USD'; choice: 'domain_name' }[] };
  limit?: { daily: number; remaining: number; requested: number; warming: boolean };
}

export interface ComputeGoalResult {
  requires?: Array<ComputeRequirement | ComputeToolRequirement>;
  goal_id: string;
  request_id: string;
  receipt_id?: string;
  status: string;
  message: string;
  memo?: string;
  cost?: number;
  goal: {
    objective: string;
    budget_usdc: string;
    deadline?: string;
    schedule_cron?: string;
    budget_per_run?: number;
    max_runs?: number;
    next_run_at?: string;
  };
}

export interface ComputeEvent {
  event_id: string;
  task: string;
  case_key?: string;
  facts?: Record<string, unknown>;
  budget_usdc?: number;
  step_limit?: number;
}

export interface ComputeEventResult {
  target: 'case' | 'root';
  case_key: string | null;
  outcome: 'created' | 'already_open' | 'reopened' | 'sent_to_root';
}

export interface ComputeEventsResult {
  accepted: number;
  outcomes: Record<string, number>;
  refused: Array<{ event_id: string; reason: string }>;
}

export interface CancelComputeGoalResult {
  goal_id?: string;
  status: string;
  message?: string;
  spent?: string;
  refunded?: string;
  /** Compatibility alias for `refunded`. */
  remaining_budget?: string;
}

export interface CancelComputeCasesOptions {
  keys?: string[];
  states?: string[];
  key_prefix?: string;
  limit?: number;
  cursor?: string;
}

export interface CancelComputeCasesResult {
  goal_id: string;
  /** Empty when the goal's content is not shown; `cancelled_count` still counts every case cancelled. */
  cancelled: Array<{ key: string; was: string; refunded_usdc: string }>;
  /** Present when case details are hidden. */
  cancelled_count?: number;
  refunded_usdc: string;
  skipped: number;
  next_cursor: string | null;
  visibility?: 'withheld' | 'unknown';
  withheld_reason?: string;
}

export interface StopComputeGoalResult {
  goal_id: string;
  status: string;
  stop_now: boolean;
  run_count: number;
  child_goals_paused: number;
}

export type GoalStatus = 'active' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'awaiting_confirmation' | 'awaiting_connection' | 'awaiting_budget' | 'awaiting_tool' | 'awaiting_setup';

export interface ComputeGoalClaimSource {
  source_id?: string;
  tool: string;
  input_summary: string;
  /** Source-reported time, or null when the tool did not report it. */
  as_of: string | null;
  retrieved_at: string;
  call_id: string | null;
  url?: string | null;
  title?: string | null;
  published_at?: string | null;
  evidence_type?: 'page_read' | 'search_snippet' | 'tool_call';
}

export interface ComputeGoalClaim {
  revision?: string;
  text: string;
  kind: 'observed' | 'inferred' | 'assumption' | 'question';
  criterion_ids?: string[];
  search_scope?: string;
  search_limits?: string;
  sources: ComputeGoalClaimSource[];
  /** Zero-based indices of earlier claims. Inference rules are stated in text. */
  basis?: number[];
}

interface ClaimEvidence {
  source_id: string;
  evidence_type: 'page_read' | 'search_snippet' | 'tool_call';
  excerpt: string | null;
  url: string | null;
  published_at: string | null;
}

export interface GoalEvidenceReview {
  revision: string;
  verdict: 'verified' | 'unverified';
  inaccessible_sources: string[];
  criteria: Array<{
    criterion_id: string;
    verdict: 'verified' | 'unverified';
    claim_indices: number[];
    evidence: Array<ClaimEvidence & { claim_index: number }>;
    conflicts: ClaimEvidence[];
    missing_support: string[];
  }>;
}

export interface VerificationReport {
  version: 1;
  revision: string;
  contract_revision: string;
  run_number: number;
  level: 'light' | 'investigate';
  reviewed: boolean;
  verdict: 'verified' | 'revision_required' | 'insufficient_evidence' | 'contradicted';
  evidence: string[];
  uncertainties: string[];
  contradictions: string[];
  criteria: Array<{ criterion_id: string; passed: boolean }>;
  cost_usdc: number;
}

export interface ComputeGoalStatus {
  goal_records?: GoalRecordsView;
  partial_result?: {
    result: string;
    result_at: string;
    run_number: number;
    accepted: false;
    stop_reason: string;
    claims?: ComputeGoalClaim[];
    verification_report?: VerificationReport;
    evidence_review?: GoalEvidenceReview;
  };
  verification_report?: VerificationReport;
  verification_history?: VerificationReport[];
  quality_contract?: GoalQualityContract;
  evidence_review?: GoalEvidenceReview;
  id: string;
  status: GoalStatus;
  tool_requests: Array<{ id: string; need: string; status: 'open' | 'queued' | 'filed' | 'building' | 'shipped' | 'declined' | 'matched_existing' | 'duplicate'; tool_name?: string }>;
  setup_hold?: { since: string; requires: ComputeToolRequirement[] } | null;
  connection_hold?: { since: string; requires: ComputeRequirement[] } | null;
  name: string;
  objective: string | null;
  /** `unknown`: access could not be looked up just now, so the content is not shown; read it again later. */
  visibility?: 'full' | 'withheld' | 'unknown';
  withheld_reason?: string;
  current_phase: string | null;
  plan: unknown;
  budget: {
    total: string;
    spent: string;
    reserved: string;
    remaining: string;
  } | null;
  soul_agent_id: string | null;
  deadline: string | null;
  /** What "done" means for this goal. `null` = its owner confirms. */
  done_check?: ComputeDoneCheck | null;
  /** The latest evaluation of the done-check. */
  check_result?: ComputeCheckResult | null;
  /** Progress and code-priced funding estimate while waiting for budget. */
  budget_hold?: { since: string; units_done: number; units_left?: number; cost_to_finish?: number; price_per_unit?: number; blocked_call?: { tool: string; label: string; amount_usdc: number; shortfall_usdc: number } } | null;
  /** Why the goal ended. Budget exhaustion holds for 7 days before ending `budget_exhausted`. */
  end_reason?: ComputeEndReason | null;
  /** Accepted answer or proposal awaiting confirmation. What its tasks produced: `getComputeOutputs`. */
  result?: string | null;
  result_at?: string | null;
  result_revision?: string;
  follow_up?: {
    parent_goal_id: string;
    follow_up_id: string;
    action: 'investigate' | 'prepare';
    finding: { kind: 'result' } | { kind: 'claim'; index: number };
    finding_revision: string;
    finding_text: string;
    result_revision: string;
    question: string;
    note: string;
    exclusions: string[];
    open_assumptions: string[];
    cited_evidence: {
      title: string;
      url: string | null;
      date: string | null;
    }[];
  };
  claims?: ComputeGoalClaim[];
  started_at: string | null;
  completed_at: string | null;
  last_wake_at: string | null;
  next_wake_at: string | null;
  created_at: string;
  schedule?: {
    cron: string;
    timezone?: string;
    budget_per_run: string;
    max_runs: number | null;
    run_count: number;
    last_run_at: string | null;
    next_run_at: string | null;
  };
}

/**
 * Observes distinct goal statuses from getComputeGoal, including the terminal
 * status before settlement. Throws/rejections are ignored; promises aren't awaited.
 */
export type ComputeStatusUpdateFn = (status: ComputeGoalStatus['status'], goalId: string) => void;

export type ComputeDocumentMime = 'application/pdf' | 'image/png' | 'image/jpeg';

/** Returned by `uploadComputeDocument`. */
export interface ComputeDocument {
  /** Pass in `params.document_extraction.documents`, or as a contract draft's `template.document_id`. */
  document_id: string;
  mime: ComputeDocumentMime;
  pages: number;
  sha256: string;
  /** ISO 8601. Upload again after this if a goal still needs the document. */
  expires_at: string;
}

export interface DownloadComputeArtifactOptions {
  /** Total timeout in milliseconds across link issuance and artifact download (default 60_000). */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ComputeGoalSummary {
  id: string;
  status: GoalStatus;
  name: string;
  created_at: string;
  completed_at: string | null;
  /** `unknown`: access could not be looked up just now, so the content is not shown; read it again later. */
  visibility?: 'full' | 'withheld' | 'unknown';
  withheld_reason?: string;
}

export interface ComputeGoalListOptions {
  /** Goals per page, 1 to 100 (default 20). */
  limit?: number;
  /** Opaque `next_cursor` from the preceding page. */
  cursor?: string;
  signal?: AbortSignal;
}

export interface ComputeGoalPage {
  goals: ComputeGoalSummary[];
  /** Pass back as `cursor` for the next page; null on the last one. */
  next_cursor: string | null;
  limit: number;
}

export interface ComputeCaseListOptions {
  state?: string;
  limit?: number;
  offset?: number;
  cursor?: string;
}

type CaseInputs = Record<string, string | number | boolean>;

interface ComputeCaseRecord {
  key: string;
  session_id: string;
  task: string;
  state: string;
  owner: string | null;
  next_action: string | null;
  due_date: string | null;
  evidence: string[];
  verification?: { revision: string; submission_id: string | null; accepted_at: string | null };
  status: 'pending' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
  actual_usdc: number | null;
  value?: number | null;
  opened_at: string;
  updated_at: string;
  ended_at: string | null;
  age_seconds: number;
  facts: Record<string, unknown> | null;
  outputs: Record<string, string | string[] | Record<string, string | number | boolean | null>>;
  priority_reason: string | null;
  recorded: CaseInputs;
  last_event: {
    action: string;
    label: string;
    by: { kind: 'person'; name: string | null; email: string | null };
    at: string;
    inputs: CaseInputs;
    note: string | null;
  } | null;
  timezone: string | null;
  country: string | null;
  wait_until: string | null;
}

export interface ComputeCase extends ComputeCaseRecord {
  parent_id: string | null;
  depth: number;
  budget_usdc: string | null;
  held_usdc: string;
  spent_usdc: string;
  step_limit: number | null;
}

export interface ComputeCasePage {
  cases: ComputeCase[];
  page: { total: number; limit: number; offset: number; next_cursor: string | null };
  counts: Record<string, number>;
}

export interface ComputeCaseDetail extends ComputeCaseRecord {
  result: unknown;
  decisions: Array<{
    ask_id: string;
    kind: 'answer' | 'approval';
    outcome: 'answered' | 'approved' | 'denied';
    who: string;
    address: string;
    when: string;
    via: 'reply' | 'link';
    source: string;
    text: string | null;
    shown: unknown;
    shown_hash: string | null;
  }>;
  asks: Array<{
    id: string;
    kind: string;
    channel: string;
    person: string;
    address: string;
    question: string;
    status: string;
    chases: number;
    deadline_at: string;
    escalated_at: string | null;
    decided_at: string | null;
    decided_via: string | null;
  }>;
  deliveries: Array<{
    id: string;
    status: string;
    attempts: number;
    last_error: string | null;
    last_status: number | null;
    next_attempt_at: string | null;
    delivered_at: string | null;
  }>;
}

/** A stored result delivery. `payload` is the event as it was stored for the result webhook. */
export interface ComputeDelivery {
  id: string;
  goal_id: string;
  session_id: string;
  status: string;
  created_at: string;
  payload: unknown;
}

/** One thing a goal's task produced: a file a sandbox task left, or a tool result too large for the task row. */
export interface ComputeOutput {
  /** Path-like key, e.g. `artifacts/<task_id>/result.txt`. */
  key: string;
  task_id: string | null;
  content_type: string;
  size_bytes: number | null;
  summary: string | null;
  /** False when the content was too large to keep: only this description exists. */
  readable: boolean;
  updated_at: string;
}

export interface ComputeOutputListOptions {
  /** Number of outputs per page (default 100, at most 500). */
  limit?: number;
  /** Opaque next_cursor from the preceding page. */
  cursor?: string;
}

export interface ComputeOutputPage {
  outputs: ComputeOutput[];
  /** Null on the last page. */
  next_cursor: string | null;
}

/** An output with its text. `content` is null when `readable` is false; `truncated` when it was cut to the read limit. */
export interface ComputeOutputContent extends ComputeOutput {
  content: string | null;
  truncated: boolean;
}

export interface ComputeTask {
  id: string;
  task_type: string;
  tool: string | null;
  description: string;
  status: 'pending' | 'running' | 'waiting' | 'scheduled' | 'completed' | 'failed' | 'cancelled';
  /** The phase name the orchestrator gave the task. */
  phase: string | null;
  sequence: number | null;
  progress_pct: number | null;
  progress_message: string | null;
  result: unknown;
  /** Why a `failed` task failed, as a class (`argument_error`, `policy_denied`, `platform_failure`, ...); null for any other status. */
  failure_class: string | null;
  /**
   * The reason a `failed` task failed, in words: a refusal the platform wrote as stored, a generic reason for a
   * `platform_failure` or `provider_failure` (its stored message can be a raw tool error); null for any other status.
   */
  error: string | null;
  /** What this task produced, by key. Read one with `getComputeOutput(goalId, key)`. */
  outputs?: Array<Pick<ComputeOutput, 'key' | 'content_type' | 'size_bytes' | 'readable'>>;
  quoted_usdc: string | null;
  actual_usdc: string | null;
  run_number: number | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface ComputeTaskListOptions {
  /** Only tasks with this status. */
  status?: 'pending' | 'running' | 'waiting' | 'scheduled' | 'completed' | 'failed' | 'cancelled';
  /** Tasks per page, 1 to 500 (default 100). */
  limit?: number;
  /** The `next_cursor` of the previous page. */
  cursor?: string;
}

export interface ComputeTaskPage {
  tasks: ComputeTask[];
  /** Pass as `cursor` for the next page; null on the last one. */
  next_cursor: string | null;
}

export interface ComputeBudgetStatus {
  budgetId: string;
  goalId: string;
  totalBudgetUsdc: string;
  spentUsdc: string;
  reservedUsdc: string;
  remainingUsdc: string;
  spend_entries: Array<{
    category: string;
    amount_usdc: string;
    description: string;
    created_at: string;
  }>;
}

/** How OneShot authenticates to a push callback: sent as `Authorization: <scheme> <credentials>`. */
export interface PushNotificationAuthentication {
  /** An HTTP authentication scheme token, e.g. `Bearer`. */
  scheme: string;
  credentials?: string;
}

/**
 * A callback registered on a compute goal (an A2A `TaskPushNotificationConfig`,
 * protobuf JSON field names). The goal's terminal status is POSTed to `url`.
 */
export interface TaskPushNotificationConfig {
  /** The compute goal's UUID (`goal_id`). */
  taskId: string;
  /** Unique per task: 1 to 128 of `[A-Za-z0-9_-]`. */
  id: string;
  /** Absolute HTTP(S) URL without embedded credentials or a fragment. */
  url: string;
  /** Sent to the callback as `X-A2A-Notification-Token`. */
  token?: string;
  authentication?: PushNotificationAuthentication;
}

/** Input to `createTaskPushNotificationConfig`. An `id` that already exists replaces that whole configuration. */
export interface CreateTaskPushNotificationConfigOptions extends Omit<TaskPushNotificationConfig, 'id'> {
  /** Omit to have the server generate a UUID. */
  id?: string;
}

export interface ListTaskPushNotificationConfigsOptions {
  /** Default 50, at most 100. */
  pageSize?: number;
  /** `nextPageToken` of the previous page. */
  pageToken?: string;
}

export interface TaskPushNotificationConfigList {
  /** In `id` order. */
  configs: TaskPushNotificationConfig[];
  /** Empty on the last page. */
  nextPageToken: string;
}


export interface BusinessFindOptions extends ToolOptions, FreshLookupOption {
  /** Business categories, e.g. ['hvac contractor', 'dental practice']. category or keywords required. */
  category?: string[];
  /** Free-text keywords (alternative to category). */
  keywords?: string[];
  /** Cities, neighborhoods, or "City, ST" strings. Required. */
  location: string[];
  min_rating?: number;
  min_review_count?: number;
  /** true = only chains, false = exclude detected chains. Undetected rows have is_chain null and survive `false`. */
  is_chain?: boolean;
  /** Default 'open' drops closed businesses. */
  operating_status?: 'open' | 'any';
  /** true = only rows with a resolvable website domain (contactable via personEmail). */
  has_domain?: boolean;
  /** 1-500, default 100. Effective max is bounded by the vendor-call cap; see `truncated`. */
  limit?: number;
}

export interface BusinessResolveOptions extends ToolOptions, FreshLookupOption {
  name: string;
  address?: string;
  city?: string;
  /** State / province. */
  region?: string;
  postal_code?: string;
  /** Strongest single match signal after the name. */
  phone?: string;
}

/** One local business. Field order is the priority for callers: join key, then real/operating, then contact. */
export interface LocalResult {
  /** Bare website domain ("franklinbbq.com") or null when the business only has a social/aggregator page. */
  domain: string | null;
  operating_status: 'open' | 'closed';
  /** Only on resolve results. */
  confidence?: number;
  phone: string | null;
  category: string | null;
  /** true when detected (national brand or same name at 3+ addresses); null = not detected. Never false in v1. */
  is_chain: boolean | null;
  name: string;
  address: string | null;
  /** Platform → URL, e.g. { facebook: 'https://facebook.com/...' }. */
  socials: Record<string, string>;
  review_count: number | null;
  rating: number | null;
  /** Stable, provider-neutral id (hash of normalized name + address). Dedupe across runs on this. */
  id: string;
  website: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface BusinessFindResult extends CachedRecordFields {
  status: string;
  results: LocalResult[];
  total_found: number;
  /** true when the vendor-call cap stopped the search before `limit`. */
  truncated: boolean;
  filters?: Record<string, unknown>;
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  completed_at?: string;
  memo?: string;
  cost?: number;
}

export interface BusinessResolveResult extends CachedRecordFields {
  status: string;
  /** false is a completed job, not an error - the same contract as personEmail. */
  found: boolean;
  /** 0..1 confidence of the best candidate (0 when nothing was returned). */
  confidence: number;
  /** The match when found, else null. */
  result: LocalResult | null;
  /** On a miss, the best candidate that did not clear the threshold. */
  closest_match?: LocalResult;
  candidates_considered: number;
  query?: Record<string, string | null | undefined>;
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  completed_at?: string;
  memo?: string;
  cost?: number;
}


/** SAM.gov notice type codes: r=Sources Sought, p=Presolicitation, o=Solicitation,
 *  k=Combined Synopsis/Solicitation, s=Special Notice, a=Award Notice, u=Justification,
 *  i=Intent to Bundle, g=Surplus Property. */
export type GovNoticeTypeCode = 'r' | 'p' | 'o' | 'k' | 's' | 'a' | 'u' | 'i' | 'g';

export interface RecordSolicitationsFindOptions extends ToolOptions {
  /** 6-digit NAICS codes, 1-20. Required. */
  naics: string[];
  /** Default ['r', 'p'] - Sources Sought + Presolicitation, the window where the requirement is still being written. */
  notice_types?: GovNoticeTypeCode[];
  /** Look-back window on posted date, 1-365. Default 30. */
  since_days?: number;
  /** Agency-name substrings to keep (case-insensitive). */
  agencies?: string[];
  /** Title / full-text keywords. */
  keywords?: string[];
  /** Place-of-performance state code, e.g. 'TX'. */
  state?: string;
  /** Set-aside code: SBA, 8A, HZC, SDVOSBC, WOSB, ... */
  set_aside?: string;
  /** Default true: drop archived notices and past response deadlines. */
  active_only?: boolean;
  /** Only notices whose point of contact has both a name and an email. */
  has_contact?: boolean;
  /** Default true: fetch description bodies for the first rows (capped per search; see `truncated`). */
  include_description?: boolean;
  /** 1-500, default 100. */
  limit?: number;
}

export type GovNoticeType =
  | 'sources_sought' | 'presolicitation' | 'solicitation' | 'combined_synopsis'
  | 'special_notice' | 'award' | 'justification' | 'other';

export interface GovContact {
  name: string | null;
  email: string | null;
  phone: string | null;
  title: string | null;
  type: string | null;
}

/** One federal notice. */
export interface Solicitation {
  notice_id: string;
  notice_type: GovNoticeType;
  notice_type_code: GovNoticeTypeCode | null;
  title: string;
  solicitation_number: string | null;
  /** Full agency path, e.g. "DEPT OF DEFENSE.DEPT OF THE ARMY.AMC". */
  agency: string | null;
  naics_code: string | null;
  /** YYYY-MM-DD */
  posted_date: string | null;
  /** ISO 8601 or null. */
  response_deadline: string | null;
  active: boolean | null;
  set_aside: string | null;
  place_of_performance: { city: string | null; state: string | null; zip: string | null } | null;
  /** Primary point of contact (the contracting officer), or null. */
  contact: GovContact | null;
  contacts: GovContact[];
  /** Stripped description text, capped per notice; null when not fetched. */
  description: string | null;
  description_truncated: boolean;
  /** Notice page on sam.gov. */
  url: string | null;
  /** = notice_id */
  id: string;
}

export interface RecordSolicitationsFindResult {
  status: string;
  results: Solicitation[];
  total_found: number;
  /** true when some rows have no description because the per-search fetch cap was hit or fetching stopped. */
  truncated: boolean;
  description_fetches: number;
  /**
   * ISO timestamp of the data snapshot behind `results`: the publish time of
   * SAM.gov's daily extract when served from it (the common case - same-day
   * postings appear the next morning), or the request time when the live
   * SAM.gov API answered.
   */
  data_as_of?: string;
  filters?: Record<string, unknown>;
  request_id?: string;
  /** Receipt id (`rcpt_…`) for this call. Pass to `tagReceiptValue` to annotate value later. */
  receipt_id?: string;
  completed_at?: string;
  memo?: string;
  cost?: number;
}

/** Interactive profile login. setup_url is a secret for the account's owner; do not log or persist it. */
export interface BrowserProfileSetup {
  profile_id: string;
  session_id?: string;
  status: string;
  /** The OneShot page the account's owner opens to sign in. Opens once; a fresh one comes from createBrowserProfileSetupLink. Returned by start and link. */
  setup_url?: string;
  /** When setup_url stops opening (10 minutes after it was minted, or when the setup expires). */
  setup_url_expires_at?: string;
  /** Returned by status: set once the person pressed Done on the page, null while the setup is open. */
  completed_at?: string | null;
  /** When the setup itself expires (15 minutes after start). */
  expires_at?: string;
  stored_cookies?: Array<{ name: string; domain: string; path: string }>;
  verification?: 'fresh_browser_before_navigation';
}


export type LinkedInGrantAction = 'read' | 'reply' | 'view_profile' | 'react' | 'invite' | 'comment';

export interface LinkedInConnectOptions {
  /** Actions to ask the human to grant. `read` is needed for sync + reads; `reply` to send; `view_profile` / `react` for engagement. */
  requestedActions: LinkedInGrantAction[];
  /** https:// URL the human is sent to after connecting. */
  successRedirectUrl?: string;
  failureRedirectUrl?: string;
}

export interface LinkedInReconnectOptions {
  /** Complete desired grant, including existing actions to retain. May add actions after fresh hosted authentication. Defaults to the current grant. */
  requestedActions?: LinkedInGrantAction[];
  successRedirectUrl?: string;
  failureRedirectUrl?: string;
}

export interface LinkedInConnectIntentIssued {
  intent_id: string;
  type: 'create' | 'reconnect';
  /** Hosted LinkedIn login link. Returned once, never stored. Open top-level, never in an iframe. */
  url: string;
  expires_at: string;
  status: 'pending';
  requested_actions: string[];
}

export interface LinkedInCoverage {
  history_sync_status: 'never' | 'requested' | 'running' | 'done' | 'error';
  history_sync_completed_at: string | null;
  enumerated_as_of: string | null;
  enumerated_back_to: string | null;
  latest_message_at: string | null;
  pending_cursor: boolean;
  message_count: number;
  conversation_count: number;
  last_incremental_at: string | null;
  /** history_sync_status done AND a windowless enumeration finished after it AND no pending cursor. */
  complete: boolean;
}

export type LinkedInSyncState = 'reconnect_required' | 'never_synced' | 'syncing' | 'partial' | 'complete';

export interface LinkedInAccount {
  /** Present on getLinkedInAccount; daily capacity shared across API callers. */
  limits?: { invites: { limit: number; used: number; pending: number; remaining: number; resets_at: string } };
  id: string;
  /** connection_deleted/revoked require a new connect; reconnect_required permits reconnect. */
  status: 'connected' | 'reconnect_required' | 'error' | 'revoked' | 'connection_deleted';
  display_name: string | null;
  member_urn: string | null;
  allowed_actions: string[];
  grant_version: number;
  connected_at: string;
  reconnected_at: string | null;
  last_status_at: string | null;
  revoked_at: string | null;
  /** False for connection_deleted: start a new connection instead of retrying reconnect. */
  reconnect_required: boolean;
  idle_revoke_at: string | null;
  /** Why the grant ended: `agent`, `idle`, `ops` or `connection_missing`. Null while active. */
  revoked_reason: string | null;
  sync: {
    history_sync_status: string;
    history_sync_completed_at: string | null;
    coverage_earliest_at: string | null;
    coverage_latest_at: string | null;
    last_full_sync_at: string | null;
    last_incremental_at: string | null;
    message_count: number;
    conversation_count: number;
  };
}

export interface LinkedInConnectIntent {
  intent_id: string;
  type: 'create' | 'reconnect';
  status: 'pending' | 'verifying' | 'completed' | 'failed' | 'expired' | 'cancelled';
  requested_actions: string[];
  expires_at: string;
  failure_reason: string | null;
  account: LinkedInAccount | null;
}

export interface LinkedInRevokeResult {
  id: string;
  status: 'revoked';
  revoked_at: string;
  cancelled_sends: number;
  connection_deleted: boolean;
}

export interface LinkedInSyncRun {
  run_id: string;
  kind: 'initial' | 'continue' | 'incremental' | 'refresh' | 'history' | 'conversations';
  trigger: 'paid' | 'scheduled' | 'event' | 'automatic';
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'paused' | 'superseded';
  continuation_of: string | null;
  has_next_cursor: boolean;
  max_pages: number;
  pages: number;
  requests: number;
  rate_limited: number;
  messages_seen: number;
  messages_inserted: number;
  messages_updated: number;
  conversations_inserted: number;
  earliest_seen_at: string | null;
  latest_seen_at: string | null;
  history_sync_status: string | null;
  duration_ms: number | null;
  error_code: string | null;
  request_id: string | null;
  receipt_id: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface LinkedInSyncStatus {
  account_id: string;
  sync_state: LinkedInSyncState;
  coverage: LinkedInCoverage;
  active_run: LinkedInSyncRun | null;
  last_run: LinkedInSyncRun | null;
  runs: LinkedInSyncRun[];
}

export interface LinkedInSyncOptions extends ToolOptions {
  accountId: string;
  /** continue = resume the paused cursor (default); restart = discard paused cursors; history = also re-request the provider back-fill. */
  mode?: 'continue' | 'restart' | 'history';
  /** Pages of 250 messages this run may fetch (1-10, default 10). */
  maxPages?: number;
}

/** Job result of a sync run (worker `run_sync` snapshot). */
export interface LinkedInSyncRunResult {
  run_id: string;
  kind: string;
  outcome: 'exhausted' | 'bounded' | 'partial' | 'not_claimed';
  needs_continuation: boolean;
  history_sync_status: string;
  pages: number;
  requests: number;
  messages_seen: number;
  messages_inserted: number;
  messages_updated: number;
  conversations_inserted: number;
  earliest_seen_at: string | null;
  latest_seen_at: string | null;
  has_next_cursor: boolean;
  duration_ms: number;
  [key: string]: unknown;
}

export interface LinkedInAttendee {
  external_id: string | null;
  name: string | null;
  is_self: boolean;
  profile_url: string | null;
  headline: string | null;
  occupation: string | null;
  location: string | null;
  network_distance: string | null;
}

export interface LinkedInConversation {
  id: string;
  external_chat_id: string;
  name: string | null;
  subject: string | null;
  type: number | null;
  attendees: LinkedInAttendee[];
  unread_count: number;
  archived: boolean;
  read_only: number;
  muted_until: string | null;
  last_message_at: string;
  attendees_synced: boolean;
  updated_at: string;
}

export interface LinkedInMessage {
  id: string;
  conversation_id: string;
  external_message_id: string;
  direction: 'inbound' | 'outbound';
  sender_external_id: string | null;
  sender_name: string | null;
  text: string | null;
  sent_at: string;
  seen: boolean;
  edited: boolean;
  deleted: boolean;
  /** Metadata only; downloads are not available in v1. */
  attachments: Array<{ id: string | null; type: string | null; mimetype: string | null; size: number | null; file_name: string | null }>;
  source: 'sync' | 'webhook' | 'send';
  ingested_at: string;
  updated_at: string;
}

export interface LinkedInConversationsOptions {
  accountId: string;
  cursor?: string;
  limit?: number;
  /** ISO time: only conversations changed after this. */
  since?: string;
  unread?: boolean;
  archived?: boolean;
}

export interface LinkedInMessagesOptions {
  accountId: string;
  conversationId?: string;
  /** `inbound` = the human received it - use with `since` as a reply watermark. */
  direction?: 'inbound' | 'outbound';
  /** ISO time: only messages sent after this. */
  since?: string;
  /** ISO time: only messages edited/read/deleted after this. */
  changedSince?: string;
  cursor?: string;
  limit?: number;
  includeDeleted?: boolean;
}

export interface LinkedInConversationsPage {
  conversations: LinkedInConversation[];
  next_cursor: string | null;
  has_more: boolean;
  coverage: LinkedInCoverage;
  sync_state: LinkedInSyncState;
}

export interface LinkedInMessagesPage {
  messages: LinkedInMessage[];
  next_cursor: string | null;
  has_more: boolean;
  coverage: LinkedInCoverage;
  sync_state: LinkedInSyncState;
}

export interface LinkedInInviteOptions extends ToolOptions {
  accountId: string;
  profile: string;
  note?: string;
  idempotencyKey?: string;
}
export interface LinkedInWithdrawInvitationOptions extends ToolOptions {
  accountId: string;
  /** Stable OneShot invitation_id returned by linkedinInvite. */
  invitationId: string;
  idempotencyKey?: string;
}
export interface LinkedInInviteResult {
  action_request_id: string;
  invitation_id: string;
  status: 'sent' | 'already_connected' | 'pending';
  external_invitation_id?: string | null;
  tracked?: boolean;
}
export interface LinkedInWithdrawInvitationResult {
  action_request_id: string;
  invitation_id: string;
  status: 'cancelled_before_send' | 'withdrawn' | 'already_withdrawn' | 'not_pending';
  external_invitation_id?: string;
}

export interface LinkedInReplyOptions extends ToolOptions {
  accountId: string;
  conversationId: string;
  /** 1-4000 characters. */
  text: string;
  /** Reuse to safely retry the same send; generated automatically when omitted. */
  idempotencyKey?: string;
}

export interface LinkedInMessageOptions extends ToolOptions {
  accountId: string;
  /** The connection: a linkedin.com/in/<slug> URL, a slug or a provider id (what linkedinInvite takes). */
  profile: string;
  /** 1-4000 characters. */
  text: string;
  /** Reuse to safely retry the same send; generated automatically when omitted. */
  idempotencyKey?: string;
}

/** A sent message. `conversation_id` is the 1:1 conversation it went into (existing or new). */
export interface LinkedInMessageResult extends LinkedInWriteResult {
  conversation_id?: string | null;
}

export type LinkedInInvitationStatus = 'pending' | 'accepted' | 'withdrawn' | 'declined_or_unknown' | 'not_sent';

export interface LinkedInInvitation {
  invitation_id: string;
  account_id: string;
  status: LinkedInInvitationStatus;
  /** The identifier the invitation was sent to. */
  profile: string | null;
  sent_at: string | null;
  /** When the recipient became a connection. Null for `accepted` only when they were already connected. */
  accepted_at: string | null;
  updated_at: string;
}

export interface LinkedInInvitationOptions {
  accountId: string;
  /** The `invitation_id` returned by linkedinInvite. */
  invitationId: string;
}

export interface LinkedInInvitationsOptions {
  accountId: string;
  status?: LinkedInInvitationStatus;
  /** ISO time: only invitations whose status changed after this. */
  changedSince?: string;
  /** 1-100, default 50. */
  limit?: number;
}

export interface LinkedInViewProfileOptions extends ToolOptions {
  accountId: string;
  /** Public identifier, provider id, or a linkedin.com/in/<slug> URL. */
  identifier: string;
  /** Default false. true = the profile owner sees the view (cannot be undone). */
  notify?: boolean;
  /** Extra profile sections to return. Only `'experience'` today. Omitted or empty = the summary only. */
  sections?: LinkedInProfileSection[];
  idempotencyKey?: string;
}

export type LinkedInProfileSection = 'experience';

export type LinkedInReactionType = 'like' | 'celebrate' | 'support' | 'love' | 'insightful' | 'funny';

export interface LinkedInReactOptions extends ToolOptions {
  accountId: string;
  /** LinkedIn post social id, e.g. urn:li:activity:… */
  postId: string;
  reactionType?: LinkedInReactionType;
  idempotencyKey?: string;
}

/** Job result of a reply / react. `status` is `sent` on success; a failed job throws. */
export interface LinkedInWriteResult {
  action_request_id: string;
  status: 'sent';
  external_message_id?: string;
  message_id?: string | null;
  sent_at?: string;
  [key: string]: unknown;
}

export interface LinkedInProfileViewResult extends LinkedInWriteResult {
  profile: {
    external_id: string | null;
    public_identifier: string | null;
    name: string | null;
    headline: string | null;
    location: string | null;
    network_distance: string | null;
    is_open_profile: boolean | null;
    /** `null` when `sections` did not include `'experience'`. `[]` means the profile lists no experience. In LinkedIn's order. */
    experience: LinkedInExperienceEntry[] | null;
    /** `false` when LinkedIn held the experience section back (throttled), returned no readable list or fewer positions than it reports, or a position with no company was dropped, so `experience` is not proof of what the person lists. Only the throttled case may clear on retry. `null` when not requested. */
    experience_complete: boolean | null;
  };
}

export interface LinkedInExperienceEntry {
  company: string;
  title: string | null;
  /** As LinkedIn gives it (string or null). */
  start: string | null;
  end: string | null;
  /** Derived: false when `end` is set; otherwise LinkedIn's flag, or (when LinkedIn gives none) true when `start` is set. */
  current: boolean;
  location: string | null;
}
/** Stateless tool search. Pass a category page's cursor with the same category/query. */
export interface DiscoverToolsOptions { query?: string; category?: string; cursor?: string }
export type DiscoverToolsResult =
  | { kind: 'error'; error: string }
  | { kind: 'directory'; categories: { category: string; label: string; count: number }[] }
  | { kind: 'tools'; tools: { name: string; purpose: string; requiredInputs: string[] }[];
      nextCursor: string | null; message?: string; searchedCategories?: string[] };

/** A custom field of a profile or a person; its placeholder segment is the label as a slug (`Member ID` is `member-id`). */
export interface ProfileCustomField { label: string; value: string }

/** The contact details of a profile. */
export interface ProfileContact {
  name?: string;
  email?: string;
  phone?: string;
  address?: { line1: string; line2?: string; city: string; region?: string; postal_code?: string; country: string };
}

/** A person of a household profile. `key` (a lowercase slug, unique in the profile) names them in placeholders. */
export interface ProfilePerson {
  key: string;
  role: 'child' | 'adult' | 'guardian' | 'other';
  first_name: string;
  last_name?: string;
  /** YYYY-MM-DD. */
  dob?: string;
  grade?: string;
  school?: string;
  allergies?: string;
  medical_notes?: string;
  emergency_contacts?: { name: string; relation: string; phone: string }[];
  custom?: ProfileCustomField[];
}

/** `createProfile`. A household holds up to 10 people; a business holds contact details and custom fields only. */
export interface OwnerProfileCreate {
  name: string;
  /** Default `household`. */
  kind?: 'household' | 'business';
  contact?: ProfileContact;
  people?: ProfilePerson[];
  custom?: ProfileCustomField[];
}

/**
 * `updateProfile`. `contact` and `custom` replace what is stored (`contact: null` removes it); each person in
 * `people` replaces the stored person with the same key, or is added; `remove_people` removes by key.
 */
export interface OwnerProfileUpdate {
  name?: string;
  contact?: ProfileContact | null;
  people?: ProfilePerson[];
  remove_people?: string[];
  custom?: ProfileCustomField[];
}

/** A profile as every read returns it: the visible part only. No stored detail beyond these is ever returned. */
export interface OwnerProfile {
  id: string;
  name: string;
  kind: 'household' | 'business';
  visible: {
    /** The day the ages were computed on (YYYY-MM-DD). */
    as_of: string;
    people: { key: string; role: ProfilePerson['role']; first_name: string; age: number | null; grade: string | null }[];
    /** Paths of the fields present (`contact.phone`, `people.maya.dob`); each is the placeholder `{{profile.<path>}}`. */
    fields: string[];
    /** The label of each custom field path. */
    labels: Record<string, string>;
  };
  created_at: string;
  updated_at: string;
}

/** One of the agent's connections (`GET /v1/connections`). A read of a connected system takes its `id` as `connection_id`. */
export interface AgentConnection {
  id: string;
  name: string;
  kind: 'github' | 'app';
  /** Business system id (`quickbooks`, `hubspot`, `shipengine`, ...); null for GitHub. */
  system: string | null;
  /** Company, organization or instance name, when available: tells apart several connections to one system. */
  account_label: string | null;
  /** Only an `active` connection can be read. */
  status: 'pending' | 'active' | 'expired' | 'revoked';
  /** `region` is the data center named at start, for a system that runs several (Zoho Books). */
  scope: { repositories: string[]; accountId?: string; region?: string; oauthScopes?: string[] };
  credential?: 'stored';
  created_at: string;
  activated_at: string | null;
  revoked_at: string | null;
}
