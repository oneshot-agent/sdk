/**
 * Approvals and action policies.
 *
 * An action policy decides which paid calls with an outside side effect (email,
 * SMS, voice, commerce, physical mail, LinkedIn actions, builds, browser tasks) run,
 * are denied, or wait for a named human. A held call throws
 * `ApprovalRequiredError` carrying an `approvalId`; once the approver says yes,
 * repeat the same call with `{ approvalId }` and it runs once.
 *
 * @example
 * ```typescript
 * await agent.policy.set({
 *   approver: { email: 'ops@acme.com' },
 *   rules: [{ tool: 'commerce', when: { amount_over_usdc: 50 }, action: 'require_approval' }],
 * });
 * try {
 *   await agent.commerceBuy(order);
 * } catch (err) {
 *   if (!(err instanceof ApprovalRequiredError)) throw err;
 *   const decided = await agent.approvals.waitFor(err.approvalId);
 *   if (decided.status === 'approved') await agent.commerceBuy({ ...order, approvalId: err.approvalId });
 * }
 * ```
 */
import { OneShotError } from './errors';
import { abortable, deadlineScope } from './deadline';

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled' | 'consumed';

export interface Approval {
  visibility?: 'withheld' | 'unknown';
  withheld_reason?: string;
  can_approve?: boolean;
  approval_id: string;
  source: 'policy' | 'api' | 'compute';
  tool: PolicyTool | null;
  status: ApprovalStatus;
  action_summary: string;
  preview: Record<string, unknown> | null;
  policy_rule: string | null;
  /** Which approver was paged; the address is masked. */
  approver: { channel: 'email' | 'sms'; address: string };
  expires_at: string;
  /** After approval: the held call must be retried before this time. */
  use_by: string | null;
  decided_at: string | null;
  decided_via: 'link' | 'api' | 'org' | 'timeout' | null;
  decision_note: string | null;
  /** Signed $0 receipt recording the decision. */
  decision_receipt_id: string | null;
  consumed_at: string | null;
  notified: boolean;
  notify_error: string | null;
  compute: { goal_id: string; task_id: string } | null;
  created_at: string;
}

export interface ApprovalPage {
  approvals: Approval[];
  next_cursor: string | null;
}

export interface CreateApprovalOptions {
  /** What the human is deciding, in one line. */
  action_summary: string;
  /** Details shown to the approver (up to 4000 characters as JSON). */
  preview?: Record<string, unknown>;
  approver: { email?: string; phone?: string };
  /** Seconds until the request expires unanswered (= denied). Default 3600, max 7 days. */
  expires_in_seconds?: number;
}

export type PolicyTool =
  | 'email' | 'sms' | 'voice' | 'commerce'
  | 'physical_mail' | 'practice_appointments_book' | 'crm_notes_create' | 'crm_contacts_upsert' | 'crm_deals_update' | 'crm_tasks_create'
  | 'linkedin_invite' | 'linkedin_invite_withdraw' | 'linkedin_react' | 'linkedin_reply' | 'linkedin_message'
  | 'build' | 'browser'
  | 'identity';

export interface ActionPolicyRule {
  id?: string;
  tool: PolicyTool | '*';
  when: {
    always?: true;
    amount_over_usdc?: number;
    recipients_over?: number;
    /** Email only. */
    recipient_domain_not_in?: string[];
    outside_hours?: { timezone: string; start: string; end: string; days?: number[] };
  };
  action: 'require_approval' | 'deny';
}

export type OutboundChannel = 'email' | 'sms' | 'voice' | 'linkedin' | 'commerce';

/** Sends allowed per UTC day on each channel: a whole number from 0 to 1,000,000. An omitted channel keeps its default. */
export type OutboundChannelCaps = Partial<Record<OutboundChannel, number>>;

/** A null scope is accepted like an omitted one: its channels use their defaults, and the saved policy leaves it out. */
export interface ActionPolicyDailyCaps {
  per_agent?: OutboundChannelCaps | null;
  per_goal?: OutboundChannelCaps | null;
}

/** `HH:MM` bounds, in the recipient's local time, between which no text or call goes out. May wrap past midnight. */
export interface ActionPolicyQuietHours {
  start: string;
  end: string;
}

export interface ActionPolicy {
  enabled?: boolean;
  rules: ActionPolicyRule[];
  approver?: { email?: string | null; phone?: string | null };
  /** Seconds an approver has to decide a held call. Default 3600. */
  timeout_seconds?: number;
  /** Omitted or null applies the default caps. */
  daily_caps?: ActionPolicyDailyCaps | null;
  /** Omitted or null applies the default 21:00 to 08:00. */
  quiet_hours?: ActionPolicyQuietHours | null;
}

type Request = <T>(path: string, method: string, body?: unknown, scope?: 'read' | 'write', signal?: AbortSignal) => Promise<T>;

/** Wait `ms`, rejecting at once if `signal` aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new OneShotError('Operation cancelled'));
    const onAbort = () => { clearTimeout(timer); reject(new OneShotError('Operation cancelled')); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const TERMINAL: ApprovalStatus[] = ['approved', 'denied', 'expired', 'cancelled', 'consumed'];

export class Approvals {
  constructor(private readonly request: Request) {}

  /** Ask a named human to decide something. The agent reads the decision itself. */
  async create(options: CreateApprovalOptions): Promise<Approval> {
    return this.request<Approval>('/v1/approvals', 'POST', options, 'write');
  }

  async get(approvalId: string, options: { signal?: AbortSignal } = {}): Promise<Approval> {
    return this.request<Approval>(`/v1/approvals/${encodeURIComponent(approvalId)}`, 'GET', undefined, undefined, options.signal);
  }

  async list(options: { status?: ApprovalStatus; limit?: number } = {}): Promise<Approval[]> {
    return (await this.listPage(options)).approvals;
  }

  async listPage(options: { status?: ApprovalStatus; limit?: number; cursor?: string } = {}): Promise<ApprovalPage> {
    const qs = new URLSearchParams();
    if (options.status) qs.set('status', options.status);
    if (options.limit) qs.set('limit', String(options.limit));
    if (options.cursor !== undefined) qs.set('cursor', options.cursor);
    const q = qs.toString();
    const data = await this.request<ApprovalPage>(`/v1/approvals${q ? `?${q}` : ''}`, 'GET');
    return { approvals: data.approvals, next_cursor: data.next_cursor ?? null };
  }

  /** Withdraw a pending approval. */
  async cancel(approvalId: string): Promise<Approval> {
    return this.request<Approval>(`/v1/approvals/${encodeURIComponent(approvalId)}/cancel`, 'POST', {}, 'write');
  }

  /**
   * Poll until the approval is decided (or expires). Resolves with the final
   * approval; it never throws on a denial — check `status`.
   * The timeout includes in-flight reads and returns the latest snapshot, or
   * throws OneShotError('Approval wait timed out') if none arrived. Cancellation
   * throws OneShotError('Operation cancelled') without withdrawing the approval.
   */
  async waitFor(approvalId: string, options: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal } = {}): Promise<Approval> {
    const rawTimeoutMs = options.timeoutMs ?? 24 * 3600 * 1000;
    const timeoutMs = rawTimeoutMs === Infinity ? Infinity : Number.isNaN(rawTimeoutMs) ? 0 : Math.max(0, rawTimeoutMs);
    const deadline = Date.now() + timeoutMs;
    const interval = Math.max(1000, options.intervalMs ?? 5000);
    const { signal } = options;
    const scope = deadlineScope(signal, timeoutMs);
    let latest: Approval | undefined;
    const onTimeout = (): Approval => {
      if (latest) return latest;
      throw new OneShotError('Approval wait timed out');
    };
    try {
      for (;;) {
        scope.signal.throwIfAborted();
        if (Date.now() >= deadline) return onTimeout();
        const approval = await abortable(this.get(approvalId, { signal: scope.signal }), scope.signal);
        scope.signal.throwIfAborted();
        if (Date.now() >= deadline) return onTimeout();
        latest = approval;
        if (TERMINAL.includes(approval.status)) return approval;
        if (Date.now() + interval > deadline) return approval;
        await sleep(interval, scope.signal);
      }
    } catch (error) {
      if (signal?.aborted) throw new OneShotError('Operation cancelled');
      if (scope.timedOut() || Date.now() >= deadline) return onTimeout();
      throw error;
    } finally {
      scope.close();
    }
  }
}

export class ActionPolicies {
  constructor(private readonly request: Request) {}

  /** The current policy, or null when the agent has none. */
  async get(): Promise<ActionPolicy | null> {
    return this.request<ActionPolicy | null>('/v1/agents/me/action-policy', 'GET');
  }

  /** Replace the whole policy: a field left out returns to its default, it does not keep the stored value. Wallet sessions only. */
  async set(policy: ActionPolicy): Promise<ActionPolicy> {
    return this.request<ActionPolicy>('/v1/agents/me/action-policy', 'PUT', policy, 'write');
  }

  /** Remove the policy: every call runs as it did before. Wallet sessions only. */
  async delete(): Promise<void> {
    await this.request<null>('/v1/agents/me/action-policy', 'DELETE', undefined, 'write');
  }
}
