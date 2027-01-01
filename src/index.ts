import { markUntrusted } from './untrusted-content';
import { SUBSCRIPTION_DEADLINE_MS, isEventStream, readSubscriptionBody, taskEvents, untilAborted, type A2ATaskEvent } from './a2a';
export { A2AError, type A2ATaskEvent } from './a2a';
import { TOOL_TIMEOUTS } from './tool-timeouts.generated';
export type { UntrustedContent } from './untrusted-content';
import { Hunts } from './hunts';
import type { DurableRecoveryEndpoint, RecoveryEndpoint, RecoveryResponse } from './recovery';
export type { RecoveryEndpoint, RecoveryResponse } from './recovery';
export interface SettlementLookup {
  settlement_id: string;
  status: 'pending' | 'ambiguous' | 'settled' | 'failed' | 'credited_back';
  amount_usdc: string;
  settlement_tx: string | null;
}
import type { SolveOptions, SolvePendingResult, SolveResultFor } from './solve';
export * from './solve';
import type { PredictOptions, PredictPendingResult, PredictResultFor } from './predict';
export * from './predict';
export * from './hunts';
import { PhysicalMail } from './physical-mail';
export * from './physical-mail';
export * from './approvals';
import { deadlineScope, abortable } from './deadline';
import { RequestTimeoutError, InsufficientCreditsError, LinkedInConnectRequiredError, SettlementAmbiguousError } from './errors';
import { ReadOnlyWalletProvider } from './providers/read-only';
import { ethers } from 'ethers';
import type { WalletProvider } from './wallet-provider';
import { EthersWalletProvider } from './providers/ethers';
import {
  OneShotError,
  ToolError,
  JobError,
  JobTimeoutError,
  ValidationError,
  ContentBlockedError,
  ContentWithheldError,
  EmergencyNumberError,
  PaymentError,
  BudgetExceededError,
  BudgetSyncError,
  ApprovalRequiredError,
  ActionDeniedError,
} from './errors';

export type { WalletProvider, TypedDataDomain, TypedDataField, TransactionRequest, TransactionResponse } from './wallet-provider';
export { EthersWalletProvider } from './providers/ethers';
export { CdpWalletProvider } from './providers/cdp';
export { ReadOnlyWalletProvider } from './providers/read-only';
export { getSwapQuote, executeSwap } from './swap';
export type { SwapQuote, SwapResult, UniswapAddresses } from './swap';
export * from './errors';
import { Approvals, ActionPolicies } from './approvals';
// Keep receipt on its subpath: node:crypto breaks browser bundles, and providerCost is not public.

// Keep in sync with package.json `version`. Guarded by version.test.ts.
const SDK_VERSION = '0.70.0';

interface ToolRequestContext { phase: string; requestId?: string; receiptId?: string }

export interface ComputeTaskDecision {
  task_id: string;
  goal_id: string;
  task_status: string;
  orchestrator_action?: string;
  visibility?: 'withheld' | 'unknown';
  withheld_reason?: string;
}

interface QuoteToPayOptions<Q> {
  endpoint: string;
  payload: Record<string, unknown>;
  signal?: AbortSignal;
  maxCost?: number;
  quoteTimeoutMs?: number;
  execTimeoutMs?: number;
  expectMsg: string;
  totalOf: (ctx: Q) => string;
  onQuote: (ctx: Q) => void;
  on400?: (resp: Response) => Promise<void>;
  /** Release a policy-held call (ToolOptions.approvalId). */
  approvalId?: string;
  /** Reuse an already fetched quote and preserve submission identity on both legs. */
  quoteResponse?: Response;
  extraHeaders?: Record<string, string>;
  /** Keyed retries check for an unpaid replay before reserving or signing a payment. */
  probeKeyedReplay?: boolean;
}

/** Shared state between the WebSocket and HTTP branches of one job wait. */
interface JobWaitState {
  receiptId?: string;
  /** A request-scoped message arrived over the socket: push works for this job. */
  pushConfirmed: boolean;
  resultTool?: string;
  /** Last observed status, for de-duplication across branches (completion may be deferred). */
  lastStatus: string | undefined;
  /** Which branch delivered the terminal outcome (debug log only). */
  via: 'ws' | 'http' | undefined;
}

/** HTTP poll cadence while push is unconfirmed: fast first checks, settling at 2s. */
const HTTP_POLL_BACKOFF_MS = [300, 600, 1000, 2000] as const;
/** HTTP poll cadence once the WebSocket has delivered for this request. */
const HTTP_POLL_RELAXED_MS = 5000;
/** Re-sign locally before send when signing or suspension aged a proof near or past the API's [-60, 300]s window. */
const LOCAL_PROOF_MAX_AGE_SEC = 240;
const LOCAL_PROOF_MAX_FUTURE_SEC = 60;
/** Request-local marker carried across header spreads so fetchApi skips a second pre-send re-sign. */
const LOCAL_REFRESH_STATE = Symbol('localRefreshState');
type ProofHeaders = Record<string, string> & { [LOCAL_REFRESH_STATE]?: 'spent' | 'disabled' };

function computePathParam(value: string, field: 'goalId' | 'jobId' | 'key'): string {
  if (typeof value !== 'string' || (field !== 'key' && /[/?#]/.test(value))) {
    throw new ValidationError(`Invalid compute ${field}`, field);
  }
  return value.split('/').map(part => {
    if (!part || /[\\\p{Cc}\p{Cs}]|%(?:25)*(?:2f|5c|3f|23)/iu.test(part) || /^(?:\.|%(?:25)*2e){1,2}$/i.test(part)) {
      throw new ValidationError(`Invalid compute ${field} path segment`, field);
    }
    return encodeURIComponent(part);
  }).join('/');
}

function assertHttpsArtifactBaseUrl(baseUrl: string): URL {
  if (/[\s\p{Cc}]/u.test(baseUrl) || baseUrl.split('?', 1)[0].includes('\\')) {
    throw new OneShotError('Compute artifact downloads require a valid HTTPS API URL');
  }
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new OneShotError('Compute artifact downloads require a valid HTTPS API URL');
  }
  if (base.protocol !== 'https:' || base.username || base.password) {
    throw new OneShotError('Compute artifact downloads require HTTPS');
  }
  return base;
}

function assertSameOriginArtifactUrl(downloadUrl: string, baseUrl: string): string {
  const base = assertHttpsArtifactBaseUrl(baseUrl);
  if (/[\s\p{Cc}]/u.test(downloadUrl) || downloadUrl.split('?', 1)[0].includes('\\')) {
    throw new OneShotError('Artifact download URL is invalid');
  }
  let target: URL;
  try {
    target = new URL(downloadUrl);
  } catch {
    throw new OneShotError('Artifact download URL is invalid');
  }
  if (target.protocol !== 'https:'
      || target.username || target.password
      || target.origin !== base.origin) {
    throw new OneShotError('Refused off-origin artifact download URL');
  }
  return target.href;
}

function computeGoalPath(goalId: string): string {
  return `/v1/compute/${computePathParam(goalId, 'goalId')}`;
}

function isTransientComputeReadError(error: unknown): boolean {
  if (error instanceof ToolError) {
    return error.statusCode === 429 || (error.statusCode >= 500 && error.statusCode < 600);
  }
  // Fetch network failures differ across browsers, Node and Bun. Do not swallow
  // arbitrary TypeErrors (bad URLs/configuration), JSON errors or signing errors.
  if (!(error instanceof Error)) return false;
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== null && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const { code, cause } = current as { code?: string; cause?: unknown };
    if ((code !== undefined && [
      'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT',
      'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH',
      'ConnectionRefused', 'ConnectionClosed', 'Timeout',
      'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
    ].includes(code)) || (current instanceof TypeError &&
      /^(fetch failed|Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.)$/i.test(current.message))) return true;
    current = cause;
  }
  return false;
}


const BASE_URL = 'https://win.oneshotagent.com';
const RPC_URL = 'https://mainnet.base.org';
const CHAIN_ID = 8453;

/** Chain id from an x402 network id such as `eip155:84532`; undefined when absent or malformed. */
function chainIdFromNetwork(network: string | undefined): number | undefined {
  const m = /^eip155:(\d+)$/.exec(network ?? '');
  return m ? Number(m[1]) : undefined;
}
const USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
/** Default requirements built when a 402 carried no usable PAYMENT-REQUIRED header; their '0' amount is a placeholder, not a price. */
const MISSING_REQUIREMENTS = new WeakSet<object>();

// Reserve signed-but-unsettled payments against balanceOf so delayed settlement cannot overspend USDC.
/** One balanceOf read per paid call, deduped within roughly one Base block. */
const USDC_BALANCE_CACHE_MS = 2_000;
/** How long a signed authorization stays subtracted from the on-chain balance (settlement lands well within this). */
const USDC_RESERVATION_TTL_MS = 90_000;
const DEFAULT_SWAP_BUFFER_MULTIPLIER = 10;
const MAX_SWAP_BUFFER_MULTIPLIER = 1000;
/** Fixed-point scale for the multiplier (6 decimals, matching USDC). */
const SWAP_MULTIPLIER_SCALE = 1_000_000;
const ERC20_BALANCE_ABI = ['function balanceOf(address) view returns (uint256)'];

/** A signed payment whose settlement has not yet been observed on-chain. */
interface UsdcReservation { id: number; amount: bigint; createdAt: number }

/** A signed payment authorization plus the ETH-mode reservation backing it (if any). */
interface SignedPayment { auth: PaymentAuthorization; reservation?: UsdcReservation }

function validateSwapBufferMultiplier(m: number | undefined): number {
  if (m === undefined) return DEFAULT_SWAP_BUFFER_MULTIPLIER;
  if (typeof m !== 'number' || !Number.isFinite(m) || m < 1 || m > MAX_SWAP_BUFFER_MULTIPLIER) {
    throw new ValidationError(
      `swapBufferMultiplier must be a finite number between 1 and ${MAX_SWAP_BUFFER_MULTIPLIER}`,
      'swapBufferMultiplier',
    );
  }
  return m;
}


export * from './types';
export * from './voice';
import type { CallerId, BridgeCallOptions, BridgeCallResult, VoiceSessionOptions, VoiceSessionResult, VoiceSessionTarget, VoiceSessionTargetResult, SpeechOptions, SpeechResult } from './voice';

import type {
  TokenInfo, PaymentInfo, PaymentRequirements, PaymentAuthorization,
  LoggerFn, StatusUpdateFn, OneShotConfig, DecisionContext, ToolOptions, RouteMethod, RouteOptions,
  EmailToolOptions, ResearchToolOptions, PersonFindOptions,
  PersonIdentity, PersonProfileOptions, PersonEmailOptions, PersonEmailStatusOptions,
  CompanyFindOptions, CompanyFindResult, CompanyProfileOptions, CompanyProfileResult,
  BusinessFindOptions, BusinessFindResult, BusinessResolveOptions, BusinessResolveResult,
  RecordSolicitationsFindOptions, RecordSolicitationsFindResult,
  PersonDossierOptions, PersonSocialAccountsOptions, PersonArticlesOptions,
  PersonPostsOptions, PersonInterestsOptions, PersonFollowersOptions,
  InboxListOptions, ShippingAddress, CommerceBuyOptions, ProductFindOptions,
  WebSearchOptions, WebSearchResult, WebReadOptions, WebReadResult,
  VoiceCallOptions, SmsOptions, SmsInboxOptions,
  Experience, Education, PersonResult, PersonFindResult, ResearchResult,
  EmailResult, DomainSetupQuote, DomainSetupPurchase, DomainSetupChoice, SetupRequirement, PersonProfileResult, PersonEmailResult, AsyncJobResult,
  PersonEnrichment, PersonDossierResult, PersonDossierPost, PersonSocialAccountsResult, SocialAccount, DossierSection,
  PersonArticlesResult, PersonPostsResult, PersonInterestsResult,
  PersonFollowersResult, PersonEmailStatusResult, InboxEmail, InboxListResult,
  CommerceQuote, CommerceBuyResult, ProductFindProduct, ProductFindResult,
  VoiceQuote, VoiceCallResult, SmsQuote, SmsSendResult, SmsInboxMessage,
  SmsInboxResult, Notification, NotificationsListOptions, NotificationsResult, MarkAllNotificationsReadResult,
  WatchCreate, WatchUpdate, WatchMutationResult, WatchListResult, WatchDeleteResult,
  VoiceNumber, ProvisionedVoiceNumber, InboundVoiceConfig, InboundVoiceConfigResult, InboundCall, InboundCallsOptions,
  BuildProduct, BuildLeadCapture, BuildBrand, BuildImages, BuildOptions,
  BuildQuote, BuildResult, BrowserTaskOptions, BrowserProfile, BrowserProfileCreateOptions, BrowserProfileSetup, BrowserQuote,
  BrowserResult, UpdateBuildOptions, RefineBuildOptions, SpendCategory, SpendBreakdown, RoCSResult, RoCSByGoalResult,
  Receipt, ReceiptsListResult, UnifiedBalance, CreditsTopUpResult, ComputeSchedule, ComputeOptions, ComputeGoalScope, ComputeScopeUse, ComputeScopePrice,
  ComputeQuote, ComputeGoalResult, ComputeGoalStatus, ComputeGoalListOptions, ComputeGoalPage, ComputeDocument, ComputeDocumentMime, DownloadComputeArtifactOptions, ComputeStatusUpdateFn, ComputeTask, ComputeTaskListOptions, ComputeTaskPage, ComputeOutput, ComputeOutputContent, ComputeOutputListOptions, ComputeOutputPage,
  ComputeCaseListOptions, ComputeCasePage, ComputeCaseDetail, ComputeDelivery,
  ComputeGoalClaim, ComputeGoalClaimSource, GoalEvidenceReview, VerificationReport,
  ComputeBudgetStatus, CancelComputeGoalResult, CancelComputeCasesOptions, CancelComputeCasesResult, StopComputeGoalResult,
  ComputeEvent, ComputeEventResult, ComputeEventsResult,
  TaskPushNotificationConfig, CreateTaskPushNotificationConfigOptions, ListTaskPushNotificationConfigsOptions, TaskPushNotificationConfigList,
  DomainPoolEntry, DomainPoolListResult, DomainPoolStatusResult,
  AgentBudgetConfig, AgentBudgetStatus, AccessTokenCreated, AccessTokenInfo,
  LinkedInConnectOptions,
  LinkedInReconnectOptions,
  LinkedInConnectIntentIssued,
  LinkedInConnectIntent,
  LinkedInAccount,
  LinkedInRevokeResult,
  LinkedInSyncStatus,
  LinkedInSyncOptions,
  LinkedInSyncRunResult,
  LinkedInConversationsOptions,
  LinkedInConversationsPage,
  LinkedInMessagesOptions,
  LinkedInMessagesPage,
  LinkedInReplyOptions,
  LinkedInMessageOptions,
  LinkedInMessageResult,
  LinkedInInvitation,
  LinkedInInvitationOptions,
  LinkedInInvitationsOptions,
  LinkedInInviteOptions, LinkedInInviteResult, LinkedInWithdrawInvitationOptions, LinkedInWithdrawInvitationResult,
  LinkedInViewProfileOptions,
  LinkedInReactOptions,
  LinkedInWriteResult,
  LinkedInProfileViewResult,
} from './types';



/**
 * OneShot Agent SDK - Execute commercial transactions with automatic x402 payments.
 *
 * @example
 * ```typescript
 * const agent = new OneShot({ privateKey: process.env.AGENT_PRIVATE_KEY });
 * await agent.email({ to: 'user@example.com', subject: 'Hi', body: 'Hello' });
 * ```
 */
/** Reject invalid budgets at construction so a typo cannot silently remove the cap. */
function validateBudgetConfig(input: AgentBudgetConfig | undefined): AgentBudgetConfig | undefined {
  if (!input) return undefined;
  const fields = ['daily', 'perTransaction', 'alertAt', 'pauseAt'] as const;
  // A typo'd key (`daliy`) from an untyped caller must not silently mean "no cap".
  for (const key of Object.keys(input)) {
    if (!fields.some(field => field === key)) {
      throw new ValidationError(`budgets.${key} is not a recognized field`, `budgets.${key}`);
    }
  }
  const budgets: AgentBudgetConfig = {};
  for (const field of fields) {
    if (field in input) budgets[field] = input[field];
  }
  const positive = (v: number | null | undefined, field: string) => {
    if (v == null) return;
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      throw new ValidationError(`budgets.${field} must be a positive number`, `budgets.${field}`);
    }
  };
  const fraction = (v: number | null | undefined, field: string) => {
    if (v == null) return;
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 1) {
      throw new ValidationError(`budgets.${field} must be a fraction in (0, 1]`, `budgets.${field}`);
    }
  };
  positive(budgets.daily, 'daily');
  positive(budgets.perTransaction, 'perTransaction');
  fraction(budgets.alertAt, 'alertAt');
  fraction(budgets.pauseAt, 'pauseAt');
  return budgets;
}

/** The keys executeToolRequestImpl takes out of a request as SDK options, so they never reach the API body. */
const PAID_ROUTE_OPTION_KEYS = ['timeout', 'totalTimeoutMs', 'onRequestCreated', 'onAccepted', 'signal', 'onStatusUpdate', 'wait', 'waitForPhones', 'phoneTimeoutSec', 'idempotencyKey', 'approvalId', 'maxCost'] as const;

/** ETH mode is unsupported on CDP wallets: the swap path needs a confirmed receipt CDP never returns. */
function cdpEthModeError(): ValidationError {
  return new ValidationError(
    "ETH currency mode is not supported with CDP wallets; fund the CDP wallet with USDC or use currency: 'USDC' (or a privateKey / custom walletProvider for ETH mode)",
    'currency',
  );
}

export class OneShot {
  readonly hunts = new Hunts(this);
  readonly physicalMail = new PhysicalMail(async <T>(path: string, method: string, body?: unknown, mime?: string): Promise<T> => {
    const signal = AbortSignal.timeout(60_000);
    const signed = await abortable(
      this.signedReadHeaders(method === 'GET' ? 'read' : 'write', undefined, { signal }),
      signal,
    );
    signal.throwIfAborted();
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/physical-mail${path}`, {
      method, headers: { ...signed, 'Content-Type': mime ?? 'application/json' },
      ...(body === undefined ? {} : { body: mime ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body) }),
      signal,
    });
    if (!response.ok) await this.failFromResponse('Physical mail request failed', response);
    return await response.json() as T;
  }, input => this.executeToolRequest('/v1/tools/physical-mail/send', { ...input, wait: false }));

  /** Ask a named human to decide, and read decisions. See ./approvals.ts. */
  readonly approvals = new Approvals((path, method, body, scope, signal) => this.agentJson(path, method, body, scope, signal, true));
  /** Which paid calls run, are denied, or wait for approval. Wallet sessions write it. */
  readonly policy = new ActionPolicies((path, method, body, scope) => this.agentJson(path, method, body, scope, undefined, true));

  private readonly provider: WalletProvider;
  private readonly rpcProvider: ethers.JsonRpcProvider;
  private readonly baseUrl: string;
  /** Override for the Soul Hunt API origin (default: https://api.soulhunt.ai). */
  readonly huntUrl?: string;
  private readonly debug: boolean;
  private readonly logger: LoggerFn;
  private readProofWarned = false;
  private proofClockOffsetSec = 0;
  private readonly _currency: 'USDC' | 'ETH';
  private readonly _slippage: number;
  private readonly _budgets?: AgentBudgetConfig;
  private readonly _alertEmail?: string;
  /** Set in access-token mode; the session pays from credits and never signs. */
  private readonly _accessToken?: string;
  private readonly _defaultHeaders: Record<string, string>;
  private _stagingKey?: string;
  /** Cache the budget-sync promise so concurrent first calls await the same PUT. */
  private _budgetSync?: Promise<void>;
  private readonly _swapBufferMultiplier: number;
  /** ETH mode: signed payments not yet observed as settled, keyed by reservation id. */
  private _usdcPending = new Map<number, UsdcReservation>();
  private _usdcReservationSeq = 0;
  /** ETH mode: serializes read → decide → swap → reserve per instance (also prevents concurrent swap nonce races). */
  private _usdcLock: Promise<void> = Promise.resolve();
  /** ETH mode: last balanceOf read. Read dedupe only - correctness lives in the ledger. */
  private _usdcBalanceCache?: { balance: bigint; at: number };

  /**
   * Async factory, required for CDP wallets (account creation is async).
   * Also works with privateKey and custom walletProvider.
   *
   * @example
   * ```typescript
   * // CDP wallet (no private keys)
   * const agent = await OneShot.create({ cdp: true });
   *
   * // Raw private key (still works)
   * const agent = await OneShot.create({ privateKey: '0x...' });
   * ```
   */
  static async create(config: OneShotConfig): Promise<OneShot> {
    if (config.accessToken) {
      if (config.address) return new OneShot(config);
      // Job status and WebSocket requests need the wallet address even when the session never signs.
      const address = await OneShot.resolveTokenAddress(config);
      return new OneShot({ ...config, address });
    }

    if (config.walletProvider) {
      return new OneShot(config, config.walletProvider);
    }

    if (config.cdp) {
      // Reject before importing the CDP SDK or creating an account.
      if ((config.currency ?? 'USDC') === 'ETH') throw cdpEthModeError();
      const { CdpWalletProvider } = await import('./providers/cdp');
      const cdpOpts = typeof config.cdp === 'object' ? config.cdp : undefined;
      const walletProvider = await CdpWalletProvider.create(cdpOpts);
      return new OneShot(config, walletProvider);
    }

    if (config.privateKey) {
      const rpcProvider = new ethers.JsonRpcProvider(config.rpcUrl ?? RPC_URL);
      const walletProvider = new EthersWalletProvider(config.privateKey, rpcProvider);
      return new OneShot(config, walletProvider);
    }

    throw new ValidationError(
      'Provide one of: privateKey, cdp, or walletProvider',
      'config'
    );
  }

  /**
   * Sync constructor; works with privateKey.
   * For CDP wallets, use OneShot.create() instead.
   */
  constructor(config: OneShotConfig, walletProvider?: WalletProvider) {
    this.baseUrl = config.baseUrl ?? BASE_URL;
    this.huntUrl = config.huntUrl;
    this.debug = config.debug ?? false;
    this.logger = config.logger ?? console.log;
    this._currency = config.currency ?? 'USDC';
    this._slippage = config.slippage ?? 0.01;
    this._swapBufferMultiplier = validateSwapBufferMultiplier(config.swapBufferMultiplier);
    this._budgets = validateBudgetConfig(config.budgets);
    this._alertEmail = config.alerts?.email;
    this._defaultHeaders = { ...(config.defaultHeaders ?? {}) };
    this._stagingKey = config.stagingKey;
    this.rpcProvider = new ethers.JsonRpcProvider(config.rpcUrl ?? RPC_URL);

    if (config.accessToken) {
      // Delegated tokens cannot change their own budgets; caps must be set from a wallet session.
      if (!/^oneshot_[0-9a-f]{64}$/.test(config.accessToken)) {
        throw new ValidationError('accessToken must be oneshot_<64 lowercase hex characters>', 'accessToken');
      }
      if (config.privateKey || config.cdp || config.walletProvider || walletProvider) {
        throw new ValidationError('accessToken cannot be combined with privateKey, cdp, or walletProvider', 'accessToken');
      }
      if (config.budgets || config.alerts) {
        throw new ValidationError(
          'budgets and alerts are read-only for access-token sessions; set them from a wallet session or the API',
          'budgets',
        );
      }
      if (this._currency === 'ETH') {
        throw new ValidationError('ETH currency mode is not available to access-token sessions (they pay from credits)', 'currency');
      }
      if (!config.address) {
        throw new ValidationError('address is required with accessToken in the constructor; use OneShot.create() to resolve it', 'address');
      }
      let address: string;
      try { address = ethers.getAddress(config.address); }
      catch { throw new ValidationError('address must be a valid Ethereum address', 'address'); }
      this._accessToken = config.accessToken;
      this.provider = new ReadOnlyWalletProvider(address);
    } else if (walletProvider) {
      this.provider = walletProvider;
    } else if (config.privateKey) {
      this.provider = new EthersWalletProvider(config.privateKey, this.rpcProvider);
    } else {
      throw new ValidationError(
        'Provide privateKey or use OneShot.create() for CDP/custom wallets',
        'config'
      );
    }

    // CDP wait() never confirms a receipt, so ETH mode cannot confirm the swap.
    if (config.cdp && this._currency === 'ETH') throw cdpEthModeError();

    if (this._currency === 'ETH' && !this.provider.sendTransaction) {
      throw new ValidationError(
        'ETH currency mode requires a wallet provider that supports sendTransaction',
        'currency'
      );
    }

    if (this.debug) {
      this.log(`SDK initialized — chain=${CHAIN_ID} currency=${this._currency}`);
    }
  }


  get address(): string {
    return this.provider.address;
  }

  get usdcAddress(): string {
    return USDC_ADDRESS;
  }

  get chainId(): number {
    return CHAIN_ID;
  }

  get currency(): 'USDC' | 'ETH' {
    return this._currency;
  }

  get slippage(): number {
    return this._slippage;
  }

  /** ETH mode: how many payments' worth of USDC a swap buys (default 10). */
  get swapBufferMultiplier(): number {
    return this._swapBufferMultiplier;
  }

  /** The budget config this instance was constructed with, if any. */
  get budgetConfig(): AgentBudgetConfig | undefined {
    return this._budgets && { ...this._budgets };
  }


  async tool<T = unknown>(toolName: string, options: ToolOptions & Record<string, unknown>): Promise<T> {
    return this.executeToolRequest<T>(`/v1/tools/${toolName}`, options);
  }

  /**
   * Price account setup without a recipient or message; this does not buy or send. Choose the mode
   * (`relay` by default, or `mailbox`) and the addresses (default `['agent']`). On a verified domain
   * the agent already has, this prices only the named addresses it does not have yet.
   */
  async quoteDomain(domain: string, options: ToolOptions & DomainSetupChoice = {}): Promise<DomainSetupQuote> {
    this.validate(domain, 'domain');
    const { mailbox_mode, addresses, ...rest } = options;
    if (mailbox_mode !== undefined && mailbox_mode !== 'relay' && mailbox_mode !== 'mailbox') {
      throw new ValidationError("mailbox_mode must be 'relay' or 'mailbox'", 'mailbox_mode');
    }
    if (addresses !== undefined && (!Array.isArray(addresses) || addresses.length < 1 || addresses.length > 10
      || addresses.some((a) => typeof a !== 'string' || !a.trim()))) {
      throw new ValidationError('addresses must name 1 to 10 local parts, such as ["sales"]', 'addresses');
    }
    const quote = await this.executeToolRequest<DomainSetupQuote>('/v1/domains/quote', {
      ...rest, domain,
      ...(mailbox_mode ? { mailbox_mode } : {}),
      ...(addresses ? { addresses: addresses.map((a) => a.trim().toLowerCase()) } : {}),
    });
    if (quote.total_cost !== undefined) this.assertWithinMaxCost(String(quote.total_cost), options.maxCost);
    return quote;
  }

  /**
   * Owner/API purchase of the exact setup quote. The mode and addresses are the quote's; the result
   * names them. Registration, adding addresses and email are separate actions.
   */
  async buyDomain(domain: string, quoteId: string, options: ToolOptions = {}): Promise<DomainSetupPurchase> {
    this.validate(domain, 'domain');
    this.validate(quoteId?.trim(), 'quoteId');
    return this.executeToolRequest<DomainSetupPurchase>('/v1/domains/buy', { ...options, domain }, quoteId.trim());
  }

  async email(options: EmailToolOptions): Promise<EmailResult> {
    // to/subject are server-derived when replying to an inbound email.
    if (!options.reply_to_email_id) {
      this.validate(options.to, 'to');
      this.validate(options.subject, 'subject');
    }
    this.validate(options.body, 'body');

    // Without a pinned sender, the quote locks an address from the agent's domain pool.
    // A mailbox alone has no owned domain to send from.
    if (options.from_mailbox && !options.from_domain) {
      throw new ValidationError(
        'from_mailbox was pinned without from_domain. Pass from_domain (a domain you own) as well, or omit both to rotate across your warmed domains.',
        'from_domain'
      );
    }

    // Reuse the confirmed quote so the charge matches the amount shown; true alone confirms no amount.
    const confirmedQuote = typeof options.confirmNewDomain === 'string' && options.confirmNewDomain.trim()
      ? options.confirmNewDomain.trim() : undefined;
    if (confirmedQuote) {
      this.validate(options.from_domain, 'from_domain');
      const setup = await this.buyDomain(options.from_domain!, confirmedQuote, {
        maxCost: options.maxCost,
        signal: options.signal,
        wait: false,
        ...(options.totalTimeoutMs !== undefined ? { totalTimeoutMs: options.totalTimeoutMs } : {}),
        ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
        ...(options.onRequestCreated ? { onRequestCreated: options.onRequestCreated } : {}),
        ...(options.onAccepted ? { onAccepted: options.onAccepted } : {}),
      });
      return { status: 'setup_pending', setup, request_id: setup.request_id, receipt_id: setup.receipt_id,
        message: 'Setup purchased; no email was sent. Wait for it to finish, then call email without confirmNewDomain.' };
    }

    return this.withToolDeadline(options, options.idempotencyKey, async (signal, context) => {
      let fromAddress: string | undefined;
      if (options.from_domain) {
        context.phase = 'domain_lookup';
        const domainName = options.from_domain.trim().toLowerCase().replace(/\.$/, '');
        // An unavailable ownership read leaves the email quote to decide whether setup is needed.
        const owned = await this.listDomains({ signal }).catch((error) => {
          if (signal.aborted) throw error;
          return undefined;
        });
        if (signal.aborted) throw new OneShotError('Operation cancelled');
        const entry = owned?.domains.find(d => d.domain.toLowerCase() === domainName);
        // A new name reaches the setup quote without an email quote.
        if (owned && !entry) {
          context.phase = 'quote';
          return this.emailDomainSetup(domainName, options, undefined, signal);
        }
        fromAddress = options.from_mailbox
          ? `${options.from_mailbox}@${options.from_domain}`
          : entry?.default_from ?? `agent@${options.from_domain}`;
      }

      if (signal.aborted) throw new OneShotError('Operation cancelled');
      context.phase = 'quote';
      type SendQuote = { total_cost: string; quote_id: string; from_address?: string; domain?: string; service_fee?: number; warning?: string };
      let quote: SendQuote;
      try {
        quote = await this.tool<SendQuote>('email/quote', {
          ...(fromAddress ? { from_address: fromAddress } : {}),
          ...(options.to !== undefined ? { to_address: options.to } : {}),
          ...(options.subject !== undefined ? { subject: options.subject } : {}),
          ...(options.reply_to_email_id ? { reply_to_email_id: options.reply_to_email_id } : {}),
          body: options.body,
          maxCost: options.maxCost,
          signal,
        });
      } catch (error) {
        if (signal.aborted) throw error;
        const setup = await this.emailSetupFromRefusal(error, options, signal);
        if (setup) return setup;
        throw error;
      }

      if (signal.aborted) throw new OneShotError('Operation cancelled');
      this.log(`Email quote: $${quote.total_cost}`);

      // Enforce the cap locally even if the server did not check the header.
      this.assertWithinMaxCost(quote.total_cost, options.maxCost);

      context.phase = 'submission';
      return this.executeToolRequest<EmailResult>(
        '/v1/tools/email/send',
        this.emailSendPayload(options, fromAddress ?? quote.from_address, signal),
        quote.quote_id,
        context,
      );
    });
  }

  /**
   * A send never sets up a domain or an address: the email quote refuses with `no_sending_domain` or
   * `address_not_set_up` and names the setup. Route that to the setup quote, so the caller reviews its
   * price, rather than surfacing a bare error. Any other error is the caller's.
   */
  private async emailSetupFromRefusal(error: unknown, options: EmailToolOptions, signal?: AbortSignal): Promise<EmailResult | undefined> {
    if (!(error instanceof ToolError) || error.statusCode !== 400) return undefined;
    let body: { error?: string; message?: string; reason?: string; domain?: string; from_address?: string; requirements?: SetupRequirement[] };
    try { body = JSON.parse(error.responseBody); } catch { return undefined; }
    const requirements = Array.isArray(body.requirements) ? body.requirements : undefined;
    if (body.error === 'address_not_set_up' && body.domain && body.from_address) {
      const local = body.from_address.split('@')[0];
      try {
        return await this.emailDomainSetup(body.domain, options, [local], signal);
      } catch (quoteError) {
        // The address is already being added by an earlier purchase.
        if (quoteError instanceof ToolError && quoteError.statusCode === 409 && /addresses_already_set_up/.test(quoteError.responseBody)) {
          return { status: 'setup_pending', error: 'address_not_set_up', requirements,
            message: `${body.from_address} is being set up; no email was sent. Send again once it is active in listDomains().` };
        }
        throw quoteError;
      }
    }
    if (body.error !== 'no_sending_domain') return undefined;
    const domain = body.domain ?? options.from_domain?.trim().toLowerCase();
    if (body.reason === 'not_owned' && domain) return this.emailDomainSetup(domain, options, undefined, signal);
    const pending = body.reason === 'not_verified';
    return {
      status: pending ? 'setup_pending' : 'setup_required', error: 'no_sending_domain', requirements,
      message: body.message ?? 'This agent has no verified sending domain. Buy one with quoteDomain and buyDomain; no email was sent.',
    };
  }

  private async emailDomainSetup(domainName: string, options: EmailToolOptions, addresses?: string[], signal?: AbortSignal): Promise<EmailResult> {
    const named = addresses ?? (options.from_mailbox ? [options.from_mailbox] : undefined);
    const setup = await this.quoteDomain(domainName, { maxCost: options.maxCost, signal: signal ?? options.signal, ...(named ? { addresses: named } : {}) });
    const addingAddresses = setup.setup === 'domain_addresses';
    return {
      status: setup.purchasable ? 'confirmation_required' : 'setup_unavailable',
      cost: setup.total_cost,
      quote_id: setup.quote_id,
      setup,
      domain: { domain: domainName, status: 'quote_only', was_provisioned: false },
      message: !setup.purchasable
        ? 'This name cannot be purchased. Choose another name for account setup.'
        : addingAddresses
          ? 'This address is not on the domain yet. No purchase or email send has occurred. The owner or API caller must review setup.total_cost, then buy this exact quote at POST /v1/domains/buy (SDK: confirmNewDomain). Send separately once the address is active.'
          : 'No setup purchase or email send has occurred. The owner or API caller must review setup.total_cost and setup.billing, then buy this exact quote at POST /v1/domains/buy (SDK: confirmNewDomain). No email is included; send separately after verification.',
    };
  }

  /** Keep setup-only fields out of the paid send body. */
  private emailSendPayload(
    options: EmailToolOptions,
    resolvedFromAddress: string | undefined,
    signal: AbortSignal | undefined = options.signal,
  ): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      ...(resolvedFromAddress ? { from_address: resolvedFromAddress } : {}),
      ...(options.to !== undefined ? { to_address: options.to } : {}),
      ...(options.subject !== undefined ? { subject: options.subject } : {}),
      ...(options.reply_to_email_id ? { reply_to_email_id: options.reply_to_email_id } : {}),
      body: options.body,
      timeout: options.timeout,
      signal,
      onStatusUpdate: options.onStatusUpdate,
      wait: options.wait
    };

    if (options.from_name) {
      payload.from_name = options.from_name;
    }

    if (options.attachments?.length) {
      payload.attachments = options.attachments;
    }

    if (options.idempotencyKey) {
      // Only sends need idempotency; quoting has no side effects.
      payload.idempotencyKey = options.idempotencyKey;
    }

    if (options.onRequestCreated) {
      payload.onRequestCreated = options.onRequestCreated;
    }

    if (options.onAccepted) {
      payload.onAccepted = options.onAccepted;
    }

    if (options.approvalId) {
      // Releases a send the action policy held (see ApprovalRequiredError).
      payload.approvalId = options.approvalId;
    }

    // Confirmed sends skip quoting, so the send must also carry the cap.
    if (options.maxCost !== undefined) payload.maxCost = options.maxCost;
    return payload;
  }

  /** List the caller's domain pool with warmup and rotation metadata. */
  async listDomains(options?: { signal?: AbortSignal }): Promise<DomainPoolListResult> {
    const signal = options?.signal;
    if (signal?.aborted) throw new OneShotError('Operation cancelled');
    const headers = await (signal
      ? abortable(this.signedReadHeaders('read', undefined, { signal }), signal)
      : this.signedReadHeaders());
    if (signal?.aborted) throw new OneShotError('Operation cancelled');
    const fetchWork = this.fetchApi(`${this.baseUrl}/v1/tools/email/domains`, {
      headers,
      ...(signal ? { signal } : {}),
    });
    const response = await (signal ? abortable(fetchWork, signal) : fetchWork);
    if (!response.ok) {
      const text = await (signal ? abortable(response.text(), signal) : response.text());
      throw new ToolError('Failed to list domains', response.status, text, response.headers.get('retry-after'));
    }
    const jsonWork = response.json() as Promise<DomainPoolListResult>;
    return signal ? abortable(jsonWork, signal) : jsonWork;
  }

  /** Take a domain out of rotation without releasing it. */
  async pauseDomain(domain: string): Promise<DomainPoolStatusResult> {
    this.validate(domain, 'domain');
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/email/domains/${encodeURIComponent(domain)}/pause`, {
      method: 'POST',
      headers: await this.signedReadHeaders('write'),
    });
    if (!response.ok) {
      throw new ToolError('Failed to pause domain', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return response.json() as Promise<DomainPoolStatusResult>;
  }

  /** Put a paused domain back into rotation. */
  async resumeDomain(domain: string): Promise<DomainPoolStatusResult> {
    this.validate(domain, 'domain');
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/email/domains/${encodeURIComponent(domain)}/resume`, {
      method: 'POST',
      headers: await this.signedReadHeaders('write'),
    });
    if (!response.ok) {
      throw new ToolError('Failed to resume domain', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return response.json() as Promise<DomainPoolStatusResult>;
  }

  async research(options: ResearchToolOptions & { wait: false }): Promise<AsyncJobResult>;
  async research(options: ResearchToolOptions & { wait?: true }): Promise<ResearchResult>;
  async research(options: ResearchToolOptions): Promise<ResearchResult | AsyncJobResult>;
  async research(options: ResearchToolOptions): Promise<ResearchResult | AsyncJobResult> {
    this.validate(options.topic, 'topic');
    // Research runs 2-10 minutes; match the worker's depth duration unless the caller sets timeout.
    const defaultTimeout = options.depth === 'deep' ? 600 : 180;
    return this.tool('research', { ...options, timeout: options.timeout ?? defaultTimeout });
  }

  /** Simulate or forecast. Quotes and pays; wait: false returns a job handle instead of polling. */
  async predict<I extends PredictOptions>(input: I & { wait: false }): Promise<PredictPendingResult>;
  async predict<I extends PredictOptions>(input: I & { wait?: true }): Promise<PredictResultFor<I['model']>>;
  async predict<I extends PredictOptions>(input: I): Promise<PredictResultFor<I['model']> | PredictPendingResult>;
  async predict<I extends PredictOptions>(input: I): Promise<PredictResultFor<I['model']> | PredictPendingResult> {
    const { memo, valueTag, decisionContext, ...options } = input as PredictOptions & ToolOptions;
    return this.tool('predict', { ...options, timeout: options.timeout ?? 240 });
  }

  /**
   * Solve a constraint problem. The solution depends on the problem; wait: false returns a job handle instead.
   */
  async solve<I extends SolveOptions & { wait: false }>(input: I): Promise<SolvePendingResult>;
  async solve<I extends SolveOptions & { wait?: true }>(input: I): Promise<SolveResultFor<I['problem']>>;
  async solve<I extends SolveOptions>(input: I): Promise<SolveResultFor<I['problem']> | SolvePendingResult>;
  async solve<I extends SolveOptions>(input: I): Promise<SolveResultFor<I['problem']> | SolvePendingResult> {
    // Shared option objects and JavaScript callers may still supply receipt metadata.
    // Solve's strict request schema does not accept it, on either quote or paid requests.
    const { memo, valueTag, decisionContext, ...options } = input as SolveOptions & ToolOptions;
    return this.tool('solve', { ...options, timeout: options.timeout ?? 420 });
  }

  async personFind(options: PersonFindOptions & { wait?: true }): Promise<PersonFindResult>;
  async personFind(options: PersonFindOptions): Promise<PersonFindResult | AsyncJobResult>;
  async personFind(options: PersonFindOptions): Promise<PersonFindResult | AsyncJobResult> {
    const { includePhone, ...payload } = options;
    return this.tool('find/person', { ...payload, include_phone: includePhone, limit: options.limit ?? 25 });
  }

  /** At least one identity: name, email, phone or a profile URL under any of its names. */
  private requirePersonIdentity(options: PersonIdentity & { full_name?: string; first_name?: string; last_name?: string }): void {
    const hasName = options.name || options.full_name || (options.first_name && options.last_name);
    if (!hasName && !options.email && !options.phone && !options.profile_url && !options.linkedin_url && !options.social_media_url) {
      throw new ValidationError('At least one of name, email, phone, or profile_url is required', 'identifier');
    }
  }

  async personProfile(options: PersonProfileOptions & { wait?: true }): Promise<PersonProfileResult>;
  async personProfile(options: PersonProfileOptions): Promise<PersonProfileResult | AsyncJobResult>;
  async personProfile(options: PersonProfileOptions): Promise<PersonProfileResult | AsyncJobResult> {
    this.requirePersonIdentity(options);
    const { includePhone, ...payload } = options;
    return this.tool('lookup/person-profile', { ...payload, include_phone: includePhone });
  }

  async companyFind(options?: CompanyFindOptions & { wait?: true }): Promise<CompanyFindResult>;
  async companyFind(options?: CompanyFindOptions): Promise<CompanyFindResult | AsyncJobResult>;
  async companyFind(options: CompanyFindOptions = {}): Promise<CompanyFindResult | AsyncJobResult> {
    return this.tool('find/company', { ...options, limit: options.limit ?? 10 });
  }

  async companyProfile(options: CompanyProfileOptions & { wait?: true }): Promise<CompanyProfileResult>;
  async companyProfile(options: CompanyProfileOptions): Promise<CompanyProfileResult | AsyncJobResult>;
  async companyProfile(options: CompanyProfileOptions): Promise<CompanyProfileResult | AsyncJobResult> {
    if (!options.domain && !options.name && !options.linkedin_url && !options.ticker) {
      throw new ValidationError('At least one of domain, name, linkedin_url, or ticker is required', 'identifier');
    }
    return this.tool('lookup/company-profile', { ...options });
  }

  /**
   * Discover local businesses (restaurants, contractors, practices) by
   * category/keywords × location. Flat price per search, not per row.
   */
  async businessFind(options: BusinessFindOptions & { wait?: true }): Promise<BusinessFindResult>;
  async businessFind(options: BusinessFindOptions): Promise<BusinessFindResult | AsyncJobResult>;
  async businessFind(options: BusinessFindOptions): Promise<BusinessFindResult | AsyncJobResult> {
    if (!options.location || options.location.length === 0) {
      throw new ValidationError('location is required (e.g. ["Austin, TX"])', 'location');
    }
    if (!(options.category && options.category.length) && !(options.keywords && options.keywords.length)) {
      throw new ValidationError('At least one of category or keywords is required', 'category');
    }
    return this.tool('find/business', { ...options, limit: options.limit ?? 100 });
  }

  /**
   * Resolve a business name + one locating field to its domain, phone,
   * category and operating status. A miss resolves with `found: false`
   * (a completed job), never a rejection.
   */
  async businessResolve(options: BusinessResolveOptions & { wait?: true }): Promise<BusinessResolveResult>;
  async businessResolve(options: BusinessResolveOptions): Promise<BusinessResolveResult | AsyncJobResult>;
  async businessResolve(options: BusinessResolveOptions): Promise<BusinessResolveResult | AsyncJobResult> {
    this.validate(options.name, 'name');
    if (!options.address && !options.city && !options.postal_code && !options.phone) {
      throw new ValidationError('name plus at least one of address, city, postal_code, or phone is required', 'address');
    }
    return this.tool('resolve/business', { ...options });
  }

  /**
   * Federal contract opportunities (SAM.gov) by NAICS code - Sources Sought
   * and Presolicitation notices with the contracting officer's published
   * contact. Flat price per search; zero notices is a completed result.
   * `data_as_of` on the result is the snapshot behind the rows (SAM.gov's
   * daily extract publish time, or "now" when the live API served).
   */
  async recordSolicitationsFind(options: RecordSolicitationsFindOptions): Promise<RecordSolicitationsFindResult> {
    if (!options.naics || options.naics.length === 0) {
      throw new ValidationError('naics is required (one or more 6-digit codes, e.g. ["541511"])', 'naics');
    }
    const bad = options.naics.find(c => !/^\d{6}$/.test(String(c)));
    if (bad !== undefined) {
      throw new ValidationError(`NAICS codes are 6 digits (got ${JSON.stringify(bad)})`, 'naics');
    }
    return this.tool('find/record-solicitations', {
      ...options,
      notice_types: options.notice_types ?? ['r', 'p'],
      limit: options.limit ?? 100,
    });
  }

  async personEmail(options: PersonEmailOptions): Promise<PersonEmailResult> {
    this.requirePersonIdentity(options);
    return this.tool('lookup/person-email', { ...options });
  }

  async personEmailStatus(options: PersonEmailStatusOptions): Promise<PersonEmailStatusResult> {
    this.validate(options.email, 'email');
    return this.tool('lookup/person-email-status', { ...options });
  }

  async personDossier(options: PersonDossierOptions & { wait?: true }): Promise<PersonDossierResult>;
  async personDossier(options: PersonDossierOptions): Promise<PersonDossierResult | AsyncJobResult>;
  async personDossier(options: PersonDossierOptions): Promise<PersonDossierResult | AsyncJobResult> {
    this.requirePersonIdentity(options);
    const { includePhone, ...payload } = options;
    // The dossier takes 2 to 5 minutes; the generic 120 second poll gives up on a normal run.
    return this.tool('lookup/person-dossier', { ...payload, include_phone: includePhone, timeout: options.timeout ?? 300 });
  }

  async personSocialAccounts(options: PersonSocialAccountsOptions): Promise<PersonSocialAccountsResult> {
    this.requirePersonIdentity(options);
    return this.tool('lookup/person-social-accounts', { ...options });
  }

  async personArticles(options: PersonArticlesOptions): Promise<PersonArticlesResult> {
    this.validate(options.name, 'name');
    this.validate(options.company, 'company');
    return this.tool('lookup/person-articles', { ...options });
  }

  async personPosts(options: PersonPostsOptions): Promise<PersonPostsResult> {
    this.requirePersonIdentity(options);
    return this.tool('lookup/person-posts', { ...options });
  }

  async personInterests(options: PersonInterestsOptions): Promise<PersonInterestsResult> {
    this.requirePersonIdentity(options);
    return this.tool('lookup/person-interests', { ...options });
  }

  async personFollowers(options: PersonFollowersOptions): Promise<PersonFollowersResult> {
    this.requirePersonIdentity(options);
    return this.tool('lookup/person-followers', { ...options });
  }

  async inboxList(options: InboxListOptions = {}): Promise<InboxListResult> {
    if (options.cursor !== undefined && typeof options.cursor !== 'string') {
      throw new ValidationError('cursor must be a string', 'cursor');
    }
    const qs = this.buildQuery({
      since: options.since || undefined,
      limit: options.limit || undefined,
      include_body: options.include_body ? 'true' : undefined,
      cursor: options.cursor,
    });
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/inbox${qs ? `?${qs}` : ''}`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to list inbox', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return markUntrusted(await response.json(), 'inbox_list') as InboxListResult;
  }

  private inboxId(value: string, field: string): string {
    this.validate(value, field);
    if (typeof value !== 'string' || value === '.' || value === '..') {
      throw new ValidationError(`Invalid ${field}`, field);
    }
    return encodeURIComponent(value);
  }

  async inboxGet(emailId: string): Promise<InboxEmail> {
    const id = this.inboxId(emailId, 'emailId');

    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/inbox/${id}`, {
      headers: await this.signedReadHeaders()
    });

    if (response.status === 404) {
      throw new ToolError('Email not found', 404, 'Email not found');
    }
    if (!response.ok) {
      throw new ToolError('Failed to get email', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return markUntrusted(await response.json(), 'inbox_get') as InboxEmail;
  }

  async commerceBuy(options: CommerceBuyOptions & { wait: false }): Promise<AsyncJobResult>;
  async commerceBuy(options: CommerceBuyOptions & { wait?: true }): Promise<CommerceBuyResult>;
  async commerceBuy(options: CommerceBuyOptions): Promise<CommerceBuyResult | AsyncJobResult>;
  async commerceBuy(options: CommerceBuyOptions): Promise<CommerceBuyResult | AsyncJobResult> {
    this.validate(options.product_url, 'product_url');
    this.validate(options.shipping_address, 'shipping_address');
    this.validate(options.shipping_address?.phone, 'shipping_address.phone');

    const payload = {
      product_url: options.product_url,
      shipping_address: options.shipping_address,
      quantity: options.quantity ?? 1,
      variant_id: options.variant_id
    };

    // Commerce quotes can take up to 90s due to Rye API polling
    return this.submitQuotedJob<CommerceQuote, CommerceBuyResult>(options, {
      endpoint: '/v1/tools/commerce/buy',
      payload,
      extraHeaders: this.idempotencyHeader(options.idempotencyKey),
      probeKeyedReplay: true,
      quoteTimeoutMs: 120000,
      execTimeoutMs: 60000,
      pollTimeoutSec: 180,
      failureMessage: 'Commerce buy failed',
      logLabel: 'Order submitted',
      totalOf: (ctx) => ctx.total,
      onQuote: (ctx) => this.log(`Commerce quote: $${ctx.total} for "${ctx.product_title}"`),
    });
  }

  async productFind(options: ProductFindOptions): Promise<ProductFindResult> {
    this.validate(options.query, 'query');
    return this.tool('find/product', { ...options, limit: options.limit ?? 10 });
  }

  async webSearch(options: WebSearchOptions): Promise<WebSearchResult> {
    this.validate(options.query, 'query');
    return this.tool('search', { ...options, max_results: options.max_results ?? 5 });
  }

  async webRead(options: WebReadOptions): Promise<WebReadResult> {
    this.validate(options.url, 'url');
    return this.tool('web-read', { ...options });
  }

  /**
   * Make an autonomous voice call
   *
   * @example
   * ```typescript
   * const result = await agent.voice({
   *   objective: 'Call the restaurant to make a reservation for 2 at 7pm',
   *   target_number: '+14155551234',
   *   caller_persona: 'A polite assistant making a reservation'
   * });
   * console.log(result.transcript);
   * ```
   */
  async voice(options: VoiceCallOptions): Promise<VoiceCallResult> {
    this.validate(options.objective, 'objective');
    this.validate(options.target_number, 'target_number');

    if (Array.isArray(options.target_number) && options.target_number.length === 0) {
      throw new ValidationError('target_number array cannot be empty', 'target_number');
    }

    if (options.objective.length < 10) {
      throw new ValidationError('Objective must be at least 10 characters', 'objective');
    }

    if (options.max_duration_minutes !== undefined && (options.max_duration_minutes < 1 || options.max_duration_minutes > 30)) {
      throw new ValidationError('max_duration_minutes must be between 1 and 30', 'max_duration_minutes');
    }

    // Read once: the caller may change options while the call is being paid for.
    const holdMinutes = options.max_hold_minutes;
    if (holdMinutes !== undefined && !(Number.isInteger(holdMinutes) && holdMinutes >= 0 && holdMinutes <= 60)) {
      throw new ValidationError('max_hold_minutes must be a whole number between 0 and 60', 'max_hold_minutes');
    }

    const payload: Record<string, unknown> = {
      objective: options.objective,
      target_number: options.target_number,
    };

    if (options.recipient_timezone !== undefined) payload.recipient_timezone = options.recipient_timezone;
    if (options.voiceProfile !== undefined && options.voice_profile !== undefined && options.voiceProfile !== options.voice_profile) {
      throw new ValidationError('voiceProfile and voice_profile must agree', 'voiceProfile');
    }
    if (options.voiceProfile !== undefined || options.voice_profile !== undefined) payload.voice_profile = options.voiceProfile ?? options.voice_profile;
    if (options.caller_persona) payload.caller_persona = options.caller_persona;
    if (options.voice !== undefined) payload.voice = options.voice;
    if (options.caller_name) payload.caller_name = options.caller_name;
    if (options.context) payload.context = options.context;
    if (options.max_duration_minutes) payload.max_duration_minutes = options.max_duration_minutes;
    if (holdMinutes) payload.max_hold_minutes = holdMinutes;
    if (options.consent) payload.consent = options.consent;

    const result = await this.submitQuotedJob<VoiceQuote, VoiceCallResult>(options, {
      endpoint: '/v1/tools/voice/call',
      payload,
      extraHeaders: this.idempotencyHeader(options.idempotencyKey),
      // Wait for the longest the call may run, hold included, plus two minutes to dial and settle.
      pollTimeoutSec: ((options.max_duration_minutes ?? 10) + (holdMinutes ?? 0)) * 60 + 120,
      failureMessage: 'Voice call initiation failed',
      logLabel: 'Call initiated',
      totalOf: (ctx) => ctx.total,
      onQuote: (ctx) => this.log(`Voice quote: $${ctx.total} for ${ctx.estimated_duration_minutes}min call`),
      on400: async (resp) => {
        const errorData = await resp.json() as { error: string; message: string; categories?: string[]; blocked_number?: string };
        if (errorData.error === 'content_blocked') {
          throw new ContentBlockedError(errorData.message, errorData.categories || []);
        }
        if (errorData.error === 'emergency_number_blocked') {
          throw new EmergencyNumberError(errorData.message, errorData.blocked_number || '');
        }
        throw new ValidationError(errorData.message || 'Invalid request', 'request');
      },
    });

    return markUntrusted(result, 'voice');
  }

  /**
   * Send an SMS message
   *
   * @example
   * ```typescript
   * const result = await agent.sms({
   *   message: 'Your order has shipped!',
   *   to_number: '+14155551234'
   * });
   * console.log(result.status);
   * ```
   */
  async sms(options: SmsOptions & { wait: false }): Promise<AsyncJobResult>;
  async sms(options: SmsOptions & { wait?: true }): Promise<SmsSendResult>;
  async sms(options: SmsOptions): Promise<SmsSendResult | AsyncJobResult>;
  async sms(options: SmsOptions): Promise<SmsSendResult | AsyncJobResult> {
    this.validate(options.message, 'message');
    this.validate(options.to_number, 'to_number');

    if (Array.isArray(options.to_number) && options.to_number.length === 0) {
      throw new ValidationError('to_number array cannot be empty', 'to_number');
    }

    if (options.message.length < 1) {
      throw new ValidationError('Message is required', 'message');
    }

    if (options.message.length > 1600) {
      throw new ValidationError('Message must be 1600 characters or less', 'message');
    }

    const recipientCount = Array.isArray(options.to_number) ? options.to_number.length : 1;
    if (recipientCount > 10) {
      throw new ValidationError('Maximum 10 recipients allowed', 'to_number');
    }

    const payload: Record<string, unknown> = {
      message: options.message,
      to_number: options.to_number,
    };
    if (options.recipient_timezone !== undefined) payload.recipient_timezone = options.recipient_timezone;

    // SMS uses quote-to-pay flow (402 -> payment -> 202)
    const { execResp: sendResp } = await this.runQuoteToPay<SmsQuote>({
      endpoint: '/v1/tools/sms/send',
      payload,
      extraHeaders: this.idempotencyHeader(options.idempotencyKey),
      signal: options.signal,
      maxCost: options.maxCost,
      approvalId: options.approvalId,
      expectMsg: 'Expected 402 for quote',
      totalOf: (ctx) => ctx.total,
      onQuote: (ctx) => this.log(`SMS quote: $${ctx.total} for ${ctx.segment_count} segment(s) to ${recipientCount} recipient(s)`),
      on400: async (resp) => {
        const errorData = await resp.json() as { error: string; message: string; categories?: string[]; blocked_number?: string };
        if (errorData.error === 'content_blocked') {
          throw new ContentBlockedError(errorData.message, errorData.categories || []);
        }
        if (errorData.error === 'emergency_number_blocked') {
          throw new EmergencyNumberError(errorData.message, errorData.blocked_number || '');
        }
        throw new ValidationError(errorData.message || 'Invalid request', 'request');
      },
    });

    if (sendResp.status !== 202) {
      await this.failFromResponse('SMS send failed', sendResp);
    }

    const result = await sendResp.json() as AsyncJobResult;
    this.log(`SMS queued: ${result.request_id}`);

    if (options.wait !== false && result.request_id) {
      return this.pollJob(result.request_id, options.timeout ?? 60, options.signal, options.onStatusUpdate, undefined, '', result.receipt_id);
    }
    return result;
  }

  /**
   * Build a website
   *
   * @example
   * ```typescript
   * const result = await agent.build({
   *   type: 'saas',
   *   product: {
   *     name: 'Acme Analytics',
   *     description: 'Real-time analytics for modern teams'
   *   },
   *   lead_capture: { enabled: true }
   * });
   * console.log(result.url);
   * ```
   */
  async build(options: BuildOptions & { wait: false }): Promise<AsyncJobResult>;
  async build(options: BuildOptions & { wait?: true }): Promise<BuildResult>;
  async build(options: BuildOptions): Promise<BuildResult | AsyncJobResult>;
  async build(options: BuildOptions): Promise<BuildResult | AsyncJobResult> {
    this.validate(options.product, 'product');
    this.validate(options.product?.name, 'product.name');
    this.validate(options.product?.description, 'product.description');

    if (options.product.description.length < 10) {
      throw new ValidationError('Product description must be at least 10 characters', 'product.description');
    }

    const payload: Record<string, unknown> = {
      type: options.build_id ? options.type : options.type ?? 'saas',
      product: options.product,
    };

    if (options.source_url) payload.source_url = options.source_url;
    if (options.sections) payload.sections = options.sections;
    if (options.pages?.length) payload.pages = options.pages;
    if (options.lead_capture) payload.lead_capture = options.lead_capture;
    if (options.brand) payload.brand = options.brand;
    if (options.images) payload.images = options.images;
    if (options.domain) payload.domain = options.domain;
    if (options.build_id) payload.build_id = options.build_id;

    return this.submitBuild(payload, options);
  }

  /**
   * Apply natural-language changes to one of your builds. The site's existing
   * code is edited (not regenerated) and redeployed to the same URL.
   *
   * @example
   * ```typescript
   * const result = await agent.refineBuild({
   *   build_id: previous.request_id,
   *   changes: 'Make the hero darker and add an FAQ page at /faq',
   * });
   * ```
   */
  async refineBuild(options: RefineBuildOptions & { wait: false }): Promise<AsyncJobResult>;
  async refineBuild(options: RefineBuildOptions & { wait?: true }): Promise<BuildResult>;
  async refineBuild(options: RefineBuildOptions): Promise<BuildResult | AsyncJobResult>;
  async refineBuild(options: RefineBuildOptions): Promise<BuildResult | AsyncJobResult> {
    this.validate(options.build_id, 'build_id');
    this.validate(options.changes, 'changes');
    return this.submitBuild({ build_id: options.build_id, changes: options.changes }, options);
  }

  private async submitBuild(payload: Record<string, unknown>, options: ToolOptions): Promise<BuildResult | AsyncJobResult> {
    return this.submitQuotedJob<BuildQuote, BuildResult>(options, {
      endpoint: '/v1/tools/build',
      payload,
      // Build analysis can be slow server-side; bound the quote leg client-side.
      quoteTimeoutMs: 120000,
      pollTimeoutSec: 600,
      failureMessage: 'Build initiation failed',
      logLabel: 'Build initiated',
      totalOf: (ctx) => ctx.pricing.total,
      onQuote: (ctx) => {
        this.log(`Build quote: $${ctx.pricing.total} for "${ctx.product_name}"`);
        if (!ctx.is_refine) this.log(`Type: ${ctx.type}, Sections: ${ctx.analysis.estimated_sections}`);
      },
      on400: async (resp) => {
        const errorData = await resp.json() as { error: string; message: string; details?: unknown };
        throw new ValidationError(errorData.message || 'Invalid request', 'request');
      },
    });
  }

  /**
   * Automate a browser task using natural language
   *
   * @example
   * ```typescript
   * const result = await agent.browser({
   *   task: 'Go to CoinGecko and find the current price of Bitcoin',
   *   start_url: 'https://www.coingecko.com',
   * });
   * console.log(result.output);
   * ```
   */
  async browser(options: BrowserTaskOptions): Promise<BrowserResult> {
    this.validate(options.task, 'task');

    if (options.task.length < 10) {
      throw new ValidationError('Task must be at least 10 characters', 'task');
    }

    if (options.max_steps !== undefined && (!Number.isInteger(options.max_steps) || options.max_steps < 25 || options.max_steps > 100)) {
      throw new ValidationError('max_steps must be between 25 and 100', 'max_steps');
    }
    if (options.max_wait_minutes !== undefined && (!Number.isInteger(options.max_wait_minutes) || options.max_wait_minutes < 5 || options.max_wait_minutes > 120)) {
      throw new ValidationError('max_wait_minutes must be between 5 and 120', 'max_wait_minutes');
    }

    const payload: Record<string, unknown> = {
      task: options.task,
    };

    if (options.output_schema) payload.output_schema = options.output_schema;
    if (options.start_url) payload.start_url = options.start_url;
    if (options.allowed_domains) payload.allowed_domains = options.allowed_domains;
    if (options.session_id) payload.session_id = options.session_id;
    if (options.profile_id) payload.profile_id = options.profile_id;
    if (options.max_steps) payload.max_steps = options.max_steps;
    if (options.max_wait_minutes !== undefined) payload.max_wait_minutes = options.max_wait_minutes;

    const result = await this.submitQuotedJob<BrowserQuote, BrowserResult>(options, {
      endpoint: '/v1/tools/browser',
      payload,
      extraHeaders: this.idempotencyHeader(options.idempotencyKey),
      probeKeyedReplay: true,
      // Browser analysis can be slow server-side; bound the quote leg client-side.
      quoteTimeoutMs: 120000,
      // The task may run for max_wait_minutes; the poll allows two more for the result to be saved.
      pollTimeoutSec: (options.max_wait_minutes ?? 30) * 60 + 120,
      failureMessage: 'Browser task initiation failed',
      logLabel: 'Browser task initiated',
      totalOf: (ctx) => ctx.estimated_cost,
      onQuote: (ctx) => this.log(`Browser quote: $${ctx.estimated_cost} for ~${ctx.estimated_steps} steps`),
      on400: async (resp) => {
        const errorData = await resp.json() as { error: string; message: string };
        throw new ValidationError(errorData.message || 'Invalid request', 'request');
      },
    });

    return markUntrusted(result, 'browser');
  }

  /**
   * Create a persistent browser profile for reusing cookies/localStorage across sessions
   *
   * @example
   * ```typescript
   * const profile = await agent.createBrowserProfile('linkedin-session');
   * console.log(profile.id); // Use this in browser({ profile_id: ... })
   * ```
   */
  async createBrowserProfile(name: string, options: BrowserProfileCreateOptions = {}): Promise<BrowserProfile> {
    this.validate(name, 'name');
    if (options.cookies !== undefined && options.storage_state !== undefined) throw new ValidationError('Provide cookies or storage_state, not both', 'options');

    const signal = AbortSignal.timeout(150_000);
    const signed = await abortable(this.signedReadHeaders('read', undefined, { signal }), signal);
    signal.throwIfAborted();
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/browser/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...signed },
      body: JSON.stringify({ name, ...options }),
      signal,
    });

    if (!response.ok) {
      throw new ToolError('Failed to create browser profile', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return response.json() as Promise<BrowserProfile>;
  }

  /**
   * Open a profile login session. Hand the returned `setup_url` to the person whose account it is: it opens
   * once and expires after 10 minutes. They sign in and press Done on the page; poll `getBrowserProfileSetup`
   * until `completed_at` is set. `live_url` is deprecated and removed in the next release.
   */
  async startBrowserProfileSetup(profileId: string, startUrl: string): Promise<BrowserProfileSetup> {
    return this.browserProfileSetup(profileId, 'start', { start_url: startUrl });
  }

  /**
   * Mint a fresh single-use `setup_url` for the profile's open setup; the earlier link stops working. With no
   * open setup, pass `startUrl` to start one; without it the call fails with 409 `no_setup`.
   */
  async createBrowserProfileSetupLink(profileId: string, startUrl?: string): Promise<BrowserProfileSetup> {
    return this.browserProfileSetup(profileId, 'link', startUrl ? { start_url: startUrl } : {});
  }

  /** Setup status. `completed_at` is set once the person pressed Done on the page; it mints no link. */
  async getBrowserProfileSetup(profileId: string): Promise<BrowserProfileSetup> {
    return this.browserProfileSetup(profileId, 'status');
  }

  /** Call after login and 2FA. Saves state and inspects cookies before site navigation. */
  async finishBrowserProfileSetup(profileId: string): Promise<BrowserProfileSetup> {
    return this.browserProfileSetup(profileId, 'finish');
  }

  private async browserProfileSetup(profileId: string, action: string, body: Record<string, unknown> = {}): Promise<BrowserProfileSetup> {
    this.validate(profileId, 'profileId');
    const signal = AbortSignal.timeout(150_000);
    const signed = await abortable(this.signedReadHeaders('read', undefined, { signal }), signal);
    signal.throwIfAborted();
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/browser/profiles/${encodeURIComponent(profileId)}/setup/${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...signed },
      body: JSON.stringify(body), signal,
    });
    if (!response.ok) throw new ToolError('Browser profile setup failed', response.status, '', response.headers.get('retry-after'));
    return response.json() as Promise<BrowserProfileSetup>;
  }

  /**
   * List all browser profiles
   *
   * @example
   * ```typescript
   * const profiles = await agent.listBrowserProfiles();
   * for (const p of profiles) {
   *   console.log(`${p.name} (${p.id})`);
   * }
   * ```
   */
  async listBrowserProfiles(): Promise<BrowserProfile[]> {
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/browser/profiles`, {
      headers: await this.signedReadHeaders(),
    });

    if (!response.ok) {
      throw new ToolError('Failed to list browser profiles', response.status, await response.text(), response.headers.get('retry-after'));
    }
    const data = await response.json() as { profiles: BrowserProfile[] };
    return data.profiles;
  }

  /**
   * Delete a browser profile
   *
   * @example
   * ```typescript
   * await agent.deleteBrowserProfile('profile-id-here');
   * ```
   */
  async deleteBrowserProfile(profileId: string): Promise<void> {
    this.validate(profileId, 'profileId');
    if (
      typeof profileId !== 'string' || /[\s/?#\\\p{Cc}\p{Cs}]/u.test(profileId) ||
      /%(?:25)*(?:[01][0-9a-f]|2f|5c|3f|23|7f)/i.test(profileId) ||
      /^(?:\.|%(?:25)*2e){1,2}$/i.test(profileId)
    ) {
      throw new ValidationError('Invalid browser profile ID', 'profileId');
    }

    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/browser/profiles/${encodeURIComponent(profileId)}`, {
      method: 'DELETE',
      headers: await this.signedReadHeaders(),
    });

    if (!response.ok) {
      throw new ToolError('Failed to delete browser profile', response.status, await response.text(), response.headers.get('retry-after'));
    }
  }


  private async linkedinFree<T>(method: 'GET' | 'POST' | 'DELETE', path: string, opts: { body?: unknown; query?: Record<string, string | undefined>; scope?: string; what: string }): Promise<T> {
    const url = new URL(`${this.baseUrl}/v1/tools/linkedin${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, v);
    const signal = AbortSignal.timeout(60_000);
    const signed = await abortable(this.signedReadHeaders(opts.scope ?? 'read', undefined, { signal }), signal);
    signal.throwIfAborted();
    const response = await this.fetchApi(url.toString(), {
      method,
      headers: { 'Content-Type': 'application/json', ...signed },
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
      signal,
    });
    if (!response.ok) {
      const body = await response.text();
      let code: unknown;
      try { code = JSON.parse(body)?.error; } catch { /* Non-JSON upstream error. */ }
      if (response.status === 409 && code === 'connect_required') throw new LinkedInConnectRequiredError(body);
      throw new ToolError(`LinkedIn ${opts.what} failed`, response.status, body, response.headers.get('retry-after'));
    }
    return markUntrusted(await response.json(), `/v1/tools/linkedin${path}`, method) as T;
  }

  /**
   * Create a hosted LinkedIn login link. Show `url` to the human once; it
   * expires in 30 minutes and must be opened top-level (never in an iframe).
   * Poll `getLinkedInConnection(intent_id)` until `completed`.
   */
  async linkedinConnect(options: LinkedInConnectOptions): Promise<LinkedInConnectIntentIssued> {
    if (!Array.isArray(options.requestedActions) || options.requestedActions.length === 0) {
      throw new ValidationError('requestedActions must list at least one action (read, reply, view_profile, react)', 'requestedActions');
    }
    return this.linkedinFree('POST', '/connect', {
      scope: 'write', what: 'connect',
      body: { requested_actions: options.requestedActions, success_redirect_url: options.successRedirectUrl, failure_redirect_url: options.failureRedirectUrl },
    });
  }

  async getLinkedInConnection(intentId: string): Promise<LinkedInConnectIntent> {
    this.validate(intentId, 'intentId');
    return this.linkedinFree('GET', `/connect/${encodeURIComponent(intentId)}`, { what: 'connection status' });
  }

  async listLinkedInAccounts(options: { includeRevoked?: boolean } = {}): Promise<{ accounts: LinkedInAccount[] }> {
    return this.linkedinFree('GET', '/accounts', { what: 'accounts', query: { include_revoked: options.includeRevoked ? 'true' : undefined } });
  }

  async getLinkedInAccount(accountId: string): Promise<LinkedInAccount> {
    this.validate(accountId, 'accountId');
    return this.linkedinFree('GET', `/accounts/${encodeURIComponent(accountId)}`, { what: 'account' });
  }

  /** Reconnect an existing account (preserves ownership and history; replaces the grant after fresh hosted authentication). */
  async reconnectLinkedInAccount(accountId: string, options: LinkedInReconnectOptions = {}): Promise<LinkedInConnectIntentIssued> {
    this.validate(accountId, 'accountId');
    return this.linkedinFree('POST', `/accounts/${encodeURIComponent(accountId)}/reconnect`, {
      scope: 'write', what: 'reconnect',
      body: { requested_actions: options.requestedActions, success_redirect_url: options.successRedirectUrl, failure_redirect_url: options.failureRedirectUrl },
    });
  }

  /** End the grant, cancel queued writes, delete the upstream connection. */
  async revokeLinkedInAccount(accountId: string): Promise<LinkedInRevokeResult> {
    this.validate(accountId, 'accountId');
    return this.linkedinFree('DELETE', `/accounts/${encodeURIComponent(accountId)}`, { scope: 'write', what: 'revoke' });
  }

  async getLinkedInSync(accountId: string): Promise<LinkedInSyncStatus> {
    this.validate(accountId, 'accountId');
    return this.linkedinFree('GET', `/accounts/${encodeURIComponent(accountId)}/sync`, { what: 'sync status' });
  }

  async linkedinConversations(options: LinkedInConversationsOptions): Promise<LinkedInConversationsPage> {
    this.validate(options.accountId, 'accountId');
    return this.linkedinFree('GET', `/accounts/${encodeURIComponent(options.accountId)}/conversations`, {
      what: 'conversations',
      query: { cursor: options.cursor, limit: options.limit?.toString(), since: options.since, unread: options.unread ? 'true' : undefined, archived: options.archived ? 'true' : undefined },
    });
  }

  async linkedinMessages(options: LinkedInMessagesOptions): Promise<LinkedInMessagesPage> {
    this.validate(options.accountId, 'accountId');
    return this.linkedinFree('GET', `/accounts/${encodeURIComponent(options.accountId)}/messages`, {
      what: 'messages',
      query: {
        conversation_id: options.conversationId, direction: options.direction, since: options.since, changed_since: options.changedSince,
        cursor: options.cursor, limit: options.limit?.toString(), include_deleted: options.includeDeleted ? 'true' : undefined,
      },
    });
  }

  /**
   * One bounded, paid history-sync run (up to maxPages × 250 messages). A
   * run that hits the bound is paused with a cursor; the next `continue`
   * call resumes it. Check `coverage.complete` before buying another run.
   */
  async linkedinSync(options: LinkedInSyncOptions): Promise<LinkedInSyncRunResult> {
    this.validate(options.accountId, 'accountId');
    const { accountId, mode, maxPages, ...rest } = options;
    if (maxPages !== undefined && (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 10)) {
      throw new ValidationError('maxPages must be an integer between 1 and 10', 'maxPages');
    }
    return this.tool('linkedin/sync', { ...rest, account_id: accountId, ...(mode ? { mode } : {}), ...(maxPages !== undefined ? { max_pages: maxPages } : {}), timeout: options.timeout ?? 600 });
  }

  /** Send an invitation through the connected account (default cap: 25/day). */
  async linkedinInvite(options: LinkedInInviteOptions): Promise<LinkedInInviteResult> {
    this.validate(options.accountId, 'accountId');
    this.validate(options.profile, 'profile');
    const { accountId, profile, note, ...rest } = options;
    return this.tool('linkedin/invite', { ...rest, account_id: accountId, profile, ...(note !== undefined ? { note } : {}), timeout: options.timeout ?? 180 });
  }

  /** Withdraw a tracked invitation; does not remove an established connection. */
  async linkedinWithdrawInvitation(options: LinkedInWithdrawInvitationOptions): Promise<LinkedInWithdrawInvitationResult> {
    this.validate(options.accountId, 'accountId');
    this.validate(options.invitationId, 'invitationId');
    const { accountId, invitationId, ...rest } = options;
    return this.tool('linkedin/invite/withdraw', { ...rest, account_id: accountId, invitation_id: invitationId, timeout: options.timeout ?? 180 });
  }

  /** Send a reply in an existing conversation through the connected account. Paced; per-account daily cap. */
  async linkedinReply(options: LinkedInReplyOptions): Promise<LinkedInWriteResult> {
    this.validate(options.accountId, 'accountId');
    this.validate(options.conversationId, 'conversationId');
    this.validate(options.text, 'text');
    const { accountId, conversationId, text, ...rest } = options;
    return this.tool('linkedin/reply', { ...rest, account_id: accountId, conversation_id: conversationId, text, timeout: options.timeout ?? 180 });
  }

  /**
   * Message a first-degree connection: into the 1:1 conversation the account
   * already has with them, or a new one. Use it once an invitation is accepted,
   * or for a connection the account has never messaged. Needs the `reply`
   * grant; shares the reply daily cap and pacing. A failed send carries an
   * error code: `recipient_not_connected` means invite them first, not give
   * up.
   */
  async linkedinMessage(options: LinkedInMessageOptions): Promise<LinkedInMessageResult> {
    this.validate(options.accountId, 'accountId');
    this.validate(options.profile, 'profile');
    this.validate(options.text, 'text');
    const { accountId, profile, text, ...rest } = options;
    return this.tool('linkedin/message', { ...rest, account_id: accountId, profile, text, timeout: options.timeout ?? 180 });
  }

  /** One invitation sent through linkedinInvite: `accepted` (with `accepted_at`) as soon as the person is a connection. Free. */
  async linkedinInvitation(options: LinkedInInvitationOptions): Promise<LinkedInInvitation> {
    this.validate(options.accountId, 'accountId');
    this.validate(options.invitationId, 'invitationId');
    return this.linkedinFree('GET', `/accounts/${encodeURIComponent(options.accountId)}/invitations/${encodeURIComponent(options.invitationId)}`, { what: 'invitation' });
  }

  /** Invitations sent through linkedinInvite, most recently changed first. Poll with `changedSince`. Free. */
  async linkedinInvitations(options: LinkedInInvitationsOptions): Promise<{ invitations: LinkedInInvitation[] }> {
    this.validate(options.accountId, 'accountId');
    return this.linkedinFree('GET', `/accounts/${encodeURIComponent(options.accountId)}/invitations`, {
      what: 'invitations',
      query: { status: options.status, changed_since: options.changedSince, limit: options.limit?.toString() },
    });
  }

  /** View a profile through the connected account. `notify: true` is visible to the target and cannot be undone. */
  async linkedinViewProfile(options: LinkedInViewProfileOptions): Promise<LinkedInProfileViewResult> {
    this.validate(options.accountId, 'accountId');
    this.validate(options.identifier, 'identifier');
    const { accountId, identifier, notify, sections, ...rest } = options;
    const body: Record<string, unknown> = { ...rest, account_id: accountId, identifier, notify: !!notify, timeout: options.timeout ?? 180 };
    if (sections?.length) body.sections = sections;
    const result = await this.tool('linkedin/profile-view', body) as LinkedInProfileViewResult;
    // The server leaves both fields out when the section was not requested; surface that as null.
    if (result?.profile) {
      result.profile.experience = result.profile.experience ?? null;
      result.profile.experience_complete = result.profile.experience_complete ?? null;
    }
    return result;
  }

  /** React to a post through the connected account. */
  async linkedinReact(options: LinkedInReactOptions): Promise<LinkedInWriteResult> {
    this.validate(options.accountId, 'accountId');
    this.validate(options.postId, 'postId');
    const { accountId, postId, reactionType, ...rest } = options;
    return this.tool('linkedin/react', { ...rest, account_id: accountId, post_id: postId, reaction_type: reactionType ?? 'like', timeout: options.timeout ?? 180 });
  }

  /**
   * Update an existing website build
   *
   * @example
   * ```typescript
   * const result = await agent.updateBuild({
   *   build_id: 'existing-build-uuid',
   *   product: {
   *     name: 'Acme Analytics v2',
   *     description: 'Updated: Real-time analytics with new AI features'
   *   }
   * });
   * console.log(result.url);
   * ```
   */
  async updateBuild(options: UpdateBuildOptions & { wait: false }): Promise<AsyncJobResult>;
  async updateBuild(options: UpdateBuildOptions & { wait?: true }): Promise<BuildResult>;
  async updateBuild(options: UpdateBuildOptions): Promise<BuildResult | AsyncJobResult>;
  async updateBuild(options: UpdateBuildOptions): Promise<BuildResult | AsyncJobResult> {
    this.validate(options.build_id, 'build_id');
    return this.build({
      ...options,
      build_id: options.build_id
    });
  }

  /**
   * List inbound SMS messages
   *
   * @example
   * ```typescript
   * const inbox = await agent.smsInboxList({ limit: 10 });
   * for (const msg of inbox.messages) {
   *   console.log(`From ${msg.from}: ${msg.body}`);
   * }
   * ```
   */
  async smsInboxList(options: SmsInboxOptions = {}): Promise<SmsInboxResult> {
    if (options.cursor !== undefined && typeof options.cursor !== 'string') {
      throw new ValidationError('cursor must be a string', 'cursor');
    }
    const qs = this.buildQuery({
      since: options.since || undefined,
      limit: options.limit || undefined,
      from: options.from || undefined,
      cursor: options.cursor,
    });
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/sms/inbox${qs ? `?${qs}` : ''}`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to list SMS inbox', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return markUntrusted(await response.json(), 'sms_inbox_list') as SmsInboxResult;
  }


  async callerIds(): Promise<{ caller_ids: CallerId[] }> {
    return this.signedJson('GET', '/v1/tools/voice/caller-ids', undefined, 'read', 'Failed to list caller IDs');
  }

  async addCallerId(phone: string): Promise<CallerId> {
    this.validate(phone, 'phone');
    return this.signedJson('POST', '/v1/tools/voice/caller-ids', { phone }, 'write', 'Failed to verify caller ID');
  }

  async deleteCallerId(id: string): Promise<{ id: string; deleted: boolean }> {
    this.validate(id, 'id');
    return this.signedJson('DELETE', `/v1/tools/voice/caller-ids/${encodeURIComponent(id)}`, undefined, 'write', 'Failed to delete caller ID');
  }

  /** Returns on admission so the caller can control the live call. */
  async bridgeCall(options: BridgeCallOptions): Promise<BridgeCallResult> {
    return this.executeToolRequest('/v1/tools/voice/bridge', { ...options, wait: false });
  }

  async getBridgeCall(id: string): Promise<BridgeCallResult> {
    return this.liveVoiceControl('bridge', id);
  }

  async connectBridgeCall(id: string): Promise<BridgeCallResult> {
    return this.liveVoiceControl('bridge', id, 'connect', {});
  }

  async hangupBridgeCall(id: string): Promise<BridgeCallResult> {
    return this.liveVoiceControl('bridge', id, 'hangup', {});
  }

  async recordBridgeCall(id: string, paused: boolean): Promise<BridgeCallResult> {
    return this.liveVoiceControl('bridge', id, 'recording', { paused });
  }

  /** Discard all media of an ended bridge. Poll getBridgeCall until recording.status is deleted. */
  async deleteBridgeRecordings(id: string): Promise<BridgeCallResult> {
    this.validate(id, 'id');
    if (id === '.' || id === '..') throw new ValidationError('Invalid bridge ID', 'id');
    return this.signedJson('DELETE', `/v1/tools/voice/bridge/${encodeURIComponent(id)}/recordings`,
      undefined, 'write', 'Failed to delete bridge recordings');
  }

  /** Returns on admission; targets are appended separately. */
  async voiceSession(options: VoiceSessionOptions): Promise<VoiceSessionResult> {
    return this.executeToolRequest('/v1/tools/voice/sessions', { ...options, wait: false });
  }

  async getVoiceSession(id: string): Promise<VoiceSessionResult> {
    return this.liveVoiceControl('sessions', id);
  }

  async addVoiceSessionTargets(id: string, targets: VoiceSessionTarget[]): Promise<VoiceSessionResult & { added: VoiceSessionTargetResult[] }> {
    return this.liveVoiceControl('sessions', id, 'targets', { targets });
  }

  async takeoverVoiceSession(id: string): Promise<VoiceSessionResult> {
    return this.liveVoiceControl('sessions', id, 'takeover', {});
  }

  async skipVoiceSession(id: string, targetId?: string): Promise<VoiceSessionResult> {
    return this.liveVoiceControl('sessions', id, 'skip', targetId === undefined ? {} : { target_id: targetId });
  }

  async endVoiceSession(id: string): Promise<VoiceSessionResult> {
    return this.liveVoiceControl('sessions', id, 'end', {});
  }

  async recordVoiceSession(id: string): Promise<VoiceSessionResult> {
    return this.liveVoiceControl('sessions', id, 'recording', {});
  }

  async speech(options: SpeechOptions): Promise<SpeechResult> {
    return this.executeToolRequest('/v1/tools/speech', { ...options });
  }

  private async liveVoiceControl<T>(resource: 'bridge' | 'sessions', id: string, action?: string, body?: unknown): Promise<T> {
    this.validate(id, 'id');
    return this.signedJson(action ? 'POST' : 'GET', `/v1/tools/voice/${resource}/${encodeURIComponent(id)}${action ? `/${action}` : ''}`,
      body, action ? 'write' : 'read', 'Voice control failed');
  }

  /**
   * Get this agent a voice number without placing a call. Returns the existing
   * active number for free; otherwise buys one and charges the one-time phone
   * registration fee from prepaid credits (see `topUpCredits`). Too little
   * credit throws a 402 and buys nothing. Then configure it with
   * `setInboundVoice`.
   *
   * @example
   * ```typescript
   * const number = await agent.provisionVoiceNumber();
   * await agent.setInboundVoice(number.id, { prompt: 'You answer for Acme Dental.' });
   * ```
   */
  async provisionVoiceNumber(): Promise<ProvisionedVoiceNumber> {
    return this.signedJson('POST', '/v1/tools/voice/numbers', {}, 'write', 'Failed to provision a phone number');
  }

  /**
   * List this agent's phone numbers. A number comes from `provisionVoiceNumber`
   * or the agent's first outbound voice call.
   *
   * @example
   * ```typescript
   * const { numbers } = await agent.voiceNumbers();
   * ```
   */
  async voiceNumbers(): Promise<{ numbers: VoiceNumber[] }> {
    return this.signedJson('GET', '/v1/tools/voice/numbers', undefined, 'read', 'Failed to list phone numbers');
  }

  /**
   * Answer calls to one of the agent's numbers. Replaces the whole config.
   * Inbound calls are paid from prepaid credits (see `topUpCredits`), per
   * started minute; a call is declined when credits cannot cover the minimum
   * fee. Keep the returned `webhook_secret` if you set `webhook_url`.
   *
   * @example
   * ```typescript
   * await agent.setInboundVoice(numberId, {
   *   prompt: 'You answer for Acme Dental. Book cleanings; take a message for anything else.',
   *   business_hours: { timezone: 'America/New_York', windows: [{ days: ['mon','tue','wed','thu','fri'], start: '09:00', end: '17:00' }] },
   *   after_hours: 'take_message',
   * });
   * ```
   */
  async setInboundVoice(phoneNumberId: string, config: InboundVoiceConfig): Promise<InboundVoiceConfigResult> {
    this.validate(phoneNumberId, 'phoneNumberId');
    return this.signedJson('PUT', `/v1/tools/voice/numbers/${encodeURIComponent(phoneNumberId)}/inbound`, config, 'write', 'Failed to set inbound voice config');
  }

  /** Current inbound config for a number (throws 404 when none is set). */
  async getInboundVoice(phoneNumberId: string): Promise<InboundVoiceConfigResult> {
    this.validate(phoneNumberId, 'phoneNumberId');
    return this.signedJson('GET', `/v1/tools/voice/numbers/${encodeURIComponent(phoneNumberId)}/inbound`, undefined, 'read', 'Failed to get inbound voice config');
  }

  /** Stop answering calls to a number. The settings are kept, disabled. */
  async disableInboundVoice(phoneNumberId: string): Promise<InboundVoiceConfigResult> {
    this.validate(phoneNumberId, 'phoneNumberId');
    return this.signedJson('DELETE', `/v1/tools/voice/numbers/${encodeURIComponent(phoneNumberId)}/inbound`, undefined, 'write', 'Failed to disable inbound voice');
  }

  /**
   * List inbound calls, newest first.
   *
   * @example
   * ```typescript
   * const { calls, next_cursor } = await agent.inboundCalls({ limit: 20 });
   * for (const c of calls) console.log(c.from, c.summary);
   * if (next_cursor) await agent.inboundCalls({ limit: 20, cursor: next_cursor });
   * ```
   */
  async inboundCalls(options: InboundCallsOptions = {}): Promise<{ calls: InboundCall[]; next_cursor: string | null }> {
    if (options.cursor !== undefined && typeof options.cursor !== 'string') {
      throw new ValidationError('cursor must be a string', 'cursor');
    }
    const qs = this.buildQuery({
      limit: options.limit || undefined,
      before: options.before || undefined,
      cursor: options.cursor,
      phone_number_id: options.phone_number_id || undefined,
      include_transcript: options.include_transcript ? 'true' : undefined,
    });
    return this.signedJson('GET', `/v1/tools/voice/inbound${qs ? `?${qs}` : ''}`, undefined, 'read', 'Failed to list inbound calls');
  }

  /** One inbound call, with transcript. */
  async inboundCall(callId: string): Promise<InboundCall> {
    this.validate(callId, 'callId');
    return this.signedJson('GET', `/v1/tools/voice/inbound/${encodeURIComponent(callId)}`, undefined, 'read', 'Failed to get inbound call');
  }

  /**
   * Call a declared route of the API by method and path, the one generic call for a route that has no
   * typed method. Follows the Python client's `call_free_get/post/patch/put/delete`:
   *
   * - `path` is the route, with `{name}` (or `:name`) for a path parameter, filled from `params` and URL-encoded
   *   (`/v1/compute/{goal_id}/budget`). It must start with `/v1/` and hold no `..`, `?` or `#`.
   *   URL parsing would reroute the request, so even encoded dot segments are refused after substitution.
   * - `query` is the query string (null/undefined left out; booleans `true`/`false`; objects and arrays as JSON).
   * - `body` is the JSON body of a `POST`, `PUT` or `PATCH` (an object field is sent as it is); a `GET` or
   *   `DELETE` sends none.
   * - A free route is authorised like the other free calls: a signed proof (read scope for `GET`, write scope for
   *   any other method) or, in an access-token session, the bearer token. Returns the `data` field of
   *   `{ success, data }`, or the whole body when there is none; an empty answer is `{ success: true }`.
   * - `paid: true` sends the route through the quote-to-pay flow of {@link OneShot.tool} (a `POST` only), with the
   *   {@link ToolOptions} (`maxCost`, `idempotencyKey`, `wait`, `signal`, ...) given in `options`.
   *
   * @example
   * ```typescript
   * const budget = await agent.route('GET', '/v1/compute/{goal_id}/budget', { params: { goal_id: 'goal_01HX' } });
   * const changes = await agent.route('POST', '/v1/tools/changes', { paid: true, body: { attribute: 'vehicle_identification', key: '1HGCM82633A004352', since: '2026-01-01' } });
   * ```
   */
  async route<T = unknown>(method: RouteMethod, path: string, options: RouteOptions = {}): Promise<T> {
    const { params = {}, query = {}, body, paid = false, ...toolOptions } = options;
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) throw new ValidationError(`Not an HTTP method of the API: ${method}`, 'method');
    if (!path.startsWith('/v1/') || path.includes('..') || path.includes('?') || path.includes('#')) {
      throw new ValidationError(`Not a route of the API: ${path}`, 'path');
    }
    const filled = path.replace(/\{([A-Za-z0-9_]+)\}|:([A-Za-z0-9_]+)/g, (_match, braced?: string, colon?: string) => {
      const name = braced ?? colon!;
      const value = params[name];
      if ((typeof value !== 'string' && typeof value !== 'number') || String(value) === '') {
        throw new ValidationError(`${name} is required to call ${method} ${path}`, name);
      }
      return encodeURIComponent(String(value));
    });
    let end = filled.length;
    while (filled.charCodeAt(end - 1) <= 0x20) end--;
    const urlPath = filled.slice(0, end).replace(/[\t\r\n]/g, '');
    if (/[/\\](?:\.|%2e){1,2}(?:[/\\]|$)/i.test(urlPath)) {
      throw new ValidationError(`Not a route of the API: ${path}`, 'path');
    }
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue;
      qs.set(key, typeof value === 'boolean' ? (value ? 'true' : 'false') : typeof value === 'object' ? JSON.stringify(value) : String(value));
    }
    const target = qs.size ? `${filled}?${qs.toString()}` : filled;

    if (paid) {
      if (method !== 'POST') throw new ValidationError(`A paid route is called with POST, not ${method}`, 'method');
      // executeToolRequestImpl strips these keys out of the payload as SDK options, so a body field of the same
      // name would be dropped silently: refuse it, and tell the caller to send it as an option or rename it.
      for (const name of PAID_ROUTE_OPTION_KEYS) {
        if (body && name in body) throw new ValidationError(`The body field "${name}" of ${path} is an option of the SDK call and would not reach the API`, name);
      }
      return this.executeToolRequest<T>(target, { ...(body ?? {}), ...toolOptions } as ToolOptions & Record<string, unknown>);
    }

    const sendsBody = method !== 'GET' && method !== 'DELETE';
    const scope = deadlineScope(toolOptions.signal, filled.startsWith('/v1/tools/browser/profiles') ? 150_000 : 30_000);
    try {
      const request = (async () => {
        const response = await this.fetchApi(`${this.baseUrl}${target}`, {
          method,
          headers: { ...(sendsBody ? { 'Content-Type': 'application/json' } : {}), ...(await this.signedReadHeaders(method === 'GET' ? 'read' : 'write', undefined, { signal: scope.signal })) },
          ...(sendsBody ? { body: JSON.stringify(body ?? {}) } : {}),
          signal: scope.signal,
        });
        if (!response.ok) {
          if (response.status === 409 && filled.startsWith('/v1/tools/linkedin/')) {
            const text = await response.clone().text();
            let code: unknown;
            try { code = JSON.parse(text)?.error; } catch { /* Not JSON. */ }
            if (code === 'connect_required') throw new LinkedInConnectRequiredError(text);
          }
          await this.failFromResponse(`${method} ${filled} failed`, response);
        }
        const text = await response.text();
        if (response.status === 204 || !text) return { success: true } as T;
        const json = JSON.parse(text) as { data?: T };
        return markUntrusted(json && typeof json === 'object' && 'data' in json ? json.data : json, target, method) as T;
      })();
      return await abortable(request, scope.signal);
    } finally { scope.close(); }
  }

  /** Signed free request returning the `data` field of `{ success, data }`. */
  private async signedJson<T>(method: string, path: string, body: unknown, scope: 'read' | 'write', failure: string): Promise<T> {
    const response = await this.fetchApi(`${this.baseUrl}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(await this.signedReadHeaders(scope)),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      throw new ToolError(failure, response.status, await response.text(), response.headers.get('retry-after'));
    }
    const json = await response.json() as { data?: T };
    return markUntrusted(json.data ?? json, path, method) as T;
  }

  /**
   * Get a specific inbound SMS message
   *
   * @example
   * ```typescript
   * const msg = await agent.smsInboxGet('msg_abc123');
   * console.log(msg.body);
   * ```
   */
  async smsInboxGet(messageId: string): Promise<SmsInboxMessage> {
    const id = this.inboxId(messageId, 'messageId');

    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/sms/inbox/${id}`, {
      headers: await this.signedReadHeaders()
    });

    if (response.status === 404) {
      throw new ToolError('SMS message not found', 404, 'Message not found');
    }
    if (!response.ok) {
      throw new ToolError('Failed to get SMS message', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return markUntrusted(await response.json(), 'sms_inbox_get') as SmsInboxMessage;
  }

  /**
   * List notifications for the agent, or fetch one by ID
   *
   * @example
   * ```typescript
   * // Fetch the newest page, then the next if available
   * const first = await agent.notifications();
   * if (first.next_cursor) await agent.notifications({ cursor: first.next_cursor });
   *
   * // Get only unread notifications
   * const unread = await agent.notifications({ unread: true });
   *
   * // Fetch one notification from a minimal (private-storage) watch webhook; guard because full webhooks omit it
   * if (typeof payload.notification_id === 'string' && payload.notification_id) {
   *   const { notifications } = await agent.notifications({ id: payload.notification_id });
   * }
   * ```
   */
  async notifications(options: NotificationsListOptions = {}): Promise<NotificationsResult> {
    if (options.cursor !== undefined && typeof options.cursor !== 'string') {
      throw new ValidationError('cursor must be a string', 'cursor');
    }
    if (options.id !== undefined && typeof options.id !== 'string') {
      throw new ValidationError('id must be a string', 'id');
    }
    const qs = this.buildQuery({
      unread: options.unread ? 'true' : undefined,
      limit: options.limit || undefined,
      cursor: options.cursor,
      id: options.id,
    });
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/notifications${qs ? `?${qs}` : ''}`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to list notifications', response.status, await response.text(), response.headers.get('retry-after'));
    }
    type WireNotification = Omit<Notification, 'agentId' | 'createdAt'> & { agent_id: string; created_at: string };
    const result = await response.json() as Omit<NotificationsResult, 'notifications'> & { notifications: WireNotification[] };
    return {
      ...result,
      notifications: result.notifications.map(notification => ({
        ...notification,
        agentId: notification.agent_id,
        createdAt: notification.created_at,
      })),
    };
  }

  /**
   * Mark a notification as read
   *
   * @example
   * ```typescript
   * await agent.markNotificationRead('notification-uuid');
   * ```
   */
  async markNotificationRead(notificationId: string): Promise<void> {
    this.validate(notificationId, 'notificationId');
    if (
      typeof notificationId !== 'string' || /[\s/?#\\\p{Cc}\p{Cs}]/u.test(notificationId) ||
      /%(?:25)*(?:[01][0-9a-f]|2f|5c|3f|23|7f)/i.test(notificationId) ||
      /^(?:\.|%(?:25)*2e){1,2}$/i.test(notificationId)
    ) {
      throw new ValidationError('Invalid notification ID', 'notificationId');
    }

    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: 'PATCH',
      headers: await this.signedReadHeaders('write')
    });

    if (response.status === 404) {
      throw new ToolError('Notification not found', 404, 'Notification not found');
    }
    if (!response.ok) {
      throw new ToolError('Failed to mark notification as read', response.status, await response.text(), response.headers.get('retry-after'));
    }
  }

  /** Mark all unread notifications as read in one request and return how many were updated. */
  async markAllNotificationsRead(): Promise<MarkAllNotificationsReadResult> {
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/notifications/read-all`, {
      method: 'PATCH',
      headers: await this.signedReadHeaders('write'),
    }, { singleAttempt: true });

    if (!response.ok) {
      throw new ToolError('Failed to mark all notifications as read', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return response.json() as Promise<MarkAllNotificationsReadResult>;
  }

  async createWatch(watch: WatchCreate): Promise<WatchMutationResult> {
    return this.route('POST', '/v1/tools/watch', { body: watch });
  }

  async listWatches(): Promise<WatchListResult> {
    return this.route('GET', '/v1/tools/watch');
  }

  async updateWatch(watchId: string, change: WatchUpdate): Promise<WatchMutationResult> {
    return this.route('PATCH', '/v1/tools/watch/{id}', { params: { id: watchId }, body: change });
  }

  async deleteWatch(watchId: string): Promise<WatchDeleteResult> {
    return this.route('DELETE', '/v1/tools/watch/{id}', { params: { id: watchId } });
  }

  /**
   * The agent's connections: GitHub and business systems, each with `id`, `system`, `account_label` and
   * `status`. Free. A connected-system read (ledger, CRM, shipping, tax, procurement, meetings, field service, legal matters) takes the `id` of an active
   * one as `connection_id`; pick it by `system` and `account_label`, then call the read with the generic
   * {@link OneShot.route}.
   *
   * @example
   * ```typescript
   * const books = (await agent.listConnections()).find((c) => c.system === 'quickbooks' && c.status === 'active');
   * const invoices = await agent.route('POST', '/v1/tools/ledger/invoices', { paid: true, body: { connection_id: books!.id, status: 'open' } });
   * ```
   */
  async listConnections(): Promise<import('./types').AgentConnection[]> {
    const data = await this.route<{ connections: import('./types').AgentConnection[] }>('GET', '/v1/connections');
    return data.connections;
  }

  /**
   * Create an owner profile (a household of up to 10 people, or a business) for goals to act for. Free; 5 per agent.
   * Details are encrypted and never returned; reads show roles, first names, ages, grades and which fields exist.
   * Bind with `params: { owner_profile: { profile_id, allow: { domains, numbers } } }`; other fields reach the goal only
   * as placeholders like `{{profile.people.maya.dob}}`, filled in only for browser and email on `allow.domains`, texts and
   * calls to `allow.numbers` (E.164) and mail to the profile's own address. Any other call carrying one is refused.
   * @example `await agent.createProfile({ name: 'Home', people: [{ key: 'maya', role: 'child', first_name: 'Maya' }] })`
   */
  async createProfile(profile: import('./types').OwnerProfileCreate): Promise<import('./types').OwnerProfile> {
    return this.route('POST', '/v1/profiles', { body: { ...profile } });
  }

  /** The agent's profiles, visible part only. Free. */
  async listProfiles(): Promise<import('./types').OwnerProfile[]> {
    return (await this.route<{ profiles: import('./types').OwnerProfile[] }>('GET', '/v1/profiles')).profiles;
  }

  /** One profile, visible part only. Free. */
  async getProfile(profileId: string): Promise<import('./types').OwnerProfile> {
    this.validate(profileId, 'profileId');
    return this.route('GET', '/v1/profiles/{id}', { params: { id: profileId } });
  }

  /** Change a profile: see {@link OwnerProfileUpdate} for what each field replaces. Free. */
  async updateProfile(profileId: string, change: import('./types').OwnerProfileUpdate): Promise<import('./types').OwnerProfile> {
    this.validate(profileId, 'profileId');
    return this.route('PATCH', '/v1/profiles/{id}', { params: { id: profileId }, body: { ...change } });
  }

  /** Delete a profile. Goals bound to it see none of its details from then on. Free. */
  async deleteProfile(profileId: string): Promise<{ id: string; deleted: true }> {
    this.validate(profileId, 'profileId');
    return this.route('DELETE', '/v1/profiles/{id}', { params: { id: profileId } });
  }

  /** Free, grant-filtered search over the public tool catalog. */
  async discoverTools(options: import('./types').DiscoverToolsOptions = {}): Promise<import('./types').DiscoverToolsResult> {
    return this.route('GET', '/v1/tools/discover', { query: { ...options }, paid: false });
  }

  async getUnifiedBalance(): Promise<UnifiedBalance> {
    const response = await this.fetchApi(`${this.baseUrl}/v1/tools/balance`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to fetch balance', response.status, await response.text(), response.headers.get('retry-after'));
    }

    return response.json() as Promise<UnifiedBalance>;
  }

  async getBalance(tokenAddress?: string): Promise<string> {
    if (!tokenAddress || tokenAddress === this.usdcAddress) {
      const unified = await this.getUnifiedBalance();
      return unified.on_chain_balance;
    }

    const contract = new ethers.Contract(
      tokenAddress,
      ['function balanceOf(address) view returns (uint256)', 'function decimals() view returns (uint8)'],
      this.rpcProvider
    );

    const [balance, decimals] = await Promise.all([
      contract.balanceOf(this.provider.address),
      contract.decimals()
    ]);

    return ethers.formatUnits(balance, decimals);
  }


  /**
   * Create a compute goal - the orchestrator will plan, execute, and iterate autonomously.
   *
   * Uses the quote-then-pay flow: first call gets a 402 with a budget estimate,
   * second call (with payment) creates the goal.
   *
   * Name the unit of work, how work starts and what each unit needs in the objective, or pass
   * `scope`. The quote carries `scope`, `price` (per unit expected and ceiling, overhead, total or
   * units covered, unpriced, unmeasured) and the `done_check` the goal is held to; `onQuote` reads
   * them before paying and may throw to stop. A `scope` you pass is priced again in code.
   *
   * @example
   * ```typescript
   * const goal = await agent.compute({
   *   objective: 'Research the top 10 AI startups and build a comparison website',
   *   budget_usdc: 5.00
   * });
   * console.log(goal.goal_id);
   *
   * // Check progress
   * const status = await agent.getComputeGoal(goal.goal_id);
   * console.log(status.status, status.budget);
   * ```
   */
  async compute(options: ComputeOptions): Promise<ComputeGoalResult> {
    this.validate(options.objective, 'objective');

    const payload: Record<string, unknown> = {
      objective: options.objective,
    };

    if (options.params) payload.params = options.params;
    // Sent even at 0: the API refuses it, where dropping it would have the API estimate a budget and quote it.
    if (options.budget_usdc != null) payload.budget_usdc = options.budget_usdc;
    // Sent even at 0: the API refuses it, where dropping it would fall back to a limit in `scope`.
    if (options.purchase_limit_usdc !== undefined) payload.purchase_limit_usdc = options.purchase_limit_usdc;
    if (options.deadline) payload.deadline = options.deadline;
    if (options.soul_slug) payload.soul_slug = options.soul_slug;
    if (options.soul_service_slug) payload.soul_service_slug = options.soul_service_slug;
    if (options.schedule) payload.schedule = options.schedule;
    if (options.approvals) payload.approvals = options.approvals;
    if (options.done_check) payload.done_check = options.done_check;
    if (options.scope) payload.scope = options.scope;
    if (options.egress_allowlist) payload.egress_allowlist = options.egress_allowlist;

    // Compute returns the goal directly on 202 - no job polling, unlike the
    // other paid tools.
    return this.withToolDeadline(options, options.idempotencyKey, async (signal, context) => {
      const { execResp: createResp } = await this.runQuoteToPay<ComputeQuote>({
        endpoint: '/v1/compute',
        payload,
        signal,
        maxCost: options.maxCost,
        expectMsg: 'Expected 402 for compute quote',
        totalOf: (ctx) => ctx.total_budget,
        onQuote: (ctx) => {
          this.log(`Compute quote: $${ctx.total_budget} — ${ctx.objective_summary}`);
          options.onQuote?.(ctx);
        },
        on400: async (resp) => {
          const errorData = await resp.json() as { error: string; message?: string; details?: unknown };
          if (errorData.error === 'content_blocked') {
            throw new ContentBlockedError(errorData.message || 'Content blocked', []);
          }
          throw new ValidationError(errorData.message || 'Invalid request', 'request', errorData.details);
        },
      }, context);

      context.phase = 'response';
      if (createResp.status !== 202) {
        await this.failFromResponse('Compute goal creation failed', createResp);
      }

      return createResp.json() as Promise<ComputeGoalResult>;
    });
  }

  /**
   * Get the status of a compute goal
   *
   * @example
   * ```typescript
   * const status = await agent.getComputeGoal('goal_01HX...');
   * console.log(status.status, status.budget?.remaining);
   * ```
   */
  async getComputeGoal(goalId: string, options: { signal?: AbortSignal } = {}): Promise<ComputeGoalStatus> {
    const url = `${this.baseUrl}${computeGoalPath(goalId)}`;
    options.signal?.throwIfAborted();
    const signing = this.signedReadHeaders('read', undefined, { signal: options.signal });
    const headers = await (options.signal ? untilAborted(signing, options.signal) : signing);
    const response = await this.fetchApi(url, {
      headers,
      signal: options.signal,
    });

    if (response.status === 404) {
      throw new ToolError('Goal not found', 404, 'Goal not found');
    }
    if (!response.ok) {
      // Keep the HTTP classification even if the error body is interrupted.
      const body = await response.text().catch(() => {
        options.signal?.throwIfAborted();
        return 'Response body unavailable';
      });
      throw new ToolError('Failed to get compute goal', response.status, body, response.headers.get('retry-after'));
    }

    const json = await response.json() as { data: ComputeGoalStatus };
    return json.data;
  }

  /** List your compute goals, newest first, cursor-paginated (1 to 100 per page, default 20). */
  async listComputeGoals(options: ComputeGoalListOptions = {}): Promise<ComputeGoalPage> {
    const query = new URLSearchParams();
    if (options.limit !== undefined) query.set('limit', String(options.limit));
    if (options.cursor !== undefined) query.set('cursor', options.cursor);
    const qs = query.toString();
    options.signal?.throwIfAborted();
    const signing = this.signedReadHeaders('read', undefined, { signal: options.signal });
    const headers = await (options.signal ? untilAborted(signing, options.signal) : signing);
    const response = await this.fetchApi(`${this.baseUrl}/v1/compute${qs ? `?${qs}` : ''}`, {
      headers,
      signal: options.signal,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => {
        options.signal?.throwIfAborted();
        return 'Response body unavailable';
      });
      throw new ToolError('Failed to list compute goals', response.status, body, response.headers.get('retry-after'));
    }

    const json = await response.json() as { data?: ComputeGoalPage } & Partial<ComputeGoalPage>;
    const page = (json && typeof json === 'object' && 'data' in json && json.data ? json.data : json) as ComputeGoalPage;
    return {
      goals: page.goals,
      next_cursor: page.next_cursor ?? null,
      limit: page.limit,
    };
  }

  /** Observe an existing platform A2A task on one bounded SSE connection.
   * Break from for-await or abort options.signal to close the connection.
   * EOF can mean the server's five-minute bound, not task completion.
   * A clock-window proof refusal before the stream opens is retried once, inside the same deadline.
   */
  async *subscribeToTask(taskId: string, options: { signal?: AbortSignal } = {}): AsyncGenerator<A2ATaskEvent> {
    this.validate(taskId, 'taskId');
    options.signal?.throwIfAborted();
    // One budget covers signing, the request and the stream. The request's signal also carries the caller's
    // abort into the body, so it stays attached until the stream ends (AbortSignal.any needs Node 20).
    const started = Date.now();
    const request = new AbortController();
    const forward = () => request.abort(options.signal?.reason);
    options.signal?.addEventListener('abort', forward, { once: true });
    const opening = setTimeout(() => request.abort(new DOMException('Task subscription did not open before its deadline', 'TimeoutError')), SUBSCRIPTION_DEADLINE_MS);
    try {
      const headers = await untilAborted(this.signedReadHeaders('read', undefined, { signal: request.signal }), request.signal);
      const fetching = this.fetchApi(`${this.baseUrl}/a2a/rpc`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'subscription', method: 'SubscribeToTask', params: { id: taskId } }),
        signal: request.signal,
      }, { subscription: true });
      const response = await abortable(fetching, request.signal).catch(error => {
        if (request.signal.aborted) void fetching.then(late => late.body?.cancel()).catch(() => {});
        throw error;
      });
      // A stream's own deadline ends it like EOF; an error body stays under this one until it is read.
      if (isEventStream(response)) clearTimeout(opening);
      yield* taskEvents(response, request.signal, SUBSCRIPTION_DEADLINE_MS - (Date.now() - started));
    } finally {
      clearTimeout(opening);
      options.signal?.removeEventListener('abort', forward);
    }
  }

  /**
   * Poll a compute goal using its goal_id, not its creation request_id.
   * Returns the complete goal snapshot on completed; failed/cancelled reject
   * with JobError (goal ID, end_reason code, snapshot in partialResult).
   * Budget exhaustion waits in awaiting_budget for funding; after seven days it ends. After fundComputeGoal revives an ended goal,
   * call waitForComputeGoal again with the same ID to observe the new run.
   * Paused/awaiting_confirmation/awaiting_connection/awaiting_budget/awaiting_tool/awaiting_setup and recurring goals keep waiting until the
   * goal ends or the timeout (seconds, default 120) expires with JobTimeoutError.
   * Infinity disables the local deadline.
   * onStatusUpdate receives each distinct observed status before settlement.
   * Callback throws/rejections are ignored and promises are not awaited.
   * Transient reads (5xx, 429, network failures) retry on the polling cadence.
   */
  async waitForComputeGoal(
    goalId: string,
    options: { timeout?: number; signal?: AbortSignal; onStatusUpdate?: ComputeStatusUpdateFn } = {},
  ): Promise<ComputeGoalStatus> {
    this.validate(goalId, 'goalId');
    const started = Date.now();
    const timeoutMs = (options.timeout ?? 120) * 1000 || 0;
    const scope = deadlineScope(options.signal, timeoutMs);
    const poll = async () => {
      let lastStatus: string | undefined;
      let polls = 0;
      while (true) {
        scope.signal.throwIfAborted();
        let goal: ComputeGoalStatus;
        try {
          goal = await this.getComputeGoal(goalId, { signal: scope.signal });
        } catch (error) {
          scope.signal.throwIfAborted();
          if (!isTransientComputeReadError(error)) throw error;
          await this.sleep(HTTP_POLL_BACKOFF_MS[Math.min(polls++, HTTP_POLL_BACKOFF_MS.length - 1)], scope.signal);
          continue;
        }
        // A late response from a transport ignoring abort must not emit progress.
        scope.signal.throwIfAborted();
        const elapsedMs = Date.now() - started;
        if (elapsedMs >= timeoutMs) throw new JobTimeoutError(goalId, elapsedMs);
        if (goal.status !== lastStatus) {
          lastStatus = goal.status;
          try {
            Promise.resolve(options.onStatusUpdate?.(goal.status, goalId)).catch(() => {});
          } catch { /* Observers cannot change the goal outcome. */ }
        }
        if (goal.status === 'completed') return goal;
        if (goal.status === 'failed' || goal.status === 'cancelled') {
          const reason = goal.end_reason ?? goal.status;
          throw new JobError(`Compute goal ${goal.status}: ${reason}`, goalId, reason, reason, { ...goal });
        }
        await this.sleep(HTTP_POLL_BACKOFF_MS[Math.min(polls++, HTTP_POLL_BACKOFF_MS.length - 1)], scope.signal);
      }
    };
    try {
      return await abortable(poll(), scope.signal);
    } catch (error) {
      if (scope.timedOut()) throw new JobTimeoutError(goalId, Date.now() - started);
      throw error;
    } finally {
      scope.close();
    }
  }

  /**
   * List tasks under a compute goal, newest first: one page of `limit` tasks (default 100, at most 500).
   * Use `getComputeTasksPage` to read further pages.
   *
   * @example
   * ```typescript
   * const tasks = await agent.getComputeTasks('goal_01HX...');
   * for (const t of tasks) {
   *   console.log(`${t.tool}: ${t.status} (${t.progress_pct ?? 0}%)`);
   * }
   * ```
   */
  async getComputeTasks(goalId: string, options: ComputeTaskListOptions = {}): Promise<ComputeTask[]> {
    return (await this.getComputeTasksPage(goalId, options)).tasks;
  }

  /**
   * One page of a compute goal's tasks, newest first, with the cursor of the next page (null on the last).
   *
   * @example
   * ```typescript
   * let cursor: string | undefined;
   * do {
   *   const page = await agent.getComputeTasksPage('goal_01HX...', { cursor });
   *   for (const t of page.tasks) console.log(t.id, t.status);
   *   cursor = page.next_cursor ?? undefined;
   * } while (cursor);
   * ```
   */
  async getComputeTasksPage(goalId: string, options: ComputeTaskListOptions = {}): Promise<ComputeTaskPage> {
    const goalPath = computeGoalPath(goalId);
    const query = new URLSearchParams();
    if (options.status) query.set('status', options.status);
    if (options.limit !== undefined) query.set('limit', String(options.limit));
    if (options.cursor) query.set('cursor', options.cursor);
    const qs = query.toString();

    const response = await this.fetchApi(`${this.baseUrl}${goalPath}/tasks${qs ? `?${qs}` : ''}`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to get compute tasks', response.status, await response.text(), response.headers.get('retry-after'));
    }

    const json = await response.json() as { data: ComputeTask[]; page?: { next_cursor?: string | null } };
    return { tasks: json.data, next_cursor: json.page?.next_cursor ?? null };
  }

  async listComputeCases(goalId: string, options: ComputeCaseListOptions = {}): Promise<ComputeCasePage> {
    const url = new URL(`${this.baseUrl}${computeGoalPath(goalId)}/cases`);
    if (options.state !== undefined) url.searchParams.set('state', options.state);
    if (options.limit !== undefined) url.searchParams.set('limit', String(options.limit));
    if (options.offset !== undefined) url.searchParams.set('offset', String(options.offset));
    if (options.cursor !== undefined) url.searchParams.set('cursor', options.cursor);
    const response = await this.fetchApi(url.toString(), { headers: await this.signedReadHeaders() });
    if (!response.ok) {
      throw new ToolError('Failed to list compute cases', response.status, await response.text(), response.headers.get('retry-after'));
    }
    const { data, page, counts } = await response.json() as {
      data: ComputeCasePage['cases']; page: ComputeCasePage['page']; counts: ComputeCasePage['counts'];
    };
    return { cases: data, page, counts };
  }

  async getComputeCase(goalId: string, key: string): Promise<ComputeCaseDetail> {
    if (typeof key !== 'string' || !key || /[\p{Cc}\p{Cs}]/u.test(key)) {
      throw new ValidationError('Invalid compute case key', 'key');
    }
    const base = `${computeGoalPath(goalId)}/cases`;
    const path = key === '.' || key === '..'
      ? `${base}/-?key=${encodeURIComponent(key)}`
      : `${base}/${encodeURIComponent(key)}`;
    return this.signedJson('GET', path, undefined, 'read', 'Failed to read compute case');
  }

  /** Read a stored result delivery: `payload` is the event a private-storage `case.result` webhook left out. */
  async getComputeDelivery(goalId: string, deliveryId: string): Promise<ComputeDelivery> {
    // Webhook bodies supply this value: only a UUID may become a path segment.
    if (typeof deliveryId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(deliveryId)) {
      throw new ValidationError('deliveryId must be the delivery UUID (delivery_id)', 'deliveryId');
    }
    return this.signedJson('GET', `${computeGoalPath(goalId)}/deliveries/${deliveryId}`, undefined, 'read', 'Failed to read compute delivery');
  }

  /**
   * List what a compute goal produced: the files its sandbox tasks left and
   * the tool results too large for a task row. The goal's short answer is
   * `result` on `getComputeGoal`. Returns the first page (default 100 outputs).
   * Use `getComputeOutputsPage` to read further pages.
   *
   * @example
   * ```typescript
   * for (const out of await agent.getComputeOutputs(goalId)) {
   *   if (out.readable) console.log(out.key, (await agent.getComputeOutput(goalId, out.key)).content);
   * }
   * ```
   */
  async getComputeOutputs(goalId: string): Promise<ComputeOutput[]> {
    return (await this.getComputeOutputsPage(goalId)).outputs;
  }

  /** One page of outputs in key order, with next_cursor (null on the last page). */
  async getComputeOutputsPage(goalId: string, options: ComputeOutputListOptions = {}): Promise<ComputeOutputPage> {
    const goalPath = computeGoalPath(goalId);
    const query = new URLSearchParams();
    if (options.limit !== undefined) query.set('limit', String(options.limit));
    if (options.cursor !== undefined) query.set('cursor', options.cursor);
    const qs = query.toString();

    const response = await this.fetchApi(`${this.baseUrl}${goalPath}/outputs${qs ? `?${qs}` : ''}`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to list compute outputs', response.status, await response.text(), response.headers.get('retry-after'));
    }

    const json = await response.json() as { data: ComputeOutput[]; page?: { next_cursor?: string | null } };
    return { outputs: json.data, next_cursor: json.page?.next_cursor ?? null };
  }

  /** Read one output of a compute goal by the `key` from `getComputeOutputs` (or a task's `outputs`). */
  async getComputeOutput(goalId: string, key: string): Promise<ComputeOutputContent> {
    const path = `${computeGoalPath(goalId)}/outputs/${computePathParam(key, 'key')}`;
    const response = await this.fetchApi(`${this.baseUrl}${path}`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to read compute output', response.status, await response.text(), response.headers.get('retry-after'));
    }

    const json = await response.json() as { data: ComputeOutputContent };
    return json.data;
  }

  /** Download a private compute artifact as exact bytes after issuing and redeeming its short-lived link. */
  async downloadComputeArtifact(
    goalId: string,
    jobId: string,
    object: string,
    options: DownloadComputeArtifactOptions = {},
  ): Promise<Uint8Array> {
    const issuePath = `${computeGoalPath(goalId)}/artifacts/${computePathParam(jobId, 'jobId')}`;
    if (typeof object !== 'string' || !object.trim()) {
      throw new ValidationError('object is required', 'object');
    }
    const timeoutMs = options.timeoutMs ?? 60_000;
    if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new ValidationError('timeoutMs must be a positive finite number', 'timeoutMs');
    }
    const base = assertHttpsArtifactBaseUrl(this.baseUrl);
    const issueUrl = new URL(`${this.baseUrl}${issuePath}`);
    if (issueUrl.protocol !== 'https:' || issueUrl.username || issueUrl.password || issueUrl.origin !== base.origin) {
      throw new OneShotError('Compute artifact downloads require HTTPS');
    }
    issueUrl.searchParams.set('object', object);

    const scope = deadlineScope(options.signal, timeoutMs);
    try {
      const work = (async (): Promise<Uint8Array> => {
        scope.signal.throwIfAborted();
        const issueHeaders = await abortable(this.signedReadHeaders('read', undefined, { signal: scope.signal }), scope.signal);
        scope.signal.throwIfAborted();
        const issueResponse = await abortable(
          this.fetchApi(issueUrl.toString(), {
            method: 'GET',
            headers: issueHeaders,
            redirect: 'manual',
            signal: scope.signal,
          }),
          scope.signal,
        );
        scope.signal.throwIfAborted();
        if (issueResponse.redirected || issueResponse.type === 'opaqueredirect' || (issueResponse.status >= 300 && issueResponse.status < 400)) {
          throw new OneShotError('Refused redirect during compute artifact download');
        }
        if (!issueResponse.ok) {
          await abortable(this.failFromResponse('Failed to issue compute artifact link', issueResponse), scope.signal);
        }
        let issuePayload: unknown;
        try {
          issuePayload = await abortable(issueResponse.json(), scope.signal);
        } catch {
          scope.signal.throwIfAborted();
          throw new OneShotError('Invalid compute artifact link response');
        }
        const rawData = issuePayload && typeof issuePayload === 'object' && 'data' in issuePayload
          ? (issuePayload as { data?: unknown }).data
          : issuePayload;
        const rawUrl = rawData && typeof rawData === 'object' ? (rawData as { download_url?: unknown }).download_url : undefined;
        if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
          throw new OneShotError('Compute artifact link response missing download_url');
        }
        // Validate origin before signing or sending the second GET so credentials never leave the API origin.
        const downloadUrl = assertSameOriginArtifactUrl(rawUrl, this.baseUrl);
        scope.signal.throwIfAborted();

        const redeemHeaders = await abortable(this.signedReadHeaders('read', undefined, { signal: scope.signal }), scope.signal);
        scope.signal.throwIfAborted();
        const downloadResponse = await abortable(
          this.fetchApi(downloadUrl, {
            method: 'GET',
            headers: redeemHeaders,
            redirect: 'manual',
            signal: scope.signal,
          }),
          scope.signal,
        );
        scope.signal.throwIfAborted();
        if (downloadResponse.redirected || downloadResponse.type === 'opaqueredirect' || (downloadResponse.status >= 300 && downloadResponse.status < 400)) {
          throw new OneShotError('Refused redirect during compute artifact download');
        }
        if (!downloadResponse.ok) {
          await abortable(this.failFromResponse('Failed to download compute artifact', downloadResponse), scope.signal);
        }
        const bytes = new Uint8Array(await abortable(downloadResponse.arrayBuffer(), scope.signal));
        scope.signal.throwIfAborted();
        return bytes;
      })();
      void work.catch(() => {});
      return await abortable(work, scope.signal);
    } catch (error) {
      if (!options.signal?.aborted && scope.timedOut()) {
        throw new OneShotError(`Compute artifact download timed out after ${timeoutMs}ms`);
      }
      throw error;
    } finally {
      scope.close();
    }
  }

  /**
   * Get budget status for a compute goal
   *
   * @example
   * ```typescript
   * const budget = await agent.getComputeBudget('goal_01HX...');
   * console.log(`Spent: $${budget.spentUsdc} / $${budget.totalBudgetUsdc}`);
   * ```
   */
  async getComputeBudget(goalId: string): Promise<ComputeBudgetStatus> {
    const response = await this.fetchApi(`${this.baseUrl}${computeGoalPath(goalId)}/budget`, {
      headers: await this.signedReadHeaders()
    });

    if (response.status === 404) {
      throw new ToolError('Budget not found', 404, 'Budget not found for this goal');
    }
    if (!response.ok) {
      throw new ToolError('Failed to get compute budget', response.status, await response.text(), response.headers.get('retry-after'));
    }

    const { data } = await response.json() as { data: {
      budget_id: string;
      goal_id: string;
      total_budget_usdc: string;
      spent_usdc: string;
      reserved_usdc: string;
      remaining_usdc: string;
      spend_entries: ComputeBudgetStatus['spend_entries'];
    } };
    return {
      ...data,
      budgetId: data.budget_id,
      goalId: data.goal_id,
      totalBudgetUsdc: data.total_budget_usdc,
      spentUsdc: data.spent_usdc,
      reservedUsdc: data.reserved_usdc,
      remainingUsdc: data.remaining_usdc,
    };
  }

  /** Both values are URL path segments: anything else could address a different route. */
  private pushConfigPath(taskId: string, id?: string): string {
    if (typeof taskId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(taskId)) {
      throw new ValidationError('taskId must be the compute goal UUID (goal_id)', 'taskId');
    }
    if (id !== undefined && (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id))) {
      throw new ValidationError('id must be 1 to 128 of A-Z, a-z, 0-9, _ and -', 'id');
    }
    return `/v1/compute/${taskId}/push-notification-configs${id === undefined ? '' : `/${id}`}`;
  }

  /**
   * Register a callback URL on a compute goal you own. When the goal completes,
   * fails or is cancelled, its terminal status is POSTed there. Omitting `id`
   * generates one; an existing `id` replaces that whole configuration. Free.
   *
   * @example
   * ```typescript
   * const config = await agent.createTaskPushNotificationConfig({
   *   taskId: goal.goal_id,
   *   url: 'https://example.com/hooks/oneshot',
   *   token: 'my-token',
   * });
   * ```
   */
  async createTaskPushNotificationConfig(options: CreateTaskPushNotificationConfigOptions): Promise<TaskPushNotificationConfig> {
    const { taskId, ...config } = options ?? ({} as CreateTaskPushNotificationConfigOptions);
    // The id travels in the body; checking it here keeps the two id rules identical.
    this.pushConfigPath(taskId, config.id);
    this.validate(config.url, 'url');
    return this.agentJson<TaskPushNotificationConfig>(this.pushConfigPath(taskId), 'POST', config, 'write');
  }

  /** Read one push configuration of a compute goal you own, including its token and credentials. */
  async getTaskPushNotificationConfig(taskId: string, id: string): Promise<TaskPushNotificationConfig> {
    this.validate(id, 'id');
    return this.agentJson<TaskPushNotificationConfig>(this.pushConfigPath(taskId, id), 'GET');
  }

  /**
   * List the push configurations of a compute goal you own, in `id` order.
   * Pass `nextPageToken` back as `pageToken` until it is empty.
   */
  async listTaskPushNotificationConfigs(taskId: string, options: ListTaskPushNotificationConfigsOptions = {}): Promise<TaskPushNotificationConfigList> {
    const query = new URLSearchParams();
    if (options.pageSize !== undefined) query.set('pageSize', String(options.pageSize));
    if (options.pageToken) query.set('pageToken', options.pageToken);
    const qs = query.toString();
    return this.agentJson<TaskPushNotificationConfigList>(`${this.pushConfigPath(taskId)}${qs ? `?${qs}` : ''}`, 'GET');
  }

  /** Remove a push configuration from a compute goal you own. Notifications still queued for it are dropped. */
  async deleteTaskPushNotificationConfig(taskId: string, id: string): Promise<void> {
    this.validate(id, 'id');
    await this.agentJson<unknown>(this.pushConfigPath(taskId, id), 'DELETE', undefined, 'write');
  }

  /**
   * Upload a PDF, PNG or JPEG for a goal that reads documents: the bytes go out as they are, with `mime` as
   * the Content-Type. Pass `document_id` in `params.document_extraction.documents` of {@link OneShot.compute}.
   * The upload is private to this agent until `expires_at`.
   */
  async uploadComputeDocument(data: Uint8Array | ArrayBuffer, mime: ComputeDocumentMime): Promise<ComputeDocument> {
    // fetch would send a string (a path, base64) as text, and the API would store that text's bytes.
    if (!(data instanceof Uint8Array) && !(data instanceof ArrayBuffer)) {
      throw new ValidationError('data must be the file bytes (Uint8Array or ArrayBuffer)', 'data');
    }
    this.validate(mime, 'mime');
    // The copy owns its memory. The caller's buffer can change while the request is signed or retried, and over
    // shared memory a runtime's fetch refuses a view or sends it as text.
    const body = new Uint8Array(data instanceof ArrayBuffer ? data.slice(0) : data);
    const response = await this.computeDocumentRequest('POST', '', 'Document upload failed', { body, mime });
    return await response.json() as ComputeDocument;
  }

  /**
   * Delete a document you uploaded and free its upload slot. Resolves the same way when it is already gone.
   * A goal reads the document while it runs: delete only after every goal that names it has ended.
   */
  async deleteComputeDocument(documentId: string): Promise<void> {
    // The id is a URL path segment: anything but a UUID could address a different route.
    if (typeof documentId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(documentId)) {
      throw new ValidationError('documentId must be the document_id of an upload', 'documentId');
    }
    await this.computeDocumentRequest('DELETE', `/${documentId}`, 'Document deletion failed');
  }

  private async computeDocumentRequest(method: 'POST' | 'DELETE', path: string, failure: string, upload?: { body: Uint8Array<ArrayBuffer>; mime: string }): Promise<Response> {
    const signal = AbortSignal.timeout(60_000);
    const signed = await abortable(this.signedReadHeaders('write', undefined, { signal }), signal);
    signal.throwIfAborted();
    const headers = { ...signed };
    if (upload) {
      // The API refuses a wallet session without a proof, but only after the private file has been sent to it.
      if (!this._accessToken && !signed['x-agent-proof']) throw new OneShotError('Could not sign the document upload');
      // Header names match in any case: a default `content-type` left in place would be joined to the document's.
      for (const name of Object.keys(headers)) if (name.toLowerCase() === 'content-type') delete headers[name];
      headers['Content-Type'] = upload.mime;
    }
    const response = await this.fetchApi(`${this.baseUrl}/v1/compute/documents${path}`, {
      method,
      headers,
      ...(upload ? { body: upload.body } : {}),
      signal,
    });
    if (!response.ok) await this.failFromResponse(failure, response);
    return response;
  }

  /**
   * Cancel a compute goal. Pending settlements and already-ended goals have no refund amount.
   *
   * @example
   * ```typescript
   * const result = await agent.cancelComputeGoal('goal_01HX...');
   * if (result.refunded !== undefined) {
   *   console.log(`Refunded: $${result.refunded}`);
   * } else {
   *   console.log(result.message ?? result.status);
   * }
   * ```
   */
  async cancelComputeGoal(goalId: string, reason?: string): Promise<CancelComputeGoalResult> {
    const response = await this.fetchApi(`${this.baseUrl}${computeGoalPath(goalId)}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
      body: JSON.stringify({ reason })
    });

    if (response.status === 404) {
      throw new ToolError('Goal not found', 404, 'Goal not found');
    }
    // 202: cancellation is recorded, the refund waits for reservations to settle. A result, not an error.
    if (response.status === 202) {
      const pending = await response.json() as { status?: string; message?: string };
      return { goal_id: goalId, status: pending.status ?? 'pending_settlement', message: pending.message };
    }
    if (!response.ok) {
      throw new ToolError('Failed to cancel compute goal', response.status, await response.text(), response.headers.get('retry-after'));
    }

    const { data } = await response.json() as { data: CancelComputeGoalResult };
    return typeof data.refunded === 'string' ? { ...data, remaining_budget: data.refunded } : data;
  }

  async sendComputeEvent(goalId: string, event: ComputeEvent): Promise<ComputeEventResult> {
    return this.agentJson(`${computeGoalPath(goalId)}/events`, 'POST', event, 'write', undefined, true);
  }

  async sendComputeEvents(goalId: string, events: readonly ComputeEvent[]): Promise<ComputeEventsResult> {
    return this.agentJson(`${computeGoalPath(goalId)}/events/bulk`, 'POST', { events }, 'write', undefined, true);
  }

  async cancelComputeCases(goalId: string, options?: CancelComputeCasesOptions): Promise<CancelComputeCasesResult> {
    const { keys, states, key_prefix, limit, cursor } = options ?? {};
    if (!keys?.length && !states?.length && !key_prefix?.trim()) {
      throw new ValidationError('Provide keys, states or key_prefix to cancel cases', 'selector');
    }
    return this.signedJson('POST', `${computeGoalPath(goalId)}/cases/cancel`,
      { keys: keys?.slice(), states: states?.slice(), key_prefix, limit, cursor }, 'write', 'Failed to cancel compute cases');
  }

  /**
   * Respond to a human-in-the-loop approval task
   *
   * @example
   * ```typescript
   * await agent.respondToComputeTask('goal_01HX...', {
   *   task_id: 'task_01HX...',
   *   approved: true,
   *   response: 'Looks good, proceed'
   * });
   * ```
   */
  async respondToComputeTask(goalId: string, input: { task_id: string; response?: string; record_replacement?: boolean; approved?: boolean }): Promise<ComputeTaskDecision> {
    const goalPath = computeGoalPath(goalId);
    this.validate(input.task_id, 'task_id');

    const response = await this.fetchApi(`${this.baseUrl}${goalPath}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
      body: JSON.stringify(input)
    });

    if (response.status === 404) {
      throw new ToolError('Goal or task not found', 404, await response.text(), response.headers.get('retry-after'));
    }
    if (!response.ok) {
      throw new ToolError('Failed to respond to compute task', response.status, await response.text(), response.headers.get('retry-after'));
    }

    const json = await response.json() as { data: ComputeTaskDecision };
    return json.data;
  }

  /**
   * Answer whether a goal in `awaiting_confirmation` is done. A goal with no
   * done-check completes only when its owner confirms: the agent that ran it
   * cannot. `approved: false` sends it back with `response` as what is missing,
   * or ends it as `failed` when declining a saved revision past the deadline.
   *
   * @example
   * ```typescript
   * const goal = await agent.getComputeGoal(goalId);
   * if (goal.status === 'awaiting_confirmation' && goal.visibility === 'full') {
   *   await agent.confirmComputeGoal(goalId, { approved: true });
   * }
   * ```
   */
  async confirmComputeGoal(goalId: string, input: { approved: boolean; response?: string }): Promise<{ goal_id: string; status: 'completed' | 'active' | 'failed'; end_reason?: string | null; orchestrator_action?: string }> {
    const response = await this.fetchApi(`${this.baseUrl}${computeGoalPath(goalId)}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
      body: JSON.stringify({ confirm_done: input.approved, ...(input.response ? { response: input.response } : {}) }),
    });
    if (response.status === 404) throw new ToolError('Goal not found', 404, await response.text(), response.headers.get('retry-after'));
    if (!response.ok) throw new ToolError('Failed to confirm compute goal', response.status, await response.text(), response.headers.get('retry-after'));
    const json = await response.json() as { data: { goal_id: string; status: 'completed' | 'active' | 'failed'; end_reason?: string | null; orchestrator_action?: string } };
    return json.data;
  }

  /**
   * Dispute a goal that ended `impossible_unverified`: the loop claimed it
   * cannot be done with no proof code could check. The dispute is recorded
   * on the goal and its receipt; nothing is refunded.
   *
   * @example
   * ```typescript
   * await agent.disputeComputeGoal(goalId, { reason: 'The data is public.' });
   * ```
   */
  async disputeComputeGoal(goalId: string, input: { reason?: string } = {}): Promise<{ goal_id: string; status: string; end_reason: string | null; dispute: { at: string; reason: string } }> {
    const response = await this.fetchApi(`${this.baseUrl}${computeGoalPath(goalId)}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
      body: JSON.stringify({ dispute: true, ...(input.reason ? { response: input.reason } : {}) }),
    });
    if (response.status === 404) throw new ToolError('Goal not found', 404, await response.text(), response.headers.get('retry-after'));
    if (!response.ok) throw new ToolError('Failed to dispute compute goal', response.status, await response.text(), response.headers.get('retry-after'));
    const json = await response.json() as { data: { goal_id: string; status: string; end_reason: string | null; dispute: { at: string; reason: string } } };
    return json.data;
  }

  /**
   * Continue a goal held in `awaiting_tool` without the tool it requested
   * (#3173). The goal returns to active and resumes with `message` as what
   * its owner said, or a default note that it continues without the tool.
   *
   * @example
   * ```typescript
   * await agent.continueComputeGoalWithoutTool(goalId, { message: 'Use the public filings instead.' });
   * ```
   */
  async continueComputeGoalWithoutTool(goalId: string, input: { message?: string } = {}): Promise<{ goal_id: string; status: string }> {
    const response = await this.fetchApi(`${this.baseUrl}${computeGoalPath(goalId)}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
      body: JSON.stringify({ continue_without_tool: true, ...(input.message ? { response: input.message } : {}) }),
    });
    if (response.status === 404) throw new ToolError('Goal not found', 404, await response.text(), response.headers.get('retry-after'));
    if (!response.ok) throw new ToolError('Failed to continue compute goal without the tool', response.status, await response.text(), response.headers.get('retry-after'));
    const json = await response.json() as { data: { goal_id: string; status: string } };
    return json.data;
  }

  /**
   * Pause a compute goal (one-off goals keep their work and continue where they were on resume)
   *
   * @example
   * ```typescript
   * await agent.pauseComputeGoal('goal_01HX...');
   * ```
   */
  async pauseComputeGoal(goalId: string, reason?: string): Promise<{ goal_id: string; status: string; run_count: number }> {
    const response = await this.fetchApi(`${this.baseUrl}${computeGoalPath(goalId)}/pause`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
      body: JSON.stringify({ reason })
    });

    if (!response.ok) {
      throw new ToolError('Failed to pause compute goal', response.status, await response.text(), response.headers.get('retry-after'));
    }

    const json = await response.json() as { data: { goal_id: string; status: string; run_count: number } };
    return json.data;
  }

  /** Pause an `active` or `paused` compute goal and refuse every further tool call until `resumeComputeGoal`. */
  async stopComputeGoal(goalId: string, reason?: string): Promise<StopComputeGoalResult> {
    const path = `${computeGoalPath(goalId)}/stop`;
    const response = await this.fetchApi(`${this.baseUrl}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
      body: JSON.stringify(reason !== undefined ? { reason } : {}),
    }, { singleAttempt: true });

    if (!response.ok) {
      throw new ToolError('Failed to stop compute goal', response.status, await response.text(), response.headers.get('retry-after'));
    }

    const json = await response.json() as { data: StopComputeGoalResult };
    return json.data;
  }

  /**
   * Resume a paused compute goal
   *
   * @example
   * ```typescript
   * const result = await agent.resumeComputeGoal('goal_01HX...');
   * console.log(`Resumed. Next run: ${result.next_run_at}`);
   * ```
   */
  async resumeComputeGoal(goalId: string): Promise<{ goal_id: string; status: string; next_run_at: string; run_count: number }> {
    const response = await this.fetchApi(`${this.baseUrl}${computeGoalPath(goalId)}/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
      body: JSON.stringify({})
    });

    if (!response.ok) {
      throw new ToolError('Failed to resume compute goal', response.status, await response.text(), response.headers.get('retry-after'));
    }

    const json = await response.json() as { data: { goal_id: string; status: string; next_run_at: string; run_count: number } };
    return json.data;
  }

  /**
   * Top up budget for a recurring compute goal, or for a goal (one-off or recurring) that
   * is awaiting budget or ended because it ran out of budget (`end_reason: 'budget_exhausted'`).
   *
   * Uses the quote-then-pay flow: the first call gets a 402 with the top-up price,
   * the second call (with payment) credits the budget. The amount IS the price.
   *
   * Funding a goal that ran out of budget sets it back to `active` and wakes it; it keeps its
   * id, tasks, workspace, outputs, done-check and deadline. A goal that ended any other way, or
   * whose deadline has passed, is refused (`invalid_state` / `deadline_passed`). While the first
   * ending's refund is still settling the call fails with a retryable `refund_pending` (409).
   *
   * @example
   * ```typescript
   * const result = await agent.fundComputeGoal('goal_01HX...', 10.00);
   * console.log(`New total: $${result.total_budget}`);
   * ```
   */
  async fundComputeGoal(goalId: string, amount: number): Promise<{ goal_id: string; topped_up: number; total_budget: string; remaining: string }> {
    const path = `${computeGoalPath(goalId)}/fund`;
    if (!amount || amount <= 0) {
      throw new ValidationError('amount must be a positive number', 'amount');
    }

    const payload = { amount };

    await this.ensureBudgetsSynced();

    const quoteResp = await this.makeRequest(path, payload);
    if (quoteResp.status !== 402) {
      // A 403 here is the budget gate on the quote leg → BudgetExceededError.
      await this.failFromResponse('Expected 402 for compute fund quote', quoteResp);
    }

    const quoteData = await quoteResp.json() as {
      context: { quote_id: string; topped_up: string; total_budget: string };
      payment_request: { chain_id: number; token_address: string; amount: string; recipient: string };
    };

    this.log(`Compute fund quote: $${quoteData.payment_request.amount} to top up ${goalId}`);
    this.assertWithinBudget(quoteData.payment_request.amount);

    if (this._accessToken) {
      const fundResp = await this.retryAsCreditsSession(quoteData as unknown as Record<string, unknown>, path, payload, quoteData.context.quote_id);
      if (!fundResp.ok) await this.failFromResponse('Failed to fund compute goal', fundResp);
      const json = await fundResp.json() as { data: { goal_id: string; topped_up: number; total_budget: string; remaining: string } };
      return json.data;
    }

    const paymentInfo: PaymentInfo = {
      protocol: 'x402',
      network: `eip155:${quoteData.payment_request.chain_id}`,
      payTo: quoteData.payment_request.recipient,
      amount: quoteData.payment_request.amount,
      currency: 'USD',
      facilitator_url: this.baseUrl,
      token: { address: quoteData.payment_request.token_address, symbol: 'USDC', decimals: 6 }
    };

    const requirements = await this.getAcceptedRequirements(quoteResp, path, payload, quoteData.context.quote_id);
    let fundResp: Response;
    if (requirements.response) {
      fundResp = requirements.response;
    } else {
      const { accepted, resource, extensions } = requirements;
      paymentInfo.amount = this.chargeAmount(accepted, quoteData.payment_request.amount);
      const signed = await this.signPaymentAuthorization(paymentInfo, accepted, resource, extensions);
      fundResp = await this.makePaidRequest(signed, path, payload, quoteData.context.quote_id);
    }

    if (!fundResp.ok) {
      await this.failFromResponse('Failed to fund compute goal', fundResp);
    }

    const json = await fundResp.json() as { data: { goal_id: string; topped_up: number; total_budget: string; remaining: string } };
    return json.data;
  }

  /**
   * Add prepaid credits by paying the same amount in USDC via x402.
   *
   * Credits are what access-token (hosted MCP) sessions spend from. This is a
   * wallet-session operation: the wallet pays `amount` USDC on-chain and
   * `amount` lands on the agent's credit balance. A token session throws
   * before any request (credits cannot be bought with credits).
   *
   * @example
   * ```typescript
   * const r = await agent.topUpCredits(25);
   * console.log(r.credits_balance); // "25.000000"
   * ```
   */
  async topUpCredits(amount: number): Promise<CreditsTopUpResult> {
    this.assertWalletSession('top up credits');
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new ValidationError('amount must be a positive number', 'amount');
    }
    const path = '/v1/credits/top-up';
    const payload = { amount };
    // A top-up moves USDC out of the wallet like any other paid call, so the
    // configured budgets apply: sync first, pre-flight the amount before signing.
    await this.ensureBudgetsSynced();

    const quoteResp = await this.makeRequest(path, payload);
    if (quoteResp.status !== 402) {
      await this.failFromResponse('Expected 402 for credit top-up', quoteResp);
    }
    const quoteData = await quoteResp.json() as {
      payment_request: { chain_id: number; token_address: string; amount: string; recipient: string };
    };
    this.log(`Credit top-up: paying ${quoteData.payment_request.amount}`);

    const paymentInfo: PaymentInfo = {
      protocol: 'x402',
      network: `eip155:${quoteData.payment_request.chain_id}`,
      payTo: quoteData.payment_request.recipient,
      amount: quoteData.payment_request.amount,
      currency: 'USD',
      facilitator_url: this.baseUrl,
      token: { address: quoteData.payment_request.token_address, symbol: 'USDC', decimals: 6 },
    };
    // No quote id on this route: the 402 header carries the exact requirement.
    const { accepted, resource, extensions } = this.parsePaymentRequired(quoteResp.headers.get("payment-required"));
    paymentInfo.amount = this.chargeAmount(accepted, quoteData.payment_request.amount);
    const signed = await this.signPaymentAuthorization(paymentInfo, accepted, resource, extensions);
    const resp = await this.makePaidRequest(signed, path, payload);
    if (!resp.ok) {
      await this.failFromResponse('Credit top-up failed', resp);
    }
    const json = await resp.json() as { data: CreditsTopUpResult };
    return json.data;
  }


  /**
   * Get spend breakdown by category
   *
   * @example
   * ```typescript
   * const breakdown = await agent.spendBreakdown({ period: 30 });
   * console.log(`Total: $${breakdown.total}`);
   * for (const cat of breakdown.categories) {
   *   console.log(`${cat.category}: $${cat.total} (${cat.pct}%)`);
   * }
   * ```
   */
  async spendBreakdown(options?: { period?: number; subcategories?: boolean }): Promise<SpendBreakdown> {
    const qs = this.buildQuery({
      period: options?.period || undefined,
      subcategories: options?.subcategories === true ? true : undefined,
    });
    const response = await this.fetchApi(`${this.baseUrl}/v1/analytics/spend/breakdown${qs ? `?${qs}` : ''}`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to get spend breakdown', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return response.json() as Promise<SpendBreakdown>;
  }

  /**
   * Get Return on Cognitive Spend (RoCS)
   *
   * @example
   * ```typescript
   * const result = await agent.rocs({ period: 30 });
   * console.log(`RoCS: ${result.rocs}x (spent $${result.total_spend}, generated $${result.total_value})`);
   * ```
   */
  async rocs(options?: { period?: number }): Promise<RoCSResult> {
    const qs = this.buildQuery({ period: options?.period || undefined });
    const response = await this.fetchApi(`${this.baseUrl}/v1/analytics/rocs${qs ? `?${qs}` : ''}`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to get RoCS', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return response.json() as Promise<RoCSResult>;
  }

  /**
   * List receipts with optional filtering
   *
   * Paginate with `limit`/`offset`, or page through an explicit time window with
   * `since`/`until` (ISO string or Date) - useful for reaching receipts older than
   * the server's 100-row cap when tagging value weeks after the originating call.
   *
   * @example
   * ```typescript
   * const result = await agent.receiptsList({ period: 7, category: 'communication' });
   * for (const r of result.receipts) {
   *   console.log(`${r.subcategory}: $${r.amount_usdc}`);
   * }
   *
   * // Reach an older receipt by time window:
   * const old = await agent.receiptsList({ since: '2026-05-01', until: '2026-05-31', limit: 100 });
   * ```
   */
  async receiptsList(options?: {
    period?: number;
    category?: 'data' | 'verification' | 'communication' | 'commerce' | 'infrastructure' | 'agent_to_agent';
    limit?: number;
    offset?: number;
    since?: string | Date;
    until?: string | Date;
  }): Promise<ReceiptsListResult> {
    const toIso = (d?: string | Date) => (d instanceof Date ? d.toISOString() : d) || undefined;
    const qs = this.buildQuery({
      period: options?.period || undefined,
      category: options?.category || undefined,
      limit: options?.limit || undefined,
      offset: options?.offset || undefined,
      since: toIso(options?.since),
      until: toIso(options?.until),
    });
    const response = await this.fetchApi(`${this.baseUrl}/v1/analytics/receipts${qs ? `?${qs}` : ''}`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to list receipts', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return response.json() as Promise<ReceiptsListResult>;
  }

  /**
   * Tag value for RoCS computation.
   *
   * Three ways to address the value:
   * - `rcpt_…` receipt id (from `result.receipt_id` or `receiptsList`), or
   * - the `request_id` returned by the originating tool call (`result.request_id`,
   *   resolved server-side via `Receipt.job_id`) - annotate without a list lookup, or
   * - a `goalId` correlation key - attributes a whole *cadence* outcome (the email,
   *   the follow-ups, the find/verify/enrich calls that share `decisionContext.goalId`)
   *   in one call. The value is recorded once in the outcome ledger, so it can't
   *   double-count across the cadence's receipts. Read it back with `rocsByGoal()`.
   *
   * @example
   * ```typescript
   * // By receipt id:
   * await agent.tagReceiptValue('rcpt_01HX...', { type: 'revenue', amount: 5.00, label: 'Sale from lead' });
   *
   * // By the request_id you already kept from the call:
   * const r = await agent.personEmailStatus({ email: 'x@y.com' });
   * await agent.tagReceiptValue({ requestId: r.request_id }, { type: 'lead', amount: 1 });
   *
   * // By cadence correlation key - one call attributes a closed deal to the whole sequence:
   * await agent.tagReceiptValue({ goalId: 'goal_q2_acme' }, { type: 'revenue', amount: 5000, label: 'Closed deal' });
   * ```
   */
  async tagReceiptValue(
    ref: string | { receiptId?: string; requestId?: string; goalId?: string },
    valueTag: { type: string; amount?: number; label?: string },
  ): Promise<void> {
    this.validate(valueTag.type, 'valueTag.type');

    if (typeof ref === 'object' && ref.goalId && !ref.receiptId && !ref.requestId) {
      const response = await this.fetchApi(`${this.baseUrl}/v1/analytics/outcomes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
        body: JSON.stringify({ goal_id: ref.goalId, ...valueTag }),
      });
      if (!response.ok) {
        throw new ToolError('Failed to record outcome value', response.status, await response.text(), response.headers.get('retry-after'));
      }
      return;
    }

    const id = typeof ref === 'string' ? ref : (ref.receiptId ?? ref.requestId);
    this.validate(id, 'receiptId/requestId/goalId');

    const response = await this.fetchApi(`${this.baseUrl}/v1/analytics/receipts/${id}/value`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
      body: JSON.stringify(valueTag)
    });

    if (response.status === 404) {
      throw new ToolError('Receipt not found', 404, 'Receipt not found or not owned by this agent');
    }
    if (!response.ok) {
      throw new ToolError('Failed to tag receipt value', response.status, await response.text(), response.headers.get('retry-after'));
    }
  }

  /**
   * Per-cadence RoCS grouped by `decisionContext.goalId`. `value` counts only
   * confirmed portions of receipt tags and outcomes; `pending_value` includes remainders.
   *
   * @example
   * ```typescript
   * const { goals } = await agent.rocsByGoal({ period: 30 });
   * for (const g of goals) {
   *   console.log(`${g.goal_id}: spent $${g.spend}, earned $${g.value} (RoCS ${g.rocs}x)`);
   * }
   *
   * // Just this cadence:
   * const { goals: [deal] } = await agent.rocsByGoal({ goalId: 'goal_q2_acme' });
   * ```
   */
  async rocsByGoal(options?: { period?: number; goalId?: string }): Promise<RoCSByGoalResult> {
    const qs = this.buildQuery({ period: options?.period || undefined, goal_id: options?.goalId || undefined });
    const response = await this.fetchApi(`${this.baseUrl}/v1/analytics/rocs/by-goal${qs ? `?${qs}` : ''}`, {
      headers: await this.signedReadHeaders()
    });

    if (!response.ok) {
      throw new ToolError('Failed to get RoCS by goal', response.status, await response.text(), response.headers.get('retry-after'));
    }
    return response.json() as Promise<RoCSByGoalResult>;
  }


  private log(msg: string): void {
    if (this.debug) this.logger(`[OneShot] ${msg}`);
  }

  private validate(value: unknown, field: string): void {
    if (!value) throw new ValidationError(`${field} is required`, field);
  }

  private headers(): Record<string, string> {
    return {
      ...this._defaultHeaders,
      ...(this._stagingKey ? { 'X-Staging-Key': this._stagingKey } : {}),
      'X-Agent-ID': this.provider.address,
      'X-OneShot-SDK-Version': SDK_VERSION,
      ...(this._accessToken ? { Authorization: `Bearer ${this._accessToken}` } : {}),
    };
  }

  /** Submit a wallet-proven application. Approval is performed by the staging operator. */
  async applyForStaging(contact: string, purpose: string): Promise<{ wallet: string; status: string; created_at: string }> {
    return this.stagingOnboarding('POST', '/applications', { contact, purpose });
  }

  async getStagingApplication(): Promise<{ wallet: string; status: string; tester_id: string | null; daily_micros: number | null; tools: string[] | null; expires_at: string | null; active: boolean | null }> {
    return this.stagingOnboarding('GET', '/applications/me');
  }

  /** Rotates the wallet's staging key and installs it on this SDK instance. */
  async obtainStagingKey(): Promise<string> {
    const result = await this.stagingOnboarding('POST', '/credential', {});
    this._stagingKey = result.staging_key;
    return result.staging_key;
  }

  private async stagingOnboarding(method: string, path: string, body?: Record<string, unknown>): Promise<any> {
    if (this._accessToken) throw new Error('Staging onboarding requires a wallet signer');
    const digest = ethers.sha256(ethers.toUtf8Bytes(JSON.stringify(body ?? {}))).slice(2);
    const signal = AbortSignal.timeout(10_000);
    const headers = await abortable(
      this.signedReadHeaders(`staging:${method}:${path}:${digest}`, undefined, { signal }),
      signal,
    );
    signal.throwIfAborted();
    if (!headers['x-agent-proof']) throw new Error('Could not sign staging application');
    const response = await this.fetchApi(`${this.baseUrl}/v1/staging${path}`, {
      method, headers: { ...headers, 'Content-Type': 'application/json' },
      signal,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json() as any;
    if (!response.ok) throw new Error(result.error ?? `Staging request failed (${response.status})`);
    return result;
  }

  /** True for access-token sessions: credits-only, never signs. */
  get isAccessTokenSession(): boolean {
    return this._accessToken !== undefined;
  }

  /** Auth headers plus Content-Type for JSON-body requests. */
  private jsonHeaders(): Record<string, string> {
    return { 'Content-Type': 'application/json', ...this.headers() };
  }

  /** Signed, single-use proofs bind requests to the wallet; an address alone cannot authenticate reads.
   * Signing failure falls back to plain headers with a one-time warning. */
  private async signedReadHeaders(
    scope: string = 'read',
    domainName: string = 'OneShot Agent Auth',
    options?: { signal?: AbortSignal; maxAttempts?: number; optionalRefresh?: boolean; skipLocalRefresh?: boolean },
  ): Promise<Record<string, string>> {
    // Caller defaults must never impersonate a generated proof on optional-refresh fallback.
    const base = Object.fromEntries(
      Object.entries(this.headers()).filter(([name]) => name.toLowerCase() !== 'x-agent-proof'),
    );
    // The bearer token already binds the request to the agent (and is
    // revocable); the API accepts it in place of the signed proof.
    if (this._accessToken || options?.signal?.aborted) return base;
    const maxAttempts = options?.skipLocalRefresh ? 1 : (options?.maxAttempts ?? 2);
    const withProof = (proof: string, spent: boolean): Record<string, string> => {
      const headers: ProofHeaders = { ...base, 'x-agent-proof': proof };
      if (options?.skipLocalRefresh) headers[LOCAL_REFRESH_STATE] = 'disabled';
      else if (spent) headers[LOCAL_REFRESH_STATE] = 'spent';
      return headers;
    };
    let lastProof: string | undefined;
    let refreshSpent = false;
    try {
      const agent = this.provider.address;
      const clockOffset = () => (domainName === 'OneShot Agent Auth' ? this.proofClockOffsetSec : 0);
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const issuedAt = Math.floor(Date.now() / 1000) + clockOffset();
        const nonce = ethers.hexlify(ethers.randomBytes(32));
        const signature = await this.provider.signTypedData(
          // Separate EIP-712 domains prevent proof replay across services with independent nonce stores.
          { name: domainName, version: '1' },
          {
            AgentReadAuth: [
              { name: 'agent', type: 'address' },
              { name: 'scope', type: 'string' },
              { name: 'issuedAt', type: 'uint256' },
              { name: 'nonce', type: 'bytes32' },
            ],
          },
          { agent, scope, issuedAt, nonce },
        );
        const json = JSON.stringify({ agent, scope, issuedAt, nonce, signature });
        lastProof = typeof Buffer !== 'undefined' ? Buffer.from(json).toString('base64') : btoa(json);
        if (attempt > 0) refreshSpent = true;
        const ageSec = Math.floor(Date.now() / 1000) + clockOffset() - issuedAt;
        if (
          attempt + 1 < maxAttempts
          && !options?.signal?.aborted
          && (ageSec > LOCAL_PROOF_MAX_AGE_SEC || ageSec < -LOCAL_PROOF_MAX_FUTURE_SEC)
        ) {
          continue;
        }
        return withProof(lastProof, refreshSpent);
      }
      return lastProof ? withProof(lastProof, refreshSpent) : base;
    } catch (err) {
      if (lastProof) {
        this.log(`Failed to re-sign read proof (using previous proof): ${err}`);
        return withProof(lastProof, true);
      }
      if (options?.optionalRefresh || options?.signal?.aborted) {
        this.log(`Failed to re-sign read proof (keeping prior state): ${err}`);
        return base;
      }
      // Warn once even without debug so a failed proof explains the ensuing authentication failure.
      if (!this.readProofWarned) {
        this.readProofWarned = true;
        this.logger(`[OneShot] Warning: could not sign the x-agent-proof read proof, so requests go without it and will be rejected where the API enforces proofs. Pass a signer that supports signTypedData, or use an access token. Cause: ${err}`);
      } else {
        this.log(`Failed to sign read proof (continuing without): ${err}`);
      }
      return base;
    }
  }

  /** Retry a clock-window refusal once using the API's server_time, or a spent nonce on GET/HEAD.
   * The refusal is read at the top level or inside a JSON-RPC error's data.
   * Never retry a spent nonce on a write: the first delivery may already have executed it.
   * Callers supply replayable JSON bodies and retain their original abort/deadline signal. */
  private async fetchApi(url: string, init: RequestInit, options?: { singleAttempt?: boolean; subscription?: boolean }): Promise<Response> {
    let requestHeaders = init.headers;
    let refreshState: ProofHeaders[typeof LOCAL_REFRESH_STATE];
    if (requestHeaders && typeof requestHeaders === 'object' && !(requestHeaders instanceof Headers) && !Array.isArray(requestHeaders)) {
      const tagged = requestHeaders as ProofHeaders;
      if (LOCAL_REFRESH_STATE in tagged) {
        refreshState = tagged[LOCAL_REFRESH_STATE];
        // Strip the internal symbol before Headers/fetch construction, which rejects Symbol keys.
        requestHeaders = Object.fromEntries(Object.entries(requestHeaders));
      }
    }
    let proof = new Headers(requestHeaders).get('x-agent-proof');
    let origin: string | undefined;
    let sameOrigin = false;
    try {
      origin = new URL(this.baseUrl).origin;
      sameOrigin = new URL(url).origin === origin;
    } catch { sameOrigin = false; }
    if (proof && !refreshState && !this._accessToken && sameOrigin) {
      const parsed = OneShot.decodeProof(proof);
      if (parsed?.issuedAt !== undefined) {
        const ageSec = Math.floor(Date.now() / 1000) + this.proofClockOffsetSec - parsed.issuedAt;
        if (ageSec > LOCAL_PROOF_MAX_AGE_SEC || ageSec < -LOCAL_PROOF_MAX_FUTURE_SEC) {
          init.signal?.throwIfAborted();
          const signing = this.signedReadHeaders(parsed.scope, undefined, {
            signal: init.signal ?? undefined,
            maxAttempts: 1,
            optionalRefresh: true,
          });
          const refreshed = await (init.signal ? untilAborted(signing, init.signal) : signing);
          init.signal?.throwIfAborted();
          if (refreshed['x-agent-proof']) {
            const freshHeaders = new Headers(requestHeaders);
            freshHeaders.set('x-agent-proof', refreshed['x-agent-proof']);
            requestHeaders = freshHeaders;
            proof = refreshed['x-agent-proof'];
          }
        }
      }
    }
    init.signal?.throwIfAborted();
    // Disable connection reuse where supported to prevent transport retries from replaying a single-use proof.
    // Browsers control their own pooling; only replayed reads can be safely retried there.
    const deliver = (headers: RequestInit['headers']) =>
      fetch(url, proof || options?.singleAttempt
        ? { ...init, headers: OneShot.singleDelivery(headers), keepalive: false }
        : (headers === init.headers ? init : { ...init, headers }));
    let response = await deliver(requestHeaders);
    if (options?.singleAttempt || response.status !== 401 || !proof || this._accessToken) return response;
    if (!sameOrigin || (response.url && new URL(response.url).origin !== origin)) return response;

    const refusalText = options?.subscription ? await readSubscriptionBody(response, init.signal) : undefined;
    if (refusalText !== undefined) response = new Response(refusalText, response);
    let scope: string;
    let serverTime: number | undefined;
    try {
      type Refusal = { error?: unknown; message?: unknown; server_time?: unknown };
      const json = (refusalText === undefined ? await response.clone().json() : JSON.parse(refusalText)) as (Refusal & { jsonrpc?: unknown }) | null;
      // A2A reports the proof middleware's refusal as the data of a JSON-RPC error.
      const wrapped = json?.jsonrpc === '2.0' ? (json.error as { data?: Refusal | null } | null)?.data : undefined;
      const body = wrapped ?? json;
      if (body?.error !== 'proof_required' || typeof body.message !== 'string') return response;
      const prefix = 'This endpoint requires a signed agent proof (x-agent-proof): ';
      const reason = body.message.startsWith(prefix) ? body.message.slice(prefix.length) : '';
      const clockRefusal = reason === 'proof expired' || reason === 'proof issued in the future';
      const method = (init.method ?? 'GET').toUpperCase();
      const replayedRead = reason === 'proof nonce already used (replay)' && (method === 'GET' || method === 'HEAD');
      if (!clockRefusal && !replayedRead) return response;
      if (clockRefusal) {
        if (typeof body.server_time !== 'number' || !Number.isSafeInteger(body.server_time) || body.server_time <= 0) return response;
        serverTime = body.server_time;
      }
      const sent = OneShot.decodeProof(proof);
      if (!sent) return response;
      scope = sent.scope;
    } catch { return response; }

    init.signal?.throwIfAborted();
    if (serverTime !== undefined) this.proofClockOffsetSec = serverTime - Math.floor(Date.now() / 1000);
    // A signer that never answers must not outlive the caller's abort or deadline.
    const signing = this.signedReadHeaders(scope, undefined, {
      signal: init.signal ?? undefined,
      optionalRefresh: true,
      skipLocalRefresh: refreshState === 'disabled',
    });
    const refreshed = await (init.signal ? untilAborted(signing, init.signal) : signing);
    init.signal?.throwIfAborted();
    if (!refreshed['x-agent-proof']) return response;
    const retryHeaders = new Headers(requestHeaders); // Keep the caller's headers intact.
    retryHeaders.set('x-agent-proof', refreshed['x-agent-proof']);
    return deliver(retryHeaders);
  }

  private static decodeProof(proof: string): { scope: string; issuedAt?: number } | undefined {
    try {
      const sent = JSON.parse(typeof Buffer !== 'undefined' ? Buffer.from(proof, 'base64').toString('utf-8') : atob(proof));
      if (typeof sent?.scope !== 'string') return undefined;
      const issuedAt = typeof sent.issuedAt === 'number' && Number.isFinite(sent.issuedAt) ? sent.issuedAt : undefined;
      return { scope: sent.scope, issuedAt };
    } catch { return undefined; }
  }

  /** The caller's headers plus `Connection: close`, in the caller's own shape (a plain record stays a record).
   * Runtimes that treat `Connection` as a forbidden request header (browsers) drop it silently; nothing throws. */
  private static singleDelivery(headers: RequestInit['headers']): RequestInit['headers'] {
    if (headers instanceof Headers || Array.isArray(headers)) {
      const copy = new Headers(headers);
      copy.set('connection', 'close');
      return copy;
    }
    return { ...Object.fromEntries(Object.entries(headers ?? {}).filter(([name]) => name.toLowerCase() !== 'connection')), Connection: 'close' };
  }

  /** Skip null/undefined query values; callers must explicitly omit other unwanted falsy values. */
  private buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v != null) qs.set(k, String(v));
    }
    return qs.toString();
  }

  /** Sync budgets lazily because signing is async; concurrent calls share the cached promise.
   * Fail closed until the server confirms the budget, and clear failed syncs so the next call retries. */
  private async ensureBudgetsSynced(): Promise<void> {
    if (!this._budgets && !this._alertEmail) return;
    if (this._budgetSync) return this._budgetSync;

    const attempt = (async () => {
      const body: Record<string, unknown> = {};
      if (this._budgets?.daily !== undefined) body.daily = this._budgets.daily;
      if (this._budgets?.perTransaction !== undefined) body.per_transaction = this._budgets.perTransaction;
      if (this._budgets?.alertAt !== undefined) body.alert_at = this._budgets.alertAt;
      if (this._budgets?.pauseAt !== undefined) body.pause_at = this._budgets.pauseAt;
      if (this._alertEmail !== undefined) body.alert_email = this._alertEmail;

      let response: Response;
      try {
        response = await this.fetchApi(`${this.baseUrl}/v1/agents/me/budgets`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write', undefined, { skipLocalRefresh: true })) },
          body: JSON.stringify(body),
        });
      } catch (err) {
        throw new BudgetSyncError(`Could not sync spend budget (network): ${err}`);
      }
      if (!response.ok) {
        const text = await response.text();
        throw new BudgetSyncError(`Could not sync spend budget (${response.status}): ${text}`, response.status, text, response.headers.get('retry-after'));
      }
      this.log('Budget synced');
    })();

    this._budgetSync = attempt;
    try {
      await attempt;
    } catch (err) {
      this._budgetSync = undefined;
      this.log(`${(err as Error).message} — paid call refused until the budget is confirmed`);
      throw err;
    }
  }

  /** Fail oversized calls locally before a round-trip; the server also enforces shared daily spend. */
  private assertWithinBudget(total: string): void {
    const cap = this._budgets?.perTransaction;
    if (!cap || cap <= 0) return;
    const amount = parseFloat(total);
    if (Number.isFinite(amount) && amount > cap) {
      throw new BudgetExceededError(
        `Quote $${total} exceeds this agent's per-transaction budget of $${cap}`,
        'per_transaction',
        cap,
        undefined,
        amount,
      );
    }
  }

  /**
   * Current spend budget and today's utilization.
   *
   * @example
   * ```typescript
   * const b = await agent.budgets();
   * console.log(`${b.spent_today_usdc} of ${b.daily_usdc} spent, resets ${b.resets_at}`);
   * ```
   */
  /** Signed-proof JSON request to a free agent route; returns `data`. Errors map through failFromResponse.
   * `snapshotBody` sends the body as it was when the call was made, whatever the caller does to it while the wallet signs. */
  private async agentJson<T>(path: string, method: string, body?: unknown, scope: 'read' | 'write' = 'read', signal?: AbortSignal, snapshotBody = false): Promise<T> {
    const request = signal ? deadlineScope(signal, 30_000) : undefined;
    const read = <U>(work: Promise<U>) => request ? abortable(work, request.signal) : work;
    try {
      request?.signal.throwIfAborted();
      const hasBody = body !== undefined && method !== 'GET';
      // An approval or a policy must not change between the call and its delivery, so it is serialized before the signing wait.
      const snapshot = snapshotBody && hasBody ? JSON.stringify(body) : undefined;
      const headers = await read(this.signedReadHeaders(scope, undefined, { signal: request?.signal }));
      request?.signal.throwIfAborted();
      const response = await read(this.fetchApi(`${this.baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        ...(hasBody ? { body: snapshot ?? JSON.stringify(body) } : {}),
        signal: request?.signal ?? AbortSignal.timeout(30_000),
      }));
      request?.signal.throwIfAborted();
      if (!response.ok) await read(this.failFromResponse(`${method} ${path.split('?')[0]} failed`, response));
      const json = await read(response.json()) as { data?: T };
      return (json && typeof json === 'object' && 'data' in json ? json.data : json) as T;
    } finally {
      request?.close();
    }
  }

  /** Saved outbound preference and the catalog for each call profile. */
  voicePreference() {
    return this.agentJson<{ voice: string; profiles: Record<string, string[]> }>('/v1/agents/me/voice', 'GET');
  }

  /** Pass auto to clear the agent's preference and follow the caller identity. */
  setVoicePreference(voice: string) {
    this.assertWalletSession('change the saved voice');
    return this.agentJson<{ voice: string }>('/v1/agents/me/voice', 'PUT', { voice }, 'write');
  }

  async budgets(): Promise<AgentBudgetStatus> {
    const response = await this.fetchApi(`${this.baseUrl}/v1/agents/me/budgets`, {
      headers: await this.signedReadHeaders(),
    });
    if (!response.ok) {
      throw new ToolError('Failed to fetch budgets', response.status, await response.text(), response.headers.get('retry-after'));
    }
    const body = await response.json() as { data?: AgentBudgetStatus };
    return (body.data ?? body) as AgentBudgetStatus;
  }


  private assertWalletSession(action: string): void {
    if (this._accessToken) {
      throw new ValidationError(`Access tokens cannot ${action}; use a wallet session`, 'accessToken');
    }
  }

  /**
   * Mint an access token for this agent: a revocable, credits-only credential
   * for code that runs where the wallet key cannot be (hosted MCP clients,
   * cloud runners). The plaintext is returned once and never stored.
   *
   * @example
   * ```typescript
   * const { token } = await agent.createAccessToken({ name: 'grok-bot' });
   * // hand `token` to the hosted client; it uses OneShot.create({ accessToken: token })
   * ```
   */
  async createAccessToken(opts: { name?: string; expires_in_days?: number } = {}): Promise<AccessTokenCreated> {
    this.assertWalletSession('mint access tokens');
    const response = await this.fetchApi(`${this.baseUrl}/v1/agents/me/access-tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await this.signedReadHeaders('write')) },
      body: JSON.stringify({ ...(opts.name !== undefined ? { name: opts.name } : {}), ...(opts.expires_in_days !== undefined ? { expires_in_days: opts.expires_in_days } : {}) }),
    });
    if (!response.ok) throw new ToolError('Failed to create access token', response.status, await response.text(), response.headers.get('retry-after'));
    const body = await response.json() as { data: AccessTokenCreated };
    return body.data;
  }

  /** List this agent's access tokens (prefix, label, last use, spend today - never the token). */
  async listAccessTokens(opts: { activeOnly?: boolean } = {}): Promise<AccessTokenInfo[]> {
    this.assertWalletSession('list access tokens');
    const response = await this.fetchApi(`${this.baseUrl}/v1/agents/me/access-tokens${opts.activeOnly ? '?active=true' : ''}`, {
      headers: await this.signedReadHeaders(),
    });
    if (!response.ok) throw new ToolError('Failed to list access tokens', response.status, await response.text(), response.headers.get('retry-after'));
    const body = await response.json() as { data: { tokens: AccessTokenInfo[] } };
    return body.data.tokens;
  }

  /** Revoke an access token. Sessions using it fail with 401 from the next request. */
  async revokeAccessToken(id: string): Promise<{ id: string; revoked_at: string }> {
    this.assertWalletSession('revoke access tokens');
    this.validate(id, 'id');
    const response = await this.fetchApi(`${this.baseUrl}/v1/agents/me/access-tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: await this.signedReadHeaders('write'),
    });
    if (!response.ok) throw new ToolError('Failed to revoke access token', response.status, await response.text(), response.headers.get('retry-after'));
    const body = await response.json() as { data: { id: string; revoked_at: string } };
    return body.data;
  }

  /** Local fast-fail guard for both quote totals and resolved payment charges. */
  private assertWithinMaxCost(total: string, maxCost?: number): void {
    if (maxCost && parseFloat(total) > maxCost) {
      throw new OneShotError(`Quote $${total} exceeds maxCost $${maxCost}`);
    }
  }

  /** Ask the API to enforce the caller's cap before payment, in addition to the local quote check. */
  /** A 402 on the paid retry is a payment rejection, not a quote; expose its cause as PaymentError. */
  private async failFromResponse(message: string, response: Response): Promise<never> {
    const text = await response.text();
    const credits = response.status === 402 ? this.parseInsufficientCredits(text) : undefined;
    if (credits) throw credits;
    const ambiguous = response.status === 500 ? this.parseSettlementAmbiguous(text) : undefined;
    if (ambiguous) throw ambiguous;
    const rejection = [402, 500].includes(response.status) ? this.parsePaymentRejection(text) : undefined;
    if (rejection) throw rejection;
    const policy = response.status === 403 ? this.parsePolicyRejection(text) : undefined;
    if (policy) throw policy;
    const budget = response.status === 403 ? this.parseBudgetRejection(text) : undefined;
    if (budget) throw budget;
    throw new ToolError(message, response.status, text, response.headers.get('retry-after'));
  }

  /**
   * Map a 402 `insufficient_credits` body (access-token sessions) onto a typed
   * error. Any other 402 falls through to the payment-rejection / quote parse.
   */
  private parseInsufficientCredits(text: string | Record<string, unknown>): InsufficientCreditsError | undefined {
    let body: any;
    try { body = typeof text === 'string' ? JSON.parse(text) : text; } catch { return undefined; }
    if (!body || body.error !== 'insufficient_credits') return undefined;
    const num = (v: unknown) => (typeof v === 'string' || typeof v === 'number') && Number.isFinite(parseFloat(String(v))) ? parseFloat(String(v)) : undefined;
    return new InsufficientCreditsError(
      body.message ?? 'Credit balance does not cover this call',
      num(body.required_usdc),
      num(body.credits_balance),
      num(body.shortfall_usdc),
    );
  }

  /** Token sessions never sign: retry the quote against credits and let the server ledger decide sufficiency. */
  private async retryAsCreditsSession(
    body: Record<string, unknown> | undefined,
    endpoint: string,
    payload: Record<string, unknown>,
    quoteId?: string,
    signal?: AbortSignal,
    timeoutMs?: number,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    const credits = body ? this.parseInsufficientCredits(body) : undefined;
    if (credits) throw credits;
    const qid = quoteId ?? (body as { context?: { quote_id?: string } } | undefined)?.context?.quote_id;
    if (!qid) {
      const amount = (body as { payment_request?: { amount?: string } } | undefined)?.payment_request?.amount;
      throw new InsufficientCreditsError(
        `Credits do not cover ${amount ? `$${amount}` : 'this call'}; top up credits or use a wallet session`,
        amount ? parseFloat(amount) : undefined,
      );
    }
    this.log(`Access-token session: retrying quote ${qid} against credits`);
    const retry = await this.makeRequest(endpoint, payload, undefined, qid, signal, timeoutMs, extraHeaders);
    if (retry.status === 402) await this.failFromResponse('Credits do not cover this call', retry);
    return retry;
  }

  /** GET /v1/agents/me with the token, for OneShot.create({ accessToken }) without an address. */
  private static async resolveTokenAddress(config: OneShotConfig): Promise<string> {
    const TOKEN_RESOLVE_TIMEOUT_MS = 10_000;
    const baseUrl = config.baseUrl ?? BASE_URL;
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/v1/agents/me`, {
        headers: {
          ...(config.defaultHeaders ?? {}),
          ...(config.stagingKey ? { 'X-Staging-Key': config.stagingKey } : {}),
          Authorization: `Bearer ${config.accessToken}`,
          'X-OneShot-SDK-Version': SDK_VERSION,
        },
        // Bounded: with no signal, Node's fetch can wait minutes on a hung
        // connection and OneShot.create() would hang with it.
        signal: AbortSignal.timeout(TOKEN_RESOLVE_TIMEOUT_MS),
      });
    } catch (err) {
      throw new ToolError(`Could not resolve the access token's agent (network): ${err}`, 0, String(err));
    }
    if (!response.ok) {
      throw new ToolError('Could not resolve the access token\'s agent', response.status, await response.text(), response.headers.get('retry-after'));
    }
    const json = await response.json() as { data?: { wallet_address?: string } };
    const address = json.data?.wallet_address;
    if (!address) throw new ToolError('GET /v1/agents/me returned no wallet_address', response.status, JSON.stringify(json), response.headers.get('retry-after'));
    return address;
  }

  /**
   * Map a 403 `budget_exceeded` body onto a typed error, so callers can catch
   * "my own budget stopped this" separately from an auth failure or a payment
   * rejection. Any other 403 falls through to ToolError.
   */
  /** 403 from the action-policy gate: held for approval, or denied. */
  private parsePolicyRejection(text: string): ApprovalRequiredError | ActionDeniedError | undefined {
    let body: any;
    try { body = JSON.parse(text); } catch { return undefined; }
    if (body?.error === 'approval_required' && typeof body.approval_id === 'string') {
      return new ApprovalRequiredError(body.message ?? 'This call needs a human approval', body.approval_id, body.approval, body.approval?.policy_rule ?? undefined);
    }
    if (body?.error === 'action_denied_by_policy') {
      return new ActionDeniedError(body.message ?? 'Denied by the action policy', body.rule);
    }
    return undefined;
  }

  private parseBudgetRejection(text: string): BudgetExceededError | undefined {
    try {
      const body = JSON.parse(text) as {
        error?: string;
        message?: string;
        budget?: { reason?: string; cap?: string; spent?: string; charge?: string; resets_at?: string };
      };
      if (body.error !== 'budget_exceeded') return undefined;
      const b = body.budget ?? {};
      return new BudgetExceededError(
        body.message ?? 'Agent spend budget exceeded',
        b.reason === 'per_transaction' || b.reason === 'daily' ? b.reason : undefined,
        b.cap !== undefined ? parseFloat(b.cap) : undefined,
        b.spent !== undefined ? parseFloat(b.spent) : undefined,
        b.charge !== undefined ? parseFloat(b.charge) : undefined,
        b.resets_at,
      );
    } catch {
      return undefined;
    }
  }

  /** A 500 `settlement_ambiguous`: the payment may be spent, so the caller must not sign another for this call. */
  private parseSettlementAmbiguous(text: string): SettlementAmbiguousError | undefined {
    let body: { error?: unknown; settlement_id?: unknown };
    try { body = JSON.parse(text); } catch { return undefined; }
    if (body?.error !== 'settlement_ambiguous') return undefined;
    const settlementId = typeof body.settlement_id === 'string' ? body.settlement_id : undefined;
    return new SettlementAmbiguousError(
      `Payment may have gone through. Don't pay again; if it landed and the call did not run, it is credited to your account.${settlementId ? ` [settlement ${settlementId}]` : ''}`,
      settlementId,
    );
  }

  private parsePaymentRejection(text: string): PaymentError | undefined {
    let data: {
      error?: string;
      reason?: string;
      message?: string;
      expected?: { amount?: string; asset?: string; network?: string; pay_to?: string };
      received?: { amount?: string };
      quote_id?: string;
      payment_attempt_id?: string;
      stage?: string;
      diagnostics?: import('./errors').PaymentDiagnostics;
    };
    try {
      data = JSON.parse(text);
    } catch {
      return undefined;
    }
    if (!['payment_verification_failed', 'payment_processing_error'].includes(data?.error ?? '')) return undefined;

    const reason = data.reason || 'unknown';
    const expectedAmount = data.expected?.amount;
    const receivedAmount = data.received?.amount;
    const detail = [
      expectedAmount ? `expected $${expectedAmount}` : null,
      receivedAmount ? `signed $${receivedAmount}` : null,
    ].filter(Boolean).join(', ');

    return new PaymentError(
      `payment rejected: ${reason}${detail ? ` — ${detail}` : ''}${data.message ? ` (${data.message})` : ''}${data.payment_attempt_id ? ` [payment attempt ${data.payment_attempt_id}]` : ''}`,
      reason,
      {
        amount: expectedAmount,
        asset: data.expected?.asset,
        network: data.expected?.network,
        payTo: data.expected?.pay_to,
      },
      { amount: receivedAmount },
      data.quote_id,
      data.payment_attempt_id,
      data.stage,
      data.diagnostics,
      data.error === 'payment_verification_failed' ? 'refused_before_payment' : 'unknown',
    );
  }

  /** Decimal USDC to sign, from the authoritative PAYMENT-REQUIRED header (atomic units); the legacy body
   * is used only when the header's amount is unparseable. Without a usable header there is no payee, so
   * only a zero (credits-covered) charge may proceed. */
  private chargeAmount(accepted: { amount?: string }, bodyAmount?: string): string {
    if (MISSING_REQUIREMENTS.has(accepted)) {
      if (bodyAmount != null && parseFloat(bodyAmount) > 0) {
        throw new PaymentError(
          `The server asked for $${bodyAmount} but sent no PAYMENT-REQUIRED header; refusing to sign`,
          'missing_payment_requirements', undefined, { amount: bodyAmount },
        );
      }
      return '0';
    }
    if (accepted?.amount == null || !/^\d+$/.test(String(accepted.amount))) {
      return bodyAmount ?? '0';
    }
    const fromHeader = ethers.formatUnits(accepted.amount, 6);
    // Preserve the body's amount formatting when it agrees with the authoritative header.
    if (bodyAmount != null && parseFloat(bodyAmount) === parseFloat(fromHeader)) {
      return bodyAmount;
    }
    return fromHeader;
  }

  private maxCostHeader(maxCost?: number): Record<string, string> | undefined {
    if (maxCost !== undefined && !Number.isFinite(maxCost)) {
      throw new ValidationError('maxCost must be finite', 'maxCost');
    }
    if (!maxCost || maxCost <= 0) return undefined;
    return { 'X-Max-Cost-USDC': maxCost.toString() };
  }

  /** Send the idempotency key on both legs so retries cannot double-charge or repeat the action. */
  private idempotencyHeader(idempotencyKey?: string): Record<string, string> | undefined {
    if (!idempotencyKey) return undefined;
    return { 'Idempotency-Key': idempotencyKey };
  }

  /** X-Approval-Id, sent on both legs; the server reads it only on the paid leg. */
  private approvalHeader(approvalId?: string): Record<string, string> | undefined {
    if (!approvalId) return undefined;
    return { 'X-Approval-Id': approvalId };
  }

  private async readReliabilityJson<T>(path: string, signed: boolean, allowDegraded = false): Promise<T> {
    const scope = deadlineScope(undefined, signed ? 10_000 : 5_000);
    try {
      return await abortable((async () => {
        const headers = signed ? await this.signedReadHeaders('read', undefined, { signal: scope.signal }) : undefined;
        if (scope.signal.aborted) throw new OneShotError('Read deadline exceeded');
        const response = await this.fetchApi(`${this.baseUrl}${path}`, { headers, signal: scope.signal });
        if (!response.ok && !(allowDegraded && response.status === 503)) await this.failFromResponse('Reliability read failed', response);
        return await response.json() as T;
      })(), scope.signal);
    } finally { scope.close(); }
  }

  /** Recover a durable submission or generic keyed result without another quote or payment. */
  async recoverRequest(options: { endpoint: DurableRecoveryEndpoint; idempotencyKey: string }): Promise<{ request_id: string; receipt_id: string; status: string; settlement_status: string; idempotency_key?: string; amount_usdc?: string }>;
  async recoverRequest(options: { endpoint: RecoveryEndpoint; idempotencyKey: string }): Promise<RecoveryResponse>;
  async recoverRequest(options: { endpoint: RecoveryEndpoint; idempotencyKey: string }): Promise<RecoveryResponse> {
    const query = new URLSearchParams({ endpoint: options.endpoint, key: options.idempotencyKey });
    return this.readReliabilityJson(`/v1/submissions/recover?${query}`, true);
  }

  async getServiceStatus(): Promise<{ status: 'healthy' | 'degraded'; observed_at: string; dependencies: Record<string, unknown> }> {
    return this.readReliabilityJson('/v1/status', false, true);
  }

  /** Read an uncertain payment's recorded outcome without signing another payment. */
  async getSettlement(settlementId: string): Promise<SettlementLookup> {
    this.validate(settlementId, 'settlementId');
    return this.readReliabilityJson(`/v1/settlements/${encodeURIComponent(settlementId)}`, true);
  }

  private async executeToolRequest<T>(
    endpoint: string,
    options: ToolOptions & Record<string, unknown>,
    quoteId?: string,
    outerContext?: ToolRequestContext,
  ): Promise<T> {
    // LinkedIn writes act through a human's account and cannot be recalled: always keyed.
    const reliable = /(?:^|\/v1\/tools\/)(lookup\/person-(profile|email|email-status|posts)|lookup\/place-permits|lookup\/company-(profile|private-raises|fund-holdings)|find\/(person|business)|web-read|search|solve|predict|linkedin\/(reply|message|profile-view|react|invite(?:\/withdraw)?))$/.test(endpoint);
    const key = options.idempotencyKey ?? (reliable ? ethers.hexlify(ethers.randomBytes(16)) : undefined);
    return this.withToolDeadline(options, key, async (signal, context) => {
      if (key) options.onRequestCreated?.({ idempotencyKey: key });
      return markUntrusted(await this.executeToolRequestImpl<T>(endpoint, { ...options, idempotencyKey: key, signal }, quoteId, context), endpoint);
    }, undefined, outerContext);
  }

  private async withToolDeadline<T>(
    options: ToolOptions,
    key: string | undefined,
    run: (signal: AbortSignal, context: ToolRequestContext) => Promise<T>,
    cancellationError?: () => OneShotError,
    context: ToolRequestContext = { phase: 'initialization' },
  ): Promise<T> {
    if (options.totalTimeoutMs !== undefined && (!Number.isFinite(options.totalTimeoutMs) || options.totalTimeoutMs <= 0)) {
      throw new ValidationError('totalTimeoutMs must be positive', 'totalTimeoutMs');
    }
    const scope = deadlineScope(options.signal, options.totalTimeoutMs);
    const started = Date.now();
    try {
      if (scope.signal.aborted) throw new OneShotError('Operation cancelled');
      return await abortable(run(scope.signal, context), scope.signal);
    } catch (error) {
      if (scope.timedOut()) throw new RequestTimeoutError(Date.now() - started, context.phase, key, context.requestId, context.receiptId);
      if (scope.signal.aborted && cancellationError) throw cancellationError();
      if (error instanceof Error) Object.assign(error, { idempotencyKey: key,
        ...(context.requestId ? { requestId: context.requestId } : {}),
        receiptId: error instanceof ContentWithheldError ? error.receiptId ?? context.receiptId : context.receiptId,
        phase: context.phase });
      throw error;
    } finally { scope.close(); }
  }

  private async executeToolRequestImpl<T>(
    endpoint: string,
    options: ToolOptions & Record<string, unknown>,
    quoteId?: string,
    context: ToolRequestContext = { phase: 'initialization' },
  ): Promise<T> {
    const { timeout, totalTimeoutMs, onRequestCreated, onAccepted, signal, onStatusUpdate, wait = true, waitForPhones, phoneTimeoutSec, idempotencyKey, approvalId, maxCost, ...payload } = options;
    const extraHeaders = {
      ...this.maxCostHeader(maxCost as number | undefined),
      ...this.idempotencyHeader(idempotencyKey as string | undefined),
    };
    // Releases a call the action policy held (ToolOptions.approvalId).
    Object.assign(extraHeaders, this.approvalHeader(approvalId as string | undefined));

    if (payload.memo !== undefined) {
      if (typeof payload.memo !== 'string' || payload.memo.trim().length === 0) {
        delete payload.memo; // Invalid optional metadata must not block the call.
      } else if (payload.memo.length > 1000) {
        payload.memo = payload.memo.slice(0, 1000);
        this.log('Memo truncated to 1000 chars');
      }
    } else if (!endpoint.endsWith('/v1/tools/solve') && !endpoint.endsWith('/v1/tools/predict') && !endpoint.includes('/inbox') && !endpoint.includes('/notifications') && !endpoint.includes('/balance')) {
      this.log('No memo provided — consider adding a reason for audit trail');
    }

    if (payload.decisionContext !== undefined) {
      if (typeof payload.decisionContext !== 'object' || payload.decisionContext === null) {
        delete payload.decisionContext;
      } else {
        const dc = payload.decisionContext as DecisionContext;
        if (dc.confidence !== undefined && (typeof dc.confidence !== 'number' || dc.confidence < 0 || dc.confidence > 1)) {
          delete dc.confidence;
        }
      }
    }

    if (signal?.aborted) {
      throw new OneShotError('Operation cancelled');
    }

    // The server must know the configured budget before the first paid request.
    await this.ensureBudgetsSynced();

    if (signal?.aborted) throw new OneShotError('Operation cancelled');
    if (idempotencyKey) Object.assign(extraHeaders, { 'x-agent-proof': 'required' });
    if (signal?.aborted) throw new OneShotError('Operation cancelled');
    context.phase = 'submission';
    let response = await this.makeRequest(endpoint, payload, undefined, quoteId, signal, undefined, extraHeaders);

    if (response.status === 402 && /\/v1\/tools\/(solve|predict|find\/person|lookup\/person-(profile|dossier))$/.test(endpoint)) {
      ({ execResp: response } = await this.runQuoteToPay<{ quote_id: string; total: string }>({
        endpoint, payload, signal, maxCost, quoteResponse: response, extraHeaders,
        expectMsg: 'Expected a tool quote', totalOf: quote => quote.total,
        onQuote: () => { context.phase = 'payment'; },
      }));
      context.phase = 'submission';
    } else if (response.status === 402) {
      const paymentRequiredHeader = response.headers.get('payment-required');
      const { accepted, resource, extensions } = this.parsePaymentRequired(paymentRequiredHeader);

      const data = await response.json() as {
        payment_request?: { chain_id: number; token_address: string; amount: string; recipient: string };
        context?: { quote_id?: string };
      };
      quoteId ??= data.context?.quote_id;
      if (this._accessToken) {
        // Credits-only session: never sign. Let the server settle it.
        this.checkAbortBeforePayment(signal);
        response = await this.retryAsCreditsSession(data as Record<string, unknown>, endpoint, payload, quoteId, signal, undefined, extraHeaders);
      } else {
        const paymentInfo: PaymentInfo = {
          protocol: 'x402',
          network: accepted.network,
          payTo: accepted.payTo,
          amount: this.chargeAmount(accepted, data.payment_request?.amount),
          currency: 'USD',
          facilitator_url: this.baseUrl,
          token: { address: accepted.asset, symbol: 'USDC', decimals: 6 }
        };
        this.log(`Payment required: ${paymentInfo.amount} USDC`);

        this.assertWithinMaxCost(paymentInfo.amount, maxCost);
        this.checkAbortBeforePayment(signal);
        context.phase = 'payment';
        const signed = await this.signPaymentAuthorization(paymentInfo, accepted, resource, extensions);
        this.checkAbortBeforePayment(signal, signed.reservation);
        context.phase = 'submission';
        response = await this.makePaidRequest(signed, endpoint, payload, quoteId, signal, undefined, extraHeaders);
      }
    }

    if (response.status === 409 && /(?:^|\/)linkedin\/invite(?:\/withdraw)?$/.test(endpoint)) {
      const duplicate = await response.clone().json().catch(() => null) as any;
      if (duplicate?.error === 'duplicate_request' && typeof duplicate.details?.request_id === 'string') {
        response = Response.json({ request_id: duplicate.details.request_id, receipt_id: duplicate.details.receipt_id,
          status: 'processing', tool: 'linkedin', linkedin: { action_request_id: duplicate.details.action_request_id,
            invitation_id: duplicate.details.invitation_id, scheduled_for: null } }, { status: 202 });
      }
    }
    if (!response.ok) {
      await this.failFromResponse('Tool request failed', response);
    }

    const result = await response.json() as Record<string, unknown>;

    if ((result.status === 'pending' || result.status === 'processing') && result.request_id) {
      context.requestId = String(result.request_id);
      context.receiptId = typeof result.receipt_id === 'string' ? result.receipt_id : undefined;
      onAccepted?.({ request_id: context.requestId, receipt_id: context.receiptId, idempotencyKey });
      context.phase = 'polling';
      this.log(`Job queued: ${result.request_id}`);
      if (!wait) {
        return { ...result, idempotencyKey } as T;
      }
      const completed = await this.pollJob<Record<string, unknown>>(
        result.request_id as string,
        timeout ?? TOOL_TIMEOUTS[endpoint],
        signal,
        onStatusUpdate,
        waitForPhones ? { waitForPhones, phoneTimeoutSec } : undefined,
        endpoint,
      );
      if (completed && typeof completed === 'object' && !Array.isArray(completed)) {
        return { ...completed, request_id: context.requestId, receipt_id: completed.receipt_id ?? context.receiptId, idempotencyKey } as T;
      }
      return completed as T;
    }

    return (result.data ?? result) as T;
  }

  private submitQuotedJob<Q extends { quote_id: string }, T>(
    options: ToolOptions,
    config: Omit<QuoteToPayOptions<Q>, 'expectMsg'> & { pollTimeoutSec: number; failureMessage: string; logLabel: string },
  ): Promise<T | AsyncJobResult> {
    const { pollTimeoutSec, failureMessage, logLabel, ...quote } = config;
    return this.withToolDeadline(options, options.idempotencyKey, async (signal, context) => {
      context.phase = 'quote';
      const { execResp } = await this.runQuoteToPay({
        ...quote, signal, maxCost: options.maxCost, approvalId: options.approvalId, expectMsg: 'Expected 402 for quote',
      }, context);
      context.phase = 'response';
      if (execResp.status !== 202) await this.failFromResponse(failureMessage, execResp);
      const result = await execResp.json() as AsyncJobResult;
      context.requestId = result.request_id;
      context.receiptId = result.receipt_id;
      if (result.request_id) {
        options.onAccepted?.({ request_id: result.request_id, receipt_id: result.receipt_id, idempotencyKey: options.idempotencyKey });
      }
      this.log(`${logLabel}: ${result.request_id}`);
      if (options.wait === false || !result.request_id) return result;
      context.phase = 'polling';
      return this.pollJob<T>(result.request_id, options.timeout ?? pollTimeoutSec, signal, options.onStatusUpdate);
    }, () => new OneShotError('Operation cancelled'));
  }

  /** Shared quote-to-pay flow; callers own post-202 handling because some tools poll and others return directly. */
  private async runQuoteToPay<Q extends { quote_id: string }>(cfg: QuoteToPayOptions<Q>, context?: ToolRequestContext): Promise<{ context: Q; execResp: Response }> {
    const maxCostHeader = this.maxCostHeader(cfg.maxCost);
    if (context && (this._budgets || this._alertEmail)) context.phase = 'budget_sync';
    await this.ensureBudgetsSynced();
    this.checkAbortBeforePayment(cfg.signal);

    if (context) context.phase = 'quote';
    const approval = { ...cfg.extraHeaders, ...this.approvalHeader(cfg.approvalId) };
    const quoteResp = cfg.quoteResponse ?? await this.makeRequest(
      cfg.endpoint, cfg.payload, undefined, undefined,
      cfg.signal, cfg.quoteTimeoutMs, { ...maxCostHeader, ...approval },
    );

    if (quoteResp.status === 400 && cfg.on400) {
      await cfg.on400(quoteResp);
    }

    if (quoteResp.status !== 402) {
      await this.failFromResponse(cfg.expectMsg, quoteResp);
    }

    const quoteData = await quoteResp.json() as {
      context: Q;
      payment_request: { chain_id: number; token_address: string; amount: string; recipient: string };
    };

    this.checkAbortBeforePayment(cfg.signal);
    cfg.onQuote(quoteData.context);
    this.assertWithinMaxCost(cfg.totalOf(quoteData.context), cfg.maxCost);
    this.assertWithinBudget(cfg.totalOf(quoteData.context));

    if (this._accessToken) {
      this.checkAbortBeforePayment(cfg.signal);
      if (context) context.phase = 'submission';
      const execResp = await this.retryAsCreditsSession(
        quoteData as unknown as Record<string, unknown>, cfg.endpoint, cfg.payload, quoteData.context.quote_id, cfg.signal, cfg.execTimeoutMs, approval,
      );
      return { context: quoteData.context, execResp };
    }

    const paymentInfo: PaymentInfo = {
      protocol: 'x402',
      network: `eip155:${quoteData.payment_request.chain_id}`,
      payTo: quoteData.payment_request.recipient,
      amount: quoteData.payment_request.amount,
      currency: 'USD',
      facilitator_url: this.baseUrl,
      token: { address: quoteData.payment_request.token_address, symbol: 'USDC', decimals: 6 }
    };

    if (context) context.phase = 'payment';
    this.checkAbortBeforePayment(cfg.signal);
    const requirements = await this.getAcceptedRequirements(
      quoteResp, cfg.endpoint, cfg.payload, quoteData.context.quote_id, cfg.signal, approval,
      Boolean(cfg.probeKeyedReplay && approval['Idempotency-Key']),
    );
    if (requirements.response) {
      return { context: quoteData.context, execResp: requirements.response };
    }
    const { accepted, resource, extensions } = requirements;
    paymentInfo.amount = this.chargeAmount(accepted, quoteData.payment_request.amount);
    this.assertWithinMaxCost(paymentInfo.amount, cfg.maxCost);
    const submitPayment = (payment: SignedPayment) => {
      this.checkAbortBeforePayment(cfg.signal, payment.reservation);
      if (context) context.phase = 'submission';
      return this.makePaidRequest(
        payment, cfg.endpoint, cfg.payload, quoteData.context.quote_id, cfg.signal, cfg.execTimeoutMs, approval,
      );
    };
    this.checkAbortBeforePayment(cfg.signal);
    const signed = await this.signPaymentAuthorization(paymentInfo, accepted, resource, extensions);
    const execResp = await submitPayment(signed);

    return { context: quoteData.context, execResp };
  }

  /**
   * Wait for a previously dispatched job and return its result.
   *
   * Use this to resolve the `request_id` returned by a call made with
   * `wait: false`, or to resume waiting after a client restart. Delivery is the
   * same as for blocking calls: WebSocket push when the server offers it, HTTP
   * polling of `GET /v1/requests/:id` as the source of truth.
   * For compute goals, use `waitForComputeGoal(goal_id)` instead: their creation
   * request_id does not track progress. `onStatusUpdate` observes distinct job
   * statuses, including the terminal status before settlement.
   * With waitForPhones, completed is deferred until the phone wait returns.
   * Callback errors are ignored; returned promises are not awaited.
   *
   * `signal` ends the local wait only (in-flight fetch aborted, poll timer
   * cleared, rejects with `OneShotError('Operation cancelled')`); the job
   * itself keeps running and can be waited for again.
   */
  async waitForResult<T = Record<string, unknown>>(
    requestId: string,
    options: {
      timeout?: number;
      signal?: AbortSignal;
      onStatusUpdate?: StatusUpdateFn;
      waitForPhones?: boolean;
      phoneTimeoutSec?: number;
    } = {}
  ): Promise<T> {
    this.validate(requestId, 'requestId');
    return this.pollJob<T>(
      requestId,
      options.timeout,
      options.signal,
      options.onStatusUpdate,
      options.waitForPhones ? { waitForPhones: true, phoneTimeoutSec: options.phoneTimeoutSec } : undefined,
    );
  }

  private unwrapJobResult(job: Record<string, unknown>, fallback?: unknown): unknown {
    const prior = fallback as Record<string, unknown> | undefined;
    const requestId = job.request_id || prior?.request_id;
    const receiptId = job.receipt_id || prior?.receipt_id;
    const settlementStatus = job.settlement_status || prior?.settlement_status;
    if (job.visibility === 'withheld') {
      throw new ContentWithheldError(
        typeof job.withheld_reason === 'string' && job.withheld_reason.trim() ? job.withheld_reason : 'Job content withheld: you can no longer access its records.',
        typeof requestId === 'string' ? requestId : undefined,
        typeof receiptId === 'string' ? receiptId : undefined,
        typeof settlementStatus === 'string' ? settlementStatus : undefined,
        typeof job.status === 'string' ? job.status : undefined,
      );
    }
    const result = job.result ?? job;
    if (result && typeof result === 'object' && !Array.isArray(result)) {
      const value = { ...result } as Record<string, unknown>;
      for (const field of ['cached', 'fetched_at']) {
        if (field in job) value[field] = job[field];
      }
      if (typeof job.workbook_url === 'string' && job.workbook_url) value.workbook_url = job.workbook_url;
      if (requestId && !('request_id' in value)) value.request_id = requestId;
      if (receiptId && !value.receipt_id) value.receipt_id = receiptId;
      if (settlementStatus && !value.settlement_status) value.settlement_status = settlementStatus;
      return value;
    }
    return result;
  }

  private async pollJob<T>(
    requestId: string,
    timeoutSec?: number,
    signal?: AbortSignal,
    onStatusUpdate?: StatusUpdateFn,
    phoneOpts?: { waitForPhones?: boolean; phoneTimeoutSec?: number },
    tool = '',
    receiptId?: string,
  ): Promise<T> {
    // Race HTTP with WebSocket push so a broken push channel cannot stall job completion.
    if (signal?.aborted) throw new OneShotError('Operation cancelled');
    const inner = new AbortController();
    const onOuterAbort = () => inner.abort();
    if (signal?.aborted) inner.abort();
    else signal?.addEventListener('abort', onOuterAbort, { once: true });

    const wait: JobWaitState = { pushConfirmed: false, lastStatus: undefined, via: undefined, receiptId };
    const notify = (status: string) => {
      // Progress observers must not alter job outcomes or trigger HTTP retries.
      try {
        Promise.resolve(onStatusUpdate?.(status, requestId)).catch(() => {});
      } catch { /* Ignore synchronous observer errors too. */ }
    };
    const startedAt = Date.now();
    const timeoutMs = (timeoutSec ?? 120) * 1000 || 0;
    // Latch terminal transport status immediately, but defer completion for
    // callers waiting on phones so the losing branch cannot emit stale states.
    const emit = (status: string) => {
      if (inner.signal.aborted) throw new OneShotError('Operation cancelled');
      const elapsedMs = Date.now() - startedAt;
      if (elapsedMs >= timeoutMs) throw new JobTimeoutError(requestId, elapsedMs);
      if (wait.lastStatus === 'completed' || wait.lastStatus === 'failed') return;
      if (status === wait.lastStatus) return;
      wait.lastStatus = status;
      if (status === 'completed' && phoneOpts?.waitForPhones) return;
      notify(status);
    };

    const wsBranch = this.waitViaWebSocket<T>(requestId, inner.signal, emit, wait).catch((err: unknown) => {
      // Job failures, timeouts and cancellations are real outcomes. Anything else is a
      // transport problem: never settle the race on it, HTTP carries on.
      if (err instanceof OneShotError) throw err;
      this.log(`WebSocket unavailable (${err instanceof Error ? err.message : String(err)}) — relying on HTTP polling`);
      return new Promise<T>(() => { /* released when the race settles */ });
    });
    const httpBranch = this.pollJobHttp<T>(requestId, timeoutSec, inner.signal, emit, wait);
    // The losing branch rejects on abort; mark both handled so it never
    // surfaces as an unhandled rejection.
    wsBranch.catch(() => {});
    httpBranch.catch(() => {});

    let result: T;
    try {
      result = await Promise.race([wsBranch, httpBranch]);
    } finally {
      inner.abort();
      signal?.removeEventListener('abort', onOuterAbort);
    }
    this.log(`Job ${requestId} ready after ${Date.now() - startedAt}ms via ${wait.via ?? 'unknown'}`);

    // Phone reveals are opt-in; retain the completed snapshot if every refresh fails.
    if (phoneOpts?.waitForPhones && this._isPhonesPending(result)) {
      result = await this._pollForPhones<T>(
        requestId,
        phoneOpts.phoneTimeoutSec ?? 360,
        signal,
        result,
      );
    }
    if (phoneOpts?.waitForPhones) notify('completed');
    return markUntrusted(result, tool || wait.resultTool || '');
  }

  /** Detect pending phone reveals in search rows, profiles, dossier sections and legacy results. */
  private _isPhonesPending(result: unknown): boolean {
    if (!result || typeof result !== 'object') return false;
    const r = result as Record<string, unknown>;
    const pending = (value: unknown) => !!value && typeof value === 'object'
      && (value as Record<string, unknown>).phones_pending === true;
    return [r, r.result].some(value => {
      if (!value || typeof value !== 'object') return false;
      const body = value as Record<string, unknown>;
      const profile = body.profile as { data?: unknown } | undefined;
      return pending(body) || pending(profile) || pending(profile?.data)
        || (Array.isArray(body.results) && body.results.some(pending));
    });
  }

  /** Poll phone reveals at most every 5s; bound all stages by the phone deadline and return the latest snapshot on expiry. */
  private async _pollForPhones<T>(
    requestId: string,
    timeoutSec: number,
    signal?: AbortSignal,
    initialResult?: T
  ): Promise<T> {
    const deadline = Date.now() + timeoutSec * 1000;
    const interval = 5000;
    let lastResult: T | undefined = initialResult;
    const scope = deadlineScope(signal, timeoutSec * 1000);

    try {
      while (Date.now() < deadline) {
        if (signal?.aborted) throw new OneShotError('Operation cancelled');
        try {
          const headers = await abortable(this.signedReadHeaders('read', undefined, { signal: scope.signal }), scope.signal);
          scope.signal.throwIfAborted();
          if (Date.now() >= deadline) return lastResult as T;
          const resp = await abortable(this.fetchApi(`${this.baseUrl}/v1/requests/${requestId}`, {
            headers,
            signal: scope.signal,
          }), scope.signal);
          if (!resp.ok) {
            // Preserve the last successful snapshot across transient phone-wait errors.
            if (lastResult !== undefined) return lastResult;
            throw new ToolError('Failed to check job status', resp.status, await abortable(resp.text(), scope.signal), resp.headers.get('retry-after'));
          }
          const job = await abortable(resp.json(), scope.signal) as Record<string, unknown>;
          scope.signal.throwIfAborted();
          if (Date.now() >= deadline) return lastResult as T;
          lastResult = this.unwrapJobResult(job, lastResult) as T;
          if (!this._isPhonesPending(lastResult)) {
            return lastResult;
          }
        } catch (err) {
          if (signal?.aborted) throw new OneShotError('Operation cancelled');
          if (err instanceof OneShotError) throw err;
          if (lastResult !== undefined) return lastResult;
          throw err;
        }
        await this.sleep(Math.min(interval, Math.max(0, deadline - Date.now())), scope.signal);
      }

      if (signal?.aborted) throw new OneShotError('Operation cancelled');
      return lastResult as T;
    } catch (err) {
      if (signal?.aborted) throw new OneShotError('Operation cancelled');
      if (scope.timedOut() || Date.now() >= deadline) return lastResult as T;
      throw err;
    } finally {
      scope.close();
    }
  }

  /** WebSocket transport failures leave HTTP polling in charge; job outcomes and cancellation settle the wait.
   * The HTTP branch owns the deadline timer and aborts this branch when it settles. */
  private async waitViaWebSocket<T>(
    requestId: string,
    signal: AbortSignal,
    emit: (status: string) => void,
    wait: JobWaitState
  ): Promise<T> {
    // WebSocket cannot carry an Authorization header; keep reusable bearer tokens out of logged URLs.
    // Token sessions use authenticated HTTP polling instead.
    if (this.isAccessTokenSession) {
      throw new Error('WebSocket push is not available for access-token sessions; falling back to HTTP polling');
    }

    // Authenticate the upgrade with a short-lived, single-use proof; a wallet address alone proves nothing.
    const authHeaders = await this.signedReadHeaders('read', undefined, { signal });
    const authParams = new URLSearchParams();
    if (authHeaders['x-agent-proof']) authParams.set('proof', authHeaders['x-agent-proof']);

    return new Promise((resolve, reject) => {
      if (typeof WebSocket === 'undefined') {
        return reject(new Error('WebSocket not available'));
      }
      if (signal.aborted) {
        return reject(new OneShotError('Operation cancelled'));
      }
      const wsUrl = this.baseUrl.replace(/^http/, 'ws') +
        `/v1/requests/subscribe?wallet=${encodeURIComponent(this.provider.address)}` +
        (authParams.toString() ? `&${authParams.toString()}` : '');

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        return reject(new Error('WebSocket not available'));
      }

      let settled = false;
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        fn();
      };

      const cleanup = () => {
        signal.removeEventListener('abort', onAbort);
        // 0 = CONNECTING, 1 = OPEN (avoid relying on static props of a fake global)
        if (ws.readyState === 0 || ws.readyState === 1) {
          ws.close();
        }
      };

      const onAbort = () => {
        settle(() => {
          cleanup();
          reject(new OneShotError('Operation cancelled'));
        });
      };
      signal.addEventListener('abort', onAbort, { once: true });

      ws.onopen = () => {
        ws.send(JSON.stringify({ subscribe: [requestId] }));
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(typeof event.data === 'string' ? event.data : event.data.toString());

          // The subscribe ack and other jobs' pushes are not request-scoped.
          if (msg.request_id !== requestId) return;

          if (!wait.pushConfirmed) {
            wait.pushConfirmed = true;
            this.log('WebSocket push confirmed — relaxing HTTP polling');
          }

          emit(String(msg.status));
          if (msg.visibility === 'withheld') this.unwrapJobResult(msg, { receipt_id: wait.receiptId });
          if (msg.status === 'completed') {
            this.log('Job completed (WebSocket)');
            settle(() => {
              cleanup();
              wait.via = 'ws';
              wait.resultTool = typeof msg.result_tool === 'string' ? msg.result_tool : undefined;
              resolve(this.unwrapJobResult(msg) as T);
            });
          } else if (msg.status === 'failed') {
            settle(() => {
              cleanup();
              wait.via = 'ws';
              reject(new JobError(`Job failed: ${msg.error ?? 'Unknown'}`, requestId, String(msg.error ?? 'Unknown'), msg.error_code as string | undefined, msg.result as Record<string, unknown> | undefined,
                msg.refund === 'pending' || msg.refund === 'credited' ? msg.refund : null, requestId));
            });
          }
        } catch (error) {
          // Ignore malformed messages
          if (!(error instanceof OneShotError)) return;
          settle(() => {
            cleanup();
            reject(error);
          });
        }
      };

      ws.onerror = () => {
        settle(() => {
          cleanup();
          reject(new Error('WebSocket error'));
        });
      };

      ws.onclose = () => {
        settle(() => {
          cleanup();
          reject(new Error('WebSocket closed before result'));
        });
      };
    });
  }

  /**
   * HTTP branch of a job wait: polls `GET /v1/requests/:id` immediately, then
   * on a short backoff (300ms → 2s). Once the WebSocket has proven it delivers
   * for this request, polling relaxes to 5s and acts as a safety net only.
   * Owns the caller's deadline timer (`JobTimeoutError`).
   */
  private async pollJobHttp<T>(requestId: string, timeoutSec?: number, signal?: AbortSignal, emit?: (status: string) => void, wait?: JobWaitState): Promise<T> {
    const scope = deadlineScope(signal, (timeoutSec ?? 120) * 1000);
    const started = Date.now();
    try { return await abortable(this.pollJobHttpImpl<T>(requestId, timeoutSec, scope.signal, emit, wait), scope.signal); }
    catch (error) {
      if (scope.timedOut()) throw new JobTimeoutError(requestId, Date.now() - started);
      // An abort mid-fetch surfaces as the transport's AbortError; report it as the cancellation it is.
      if (signal?.aborted && !(error instanceof OneShotError)) throw new OneShotError('Operation cancelled');
      throw error;
    } finally { scope.close(); }
  }

  private async pollJobHttpImpl<T>(
    requestId: string,
    timeoutSec?: number,
    signal?: AbortSignal,
    emit?: (status: string) => void,
    wait?: JobWaitState
  ): Promise<T> {
    const maxWaitMs = (timeoutSec ?? 120) * 1000;
    const startTime = Date.now();
    let retries = 0;
    const maxRetries = 3;
    let polls = 0;

    while (Date.now() - startTime < maxWaitMs) {
      if (signal?.aborted) throw new OneShotError('Operation cancelled');

      try {
        const resp = await this.fetchApi(`${this.baseUrl}/v1/requests/${requestId}`, {
          headers: await this.signedReadHeaders('read', undefined, { signal }),
          signal
        });

        if (!resp.ok) {
          const body = await resp.text();
          // 5xx / 429 from the poll endpoint are transient - keep polling.
          // Any other non-2xx (401/403/404) is a real answer about this job.
          if (resp.status >= 500 || resp.status === 429) {
            throw new Error(`Poll returned ${resp.status}: ${body.slice(0, 200)}`);
          }
          throw new ToolError('Failed to check job status', resp.status, body, resp.headers.get('retry-after'));
        }

        const job = await resp.json() as Record<string, unknown>;

        emit?.(String(job.status));
        if (job.visibility === 'withheld') this.unwrapJobResult(job, { request_id: requestId, receipt_id: wait?.receiptId });
        if (job.status === 'completed') {
          this.log('Job completed');
          if (wait) { wait.via = 'http'; wait.resultTool = typeof job.result_tool === 'string' ? job.result_tool : undefined; }
          return this.unwrapJobResult(job) as T;
        }

        if (job.status === 'failed') {
          if (wait) wait.via = 'http';
          throw new JobError(`Job failed: ${job.error ?? 'Unknown'}`, requestId, String(job.error ?? 'Unknown'), job.error_code as string | undefined, job.result as Record<string, unknown> | undefined,
            job.refund === 'pending' || job.refund === 'credited' ? job.refund : null, requestId);
        }

        retries = 0;
        const interval = wait?.pushConfirmed
          ? HTTP_POLL_RELAXED_MS
          : HTTP_POLL_BACKOFF_MS[Math.min(polls, HTTP_POLL_BACKOFF_MS.length - 1)];
        polls++;
        const remaining = maxWaitMs - (Date.now() - startTime);
        if (remaining <= 0) break;
        await this.sleep(Math.min(interval, remaining), signal);

      } catch (err) {
        if (err instanceof OneShotError) throw err;

        if (++retries > maxRetries) {
          throw new OneShotError(`Polling failed after ${maxRetries} retries: ${err}`);
        }

        const backoff = 2000 * Math.pow(2, retries - 1);
        this.log(`Retry ${retries}/${maxRetries} in ${backoff}ms`);
        await this.sleep(backoff, signal);
      }
    }

    throw new JobTimeoutError(requestId, Date.now() - startTime);
  }

  private sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        return reject(new OneShotError('Operation cancelled'));
      }

      const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);

      const onAbort = () => {
        clearTimeout(timer);
        reject(new OneShotError('Operation cancelled'));
      };

      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async makeRequest(
    endpoint: string,
    data: Record<string, unknown>,
    payment?: PaymentAuthorization,
    quoteId?: string,
    signal?: AbortSignal,
    timeoutMs?: number,
    extraHeaders?: Record<string, string>
  ): Promise<Response> {
    let resp = await this.sendLeg(endpoint, data, payment, quoteId, signal, timeoutMs, extraHeaders);
    for (let attempt = 0; resp.status === 401; attempt++) {
      const refusal = await this.readInvalidProof(resp);
      if (!refusal) break;
      if (attempt > 0 || (refusal.reason !== 'expired' && refusal.reason !== 'already_used')) {
        throw new OneShotError(`The API refused the wallet proof (${refusal.reason}): ${refusal.message}`);
      }
      this.log(`Wallet proof refused (${refusal.reason}); signing a new proof and retrying once`);
      resp = await this.sendLeg(endpoint, data, payment, quoteId, signal, timeoutMs, extraHeaders);
    }
    return resp;
  }

  /** `{ reason, message }` when a 401 is the API's `invalid_proof` refusal; the response body stays readable. */
  private async readInvalidProof(resp: Response): Promise<{ reason: string; message: string } | undefined> {
    try {
      const body = await resp.clone().json() as { error?: unknown; reason?: unknown; message?: unknown };
      if (body?.error !== 'invalid_proof') return undefined;
      return {
        reason: typeof body.reason === 'string' ? body.reason : 'invalid',
        message: typeof body.message === 'string' ? body.message : 'The agent proof could not be verified.',
      };
    } catch {
      return undefined;
    }
  }

  private async sendLeg(
    endpoint: string,
    data: Record<string, unknown>,
    payment?: PaymentAuthorization,
    quoteId?: string,
    signal?: AbortSignal,
    timeoutMs?: number,
    extraHeaders?: Record<string, string>
  ): Promise<Response> {
    // Credit spending requires wallet proof unless a real payment signature already proves ownership.
    // Zero-cost authorizations are unsigned stubs, so those still need a proof.
    const unsignedStub = payment?.payload?.signature === '0x';
    // Identity Verification requires wallet proof on the payment leg too, to recover keyed submissions.
    const provenPayment = /(?:^|\/)identity\/start$/.test(endpoint);
    const askedForProof = !!extraHeaders?.['x-agent-proof'];
    const proofScope = /(?:^|\/v1\/tools\/)(lookup\/person-(profile|email|email-status|posts)|lookup\/place-permits|lookup\/company-(profile|private-raises|fund-holdings)|find\/(person|business)|web-read|search|physical-mail\/send|solve|predict)$/.test(endpoint)
      ? 'submit'
      : askedForProof ? 'read' : 'write';
    const signedHeaders = askedForProof || !payment || unsignedStub || provenPayment
      ? await this.signedReadHeaders(proofScope, undefined, { signal })
      : undefined;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(signedHeaders ? {} : this.headers()),
      ...(extraHeaders ?? {}),
      ...signedHeaders,
    };
    // 'required' is this SDK's own marker for "sign this leg"; never send it as a proof.
    if (headers['x-agent-proof'] === 'required') delete headers['x-agent-proof'];

    if (payment) {
      const paymentJson = JSON.stringify(payment);
      const encoded = typeof Buffer !== 'undefined'
        ? Buffer.from(paymentJson).toString('base64')
        : btoa(paymentJson);
      headers['payment-signature'] = encoded;
    }
    if (quoteId) headers['x-quote-id'] = quoteId;

    const transportDeadline = timeoutMs === undefined ? undefined : deadlineScope(signal, timeoutMs);
    const fetchSignal = transportDeadline?.signal ?? signal;
    // Node 18 compatibility: do not require AbortSignal.any. Retain the deadline
    // through response-body consumption; cleanup occurs when it expires/aborts.
    transportDeadline?.signal.addEventListener('abort', () => transportDeadline.close(), { once: true });
    if (fetchSignal?.aborted) throw new OneShotError('Operation cancelled');
    const work = this.fetchApi(`${this.baseUrl}${endpoint}`, {
      method: 'POST', headers, body: JSON.stringify(data), signal: fetchSignal,
    });
    try { return await (fetchSignal ? abortable(work, fetchSignal) : work); }
    catch (error) { transportDeadline?.close(); throw error; }
  }

  private checkAbortBeforePayment(signal?: AbortSignal, reservation?: UsdcReservation): void {
    if (signal?.aborted) {
      this.releaseUsdcReservation(reservation);
      throw new OneShotError('Operation cancelled before payment');
    }
  }


  /** Reserve effective USDC (on-chain minus unsettled payments), swapping a buffer if needed.
   * Serialize reservations and swaps to avoid overspending and nonce races; release failed payments. */
  private async ensureUsdcBalance(paymentInfo: PaymentInfo): Promise<UsdcReservation | undefined> {
    if (this._currency !== 'ETH') return undefined;

    const { chainId, usdcAddress } = this.assertEthModeSupported(paymentInfo);
    const charge = ethers.parseUnits(paymentInfo.amount, paymentInfo.token.decimals);

    return this.withUsdcLock(async () => {
      let balance = await this.readUsdcBalance(usdcAddress);
      const effective = this.effectiveUsdcBalance(balance);

      if (effective >= charge) {
        this.log(`USDC balance covers payment (${ethers.formatUnits(effective, 6)} available for ${paymentInfo.amount}); skipping ETH swap`);
      } else {
        const swapAmount = await this.sizeSwap(charge, effective, chainId);
        const swapAmountStr = ethers.formatUnits(swapAmount, 6);
        this.log(`USDC ${ethers.formatUnits(effective, 6)} is below ${paymentInfo.amount}; swapping ETH→USDC for ${swapAmountStr} USDC (${this._swapBufferMultiplier}x buffer, slippage: ${this._slippage * 100}%)`);
        try {
          const result = await this.executeUsdcSwap(swapAmountStr, chainId);
          balance += result.usdcReceived;
          // exactOutput delivers exactly amountOut and tx.wait() has confirmed it.
          this._usdcBalanceCache = { balance, at: Date.now() };
          this.log(`Swap complete: tx=${result.txHash}, USDC received=${ethers.formatUnits(result.usdcReceived, 6)}`);
        } catch (err) {
          this._usdcBalanceCache = undefined;
          throw err;
        }
      }

      return this.reserveUsdc(charge);
    });
  }

  /** ETH mode is Base-mainnet-only; fail clearly before any RPC. */
  private assertEthModeSupported(paymentInfo: PaymentInfo): { chainId: number; usdcAddress: string } {
    const chainId = chainIdFromNetwork(paymentInfo.network) ?? CHAIN_ID;
    if (chainId !== CHAIN_ID) {
      throw new ValidationError(
        `ETH currency mode is only supported on Base mainnet (eip155:${CHAIN_ID}); this payment is on ${paymentInfo.network}. Fund the wallet with USDC or use currency: 'USDC'.`,
        'currency',
      );
    }
    const usdcAddress = paymentInfo.token.address;
    if (usdcAddress.toLowerCase() !== USDC_ADDRESS.toLowerCase()) {
      throw new ValidationError(
        `ETH→USDC swap buys ${USDC_ADDRESS} but this payment requires ${usdcAddress}`,
        'currency',
      );
    }
    return { chainId, usdcAddress };
  }

  private withUsdcLock<T>(fn: () => Promise<T>): Promise<T> {
    // A failed predecessor must not poison the chain: the waiter runs its own attempt.
    const run = this._usdcLock.then(fn, fn);
    this._usdcLock = run.then(() => undefined, () => undefined);
    return run;
  }

  /** On-chain USDC balance (atomic units), deduped within one block. */
  private async readUsdcBalance(usdcAddress: string): Promise<bigint> {
    const cached = this._usdcBalanceCache;
    if (cached && Date.now() - cached.at < USDC_BALANCE_CACHE_MS) return cached.balance;
    const usdc = new ethers.Contract(usdcAddress, ERC20_BALANCE_ABI, this.rpcProvider);
    const balance = BigInt(await usdc.balanceOf(this.provider.address));
    this._usdcBalanceCache = { balance, at: Date.now() };
    return balance;
  }

  /** `balanceOf − Σ pending` (never negative); drops reservations older than the TTL. */
  private effectiveUsdcBalance(balance: bigint): bigint {
    const cutoff = Date.now() - USDC_RESERVATION_TTL_MS;
    let pending = 0n;
    for (const [id, r] of this._usdcPending) {
      if (r.createdAt < cutoff) this._usdcPending.delete(id);
      else pending += r.amount;
    }
    return balance > pending ? balance - pending : 0n;
  }

  private reserveUsdc(amount: bigint): UsdcReservation {
    const reservation = { id: ++this._usdcReservationSeq, amount, createdAt: Date.now() };
    this._usdcPending.set(reservation.id, reservation);
    return reservation;
  }

  /** Forget a reservation whose payment will never settle (signing or request failed). */
  private releaseUsdcReservation(reservation: UsdcReservation | undefined): void {
    if (reservation) this._usdcPending.delete(reservation.id);
  }

  /** Buy a buffer, or only the shortfall when getBalance shows insufficient ETH for the buffer. */
  private async sizeSwap(charge: bigint, effective: bigint, chainId: number): Promise<bigint> {
    const shortfall = charge - effective;
    // Bounded fixed-point math preserves precision without converting an unbounded float to BigInt.
    const mScaled = BigInt(Math.round(this._swapBufferMultiplier * SWAP_MULTIPLIER_SCALE));
    const target = (charge * mScaled + BigInt(SWAP_MULTIPLIER_SCALE) - 1n) / BigInt(SWAP_MULTIPLIER_SCALE);
    let amount = target > effective ? target - effective : shortfall;
    if (amount > shortfall && this.provider.getBalance) {
      try {
        const amountInMax = await this.quoteSwapAmountInMax(ethers.formatUnits(amount, 6), chainId);
        const eth = await this.provider.getBalance();
        if (amountInMax !== undefined && eth < amountInMax) {
          this.log(`ETH balance cannot cover a ${ethers.formatUnits(amount, 6)} USDC buffer; swapping only the ${ethers.formatUnits(shortfall, 6)} USDC shortfall`);
          amount = shortfall;
        }
      } catch {
        // Quoting failed - let executeSwap quote again and report properly.
      }
    }
    return amount;
  }

  /** Max ETH the buffered swap could cost (quote), or undefined if unavailable. */
  private async quoteSwapAmountInMax(usdcAmount: string, chainId: number): Promise<bigint | undefined> {
    const { getSwapQuote } = await import('./swap');
    const quote = await getSwapQuote(this.rpcProvider, usdcAmount, chainId, this._slippage);
    return quote?.amountInMax;
  }

  /** Swap on the configured chain using the wallet provider. */
  private async executeUsdcSwap(usdcAmount: string, chainId: number) {
    const { executeSwap } = await import('./swap');
    return executeSwap(this.provider, this.rpcProvider, usdcAmount, chainId, this._slippage);
  }

  /**
   * Send the paid leg of a request. The server settles the authorization only
   * on acceptance. A transport failure on a durable endpoint is ambiguous;
   * retain its short-lived ETH-mode reservation until recovery or expiry.
   */
  private async makePaidRequest(
    signed: SignedPayment,
    endpoint: string,
    data: Record<string, unknown>,
    quoteId?: string,
    signal?: AbortSignal,
    timeoutMs?: number,
    extraHeaders?: Record<string, string>,
  ): Promise<Response> {
    let resp: Response;
    try {
      resp = await this.makeRequest(endpoint, data, signed.auth, quoteId, signal, timeoutMs, extraHeaders);
    } catch (err) {
      // Keyed writes may already be queued server-side after a transport failure: keep the reservation.
      if (!/(?:^|\/v1\/tools\/)(lookup\/person-(profile|email|email-status|posts)|lookup\/place-permits|lookup\/company-(profile|private-raises|fund-holdings)|find\/(person|business)|web-read|search|physical-mail\/send|solve|predict|linkedin\/(reply|message|profile-view|react|invite(?:\/withdraw)?))$/.test(endpoint)) this.releaseUsdcReservation(signed.reservation);
      throw err;
    }
    // A settlement_ambiguous payment may be spent: keep its reservation until it expires.
    if (!resp.ok && !(extraHeaders?.['Idempotency-Key'] && resp.status >= 500) && !(await this.isSettlementAmbiguous(resp))) {
      this.releaseUsdcReservation(signed.reservation);
    }
    return resp;
  }

  private async isSettlementAmbiguous(resp: Response): Promise<boolean> {
    if (resp.status !== 500) return false;
    const text = await resp.clone().text().catch(() => '');
    return this.parseSettlementAmbiguous(text) !== undefined;
  }

  /** Parse the PAYMENT-REQUIRED header from a 402 response into the accepted requirements and Bazaar metadata. */
  private parsePaymentRequired(header: string | null): {
    accepted: PaymentRequirements;
    resource?: { url: string; description?: string; mimeType?: string };
    extensions?: Record<string, unknown>;
  } {
    if (header) {
      try {
        const decoded = typeof Buffer !== 'undefined'
          ? Buffer.from(header, 'base64').toString()
          : atob(header);
        const parsed = JSON.parse(decoded);
        if (parsed.accepts?.length > 0) {
          return {
            accepted: parsed.accepts[0] as PaymentRequirements,
            resource: parsed.resource,
            extensions: parsed.extensions,
          };
        }
      } catch {
        this.log('Failed to parse PAYMENT-REQUIRED header, using defaults');
      }
    }
    const fallback = {
      accepted: {
        scheme: 'exact',
        network: `eip155:${CHAIN_ID}`,
        amount: '0',
        asset: USDC_ADDRESS,
        payTo: '',
        maxTimeoutSeconds: 300,
        extra: { name: 'USD Coin', version: '2' },
      },
    };
    MISSING_REQUIREMENTS.add(fallback.accepted);
    return fallback;
  }

  /**
   * Get payment requirements for a quote-based endpoint.
   * Quote-based routes don't include payment-required header on the initial 402.
   * If missing, probe with quote ID (no payment) to trigger the x402 middleware's 402.
   */
  private async getAcceptedRequirements(
    initialResp: Response,
    endpoint: string,
    payload: Record<string, unknown>,
    quoteId: string,
    signal?: AbortSignal,
    extraHeaders?: Record<string, string>,
    probeKeyedReplay = false,
  ): Promise<
    | {
        accepted: PaymentRequirements;
        resource?: { url: string; description?: string; mimeType?: string };
        extensions?: Record<string, unknown>;
        response?: undefined;
      }
    | { response: Response }
  > {
    const header = initialResp.headers.get('payment-required');
    if (header && !probeKeyedReplay) {
      return this.parsePaymentRequired(header);
    }
    // Carries X-Approval-Id and Idempotency-Key so a policy-held probe reaches x402
    // and a keyed retry can short-circuit on a replayed or non-402 server response.
    const probeResp = await this.makeRequest(endpoint, payload, undefined, quoteId, signal, undefined, extraHeaders);
    if (probeResp.status !== 402) {
      return { response: probeResp };
    }
    return this.parsePaymentRequired(probeResp.headers.get('payment-required') ?? header);
  }

  private async signPaymentAuthorization(
    paymentInfo: PaymentInfo,
    accepted: PaymentRequirements,
    resource?: { url: string; description?: string; mimeType?: string },
    extensions?: Record<string, unknown>,
  ): Promise<SignedPayment> {
    // Every payment is signed here, so the per-transaction cap is checked against the amount actually
    // signed, not only the quote: the header can resolve to a different charge.
    this.assertWithinBudget(paymentInfo.amount);
    // Credits may cover the full cost - send a zero-cost authorization so the server
    // always receives a payment-signature header (avoids 402 from x402 SDK).
    if (parseFloat(paymentInfo.amount) === 0) {
      this.log('Credits cover full cost — sending zero-cost authorization');
      return { auth: {
        x402Version: 2,
        ...(resource ? { resource } : {}),
        ...(extensions ? { extensions } : {}),
        accepted,
        payload: {
          signature: '0x',
          authorization: {
            from: this.provider.address,
            to: paymentInfo.payTo,
            value: '0',
            validAfter: '0',
            validBefore: '0',
            nonce: '0x' + '00'.repeat(32),
          },
        },
      } };
    }

    if (this._accessToken) {
      throw new InsufficientCreditsError(
        `Credits do not cover $${paymentInfo.amount}; top up credits or use a wallet session`,
        parseFloat(paymentInfo.amount),
      );
    }

    const reservation = await this.ensureUsdcBalance(paymentInfo);

    const now = Math.floor(Date.now() / 1000);
    const nonce = ethers.randomBytes(32);
    const value = ethers.parseUnits(paymentInfo.amount, paymentInfo.token.decimals);
    const validAfter = now - 300; // Buffer for clock skew
    const validBefore = now + 3600;
    const nonceHex = ethers.hexlify(nonce);

    // Use the server's full EIP-712 domain, including chainId, so the signature matches its network.
    const domainName = (accepted.extra?.name as string) || 'USD Coin';
    const domainVersion = (accepted.extra?.version as string) || '2';
    const chainId = chainIdFromNetwork(accepted.network ?? paymentInfo.network) ?? CHAIN_ID;

    let signature: string;
    try {
      signature = await this.provider.signTypedData(
      {
        name: domainName,
        version: domainVersion,
        chainId,
        verifyingContract: paymentInfo.token.address
      },
      {
        TransferWithAuthorization: [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' },
          { name: 'validBefore', type: 'uint256' },
          { name: 'nonce', type: 'bytes32' }
        ]
      },
      {
        from: this.provider.address,
        to: paymentInfo.payTo,
        value,
        validAfter,
        validBefore,
        nonce: nonceHex
      }
      );
    } catch (err) {
      this.releaseUsdcReservation(reservation);
      throw err;
    }

    return { reservation, auth: {
      x402Version: 2,
      ...(resource ? { resource } : {}),
      ...(extensions ? { extensions } : {}),
      accepted,
      payload: {
        signature,
        authorization: {
          from: this.provider.address,
          to: paymentInfo.payTo,
          value: value.toString(),
          validAfter: validAfter.toString(),
          validBefore: validBefore.toString(),
          nonce: nonceHex,
        },
      },
    } };
  }
}

export type { PaymentDiagnostics } from './errors';
