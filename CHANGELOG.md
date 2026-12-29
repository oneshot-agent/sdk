# Changelog

## Unreleased

- `BudgetExceededError.reason` is `undefined`, not `'daily'`, when the API withholds the budget details from a compute call sent without a proof (#5255).
- `InboxEmail` types `body` and `body_html` as `string | null`: the API returns `null` for a message without that body, and for one it withholds, which now carries `content_withheld: true` (#5207).
- `voice()` now enforces `totalTimeoutMs` from quote through polling and preserves known request and receipt IDs on timeout (#5120).
- `browser()` now honors `totalTimeoutMs` from quote through polling. After acceptance, `RequestTimeoutError` includes the known request and receipt IDs (#5119).
- `subscribeToTask` now stops waiting on caller abort or the opening deadline even if the transport stalls on response headers or a non-SSE error body (#5079).
- `ActionPolicy` types the outbound limits the policy endpoint already accepts and returns: `daily_caps` (`per_agent` and `per_goal` caps for `email`, `sms`, `voice`, `linkedin` and `commerce`) and `quiet_hours` (`start`, `end`), each also `null`. `per_agent` and `per_goal` may each be `null` too, which the API saves as an omitted scope. `agent.policy.set` and `agent.policy.get` no longer need a cast for them. Adds `OutboundChannel`, `OutboundChannelCaps`, `ActionPolicyDailyCaps` and `ActionPolicyQuietHours` (#5010).
- `subscribeToTask` no longer waits for the transport to finish cancelling when iteration ends at a terminal event, `break` or an error: it requests cancellation once, releases the stream and ignores a later cancellation failure. A connection whose cancellation never settles used to hang the iterator and keep the stream locked (#4994).
- Add `getComputeDelivery(goalId, deliveryId)` over `GET /v1/compute/{goalId}/deliveries/{deliveryId}` to read the content a private-storage `case.result` webhook leaves out. Returns `{ id, goal_id, session_id, status, created_at, payload }` (`ComputeDelivery`); a `deliveryId` that is not a UUID throws `ValidationError` before any request (#4970).
- Add `downloadComputeArtifact(goalId, jobId, object, { timeoutMs, signal })` over `GET /v1/compute/{goalId}/artifacts/{jobId}` to issue and redeem short-lived private artifact links for exact `Uint8Array` bytes, requiring HTTPS and refusing redirects and off-origin links before forwarding authorization (#4926).
- `research()` defaults polling to 180 seconds for `quick` (or omitted) depth and 600 seconds for `deep`; explicit `timeout` overrides and `wait: false` are unchanged (#4910).
- Add `sendComputeEvent` and `sendComputeEvents` to submit goal events and inspect partial batch refusals without polling (#4889).
- `cancelComputeCases` cancels one batch by keys, states or key prefix without stopping the goal. Pass `next_cursor` explicitly to continue (#4885).

## 0.70.0 — 2026-12-22

- Add `uploadComputeDocument(bytes, mime)` and `deleteComputeDocument(documentId)` over `POST /v1/compute/documents` and `DELETE /v1/compute/documents/{id}`. An upload sends the raw PDF, PNG or JPEG bytes with their Content-Type and returns `{ document_id, mime, pages, sha256, expires_at }` (`ComputeDocument`) for `params.document_extraction.documents` or a contract template. A refusal throws `ToolError` with the status and body (#4890).
- `smsInboxList` accepts `cursor` and returns `has_more` and `next_cursor` for reading older texts (#4864).
- Add `listComputeGoals({ limit, cursor })` over `GET /v1/compute`, returning `{ goals, next_cursor, limit }` (`ComputeGoalPage` and `ComputeGoalSummary`) so clients can rediscover their compute goals after restarting (#4859).
- `budgets.perTransaction` is checked against the amount the wallet signs, which comes from the payment header, not only against the quote. `fundComputeGoal` and quoted calls made without `maxCost` (compute, voice, SMS, build, browser, commerce, quoted lookups) used to check the quote only, so a higher header amount would have been signed. A refused payment throws `BudgetExceededError` before anything is signed. Thanks to Roqeebah Abdulganiy ([@Chandrasura25](https://github.com/Chandrasura25)) for reporting the missing budget check in the shared quote-and-pay helper.
- A priced 402 with no usable `PAYMENT-REQUIRED` header now throws `PaymentError` (`reason: 'missing_payment_requirements'`) before signing. It used to send a zero-value authorization, which the API rejects with an unclear error.

## 0.69.0 — 2026-12-16

- `inboxList` takes `cursor` and `InboxListResult` adds `next_cursor`: follow it while `has_more` is true to read past the first 100 emails, each returned once (#4778).

## 0.68.1 — 2026-12-14

- `OneShot.route()` now rejects dot segments in paths and substituted parameters before signing or sending a request. This prevents URL normalization from changing the destination (#4746).

## 0.68.0 — 2026-12-14

- Call `deleteBridgeRecordings(id)` after a bridge ends to discard its audio and transcript. The call log remains available. Check `recording.status` for `deleting` or `deleted`.

## 0.67.0 — 2026-12-14

- Start live calls with verified caller IDs, bridge two people or open a session with an optional AI opener. Call `takeoverVoiceSession` to remove the AI while both people stay connected.
- `voice()` takes `max_hold_minutes` (0 to 60, default 0): how long the call may wait on hold for a person, on top of `max_duration_minutes`. The wait poll adds it. `VoiceCallResult` adds `hold_seconds` (#4474).
- A completed result keeps its `workbook_url`: the download path the API sends beside `result` for VAT working papers. `waitForResult` and waited tool calls used to drop it. The completion push carries it too, so the result is the same whichever of the push and the poll arrives first. A job with no workbook has no `workbook_url` (#4539).
- `voice()` takes `consent`: the attestation `{ type, obtained_at, source }` an AI call to a US number needs, one for every number or an array with one entry (or null) per number. Without it the API refuses the call with `consent_required` before payment. `VoiceConsent` is exported (#4414).
- `agent.policy.set` and `agent.approvals.create` send the input as it was when called. A change made to those objects while the wallet signed used to reach the API, on the first request and on the clock-correction retry. Other requests are sent as before (#4502).
- A `ComputeDoneCheck` event count accepts `watch_changed`: a change found by a watch the goal made.
- `browser()` takes `max_wait_minutes` (5 to 120, default 30): the longest the task may run, a site's waiting room included. The wait poll defaults to that plus two minutes. `BrowserResult` adds `waited_seconds` and `waiting_room`; `BrowserQuote` adds `max_wait_minutes` and `wait_ceiling`.
- Add `createProfile`, `listProfiles`, `getProfile`, `updateProfile` and `deleteProfile` for owner profiles: a household (contact details, up to 10 people, custom fields) or a business (contact details and custom fields) that a goal acts for with `params.owner_profile: { profile_id }`. Details are encrypted when stored and never returned; reads answer the visible part (`OwnerProfile.visible`: roles, first names, ages, grades and the paths of the fields present). An agent holds at most 5 profiles. `OwnerProfile`, `OwnerProfileCreate`, `OwnerProfileUpdate`, `ProfilePerson`, `ProfileContact` and `ProfileCustomField` are exported.

## 0.66.0 — 2026-12-03

- `approvals.waitFor` honours cancellation and its timeout during signing, fetch and response-body reads. Cancellation stops polling without withdrawing the approval. Timeout returns the latest snapshot, or throws `OneShotError('Approval wait timed out')` if no snapshot arrived (#4257).
- `compute()` sends `budget_usdc: 0` instead of dropping it, so the API refuses it and the call throws `ValidationError` before any payment. It used to be left out, and the goal was quoted and paid at OneShot's estimate. A positive budget is sent as before, and an omitted one is still estimated (#4121).
- `subscribeToTask` recovers from clock skew like other reads do: a clock-window proof refusal before the stream opens (A2A returns it inside the JSON-RPC error's `data`) corrects the signing clock from `server_time` and opens once more with a fresh nonce, inside the same deadline and abort signal. Token sessions, other refusals and errors after the stream starts are thrown as before (#4118).
- `createTaskPushNotificationConfig`, `getTaskPushNotificationConfig`, `listTaskPushNotificationConfigs` and `deleteTaskPushNotificationConfig` manage the callback URLs on a compute goal you own; its terminal status is POSTed to each. Create and delete send a write proof, get and list a read proof, and an access token works for all four. `TaskPushNotificationConfig`, `PushNotificationAuthentication`, `CreateTaskPushNotificationConfigOptions`, `ListTaskPushNotificationConfigsOptions` and `TaskPushNotificationConfigList` are exported (#4082).
- `maxCost` is checked against the amount the payment actually signs, not only the quote total (#4141).
- Phone-reveal waits keep to their deadline through signing, fetches and body reads, and return the latest snapshot when it passes (#4089).
- Add `getComputeOutputsPage(goalId, { limit, cursor })`, returning `{ outputs, next_cursor }`; `getComputeOutputs` still returns the first page (#4075).
- Add `subscribeToTask(taskId, { signal })`: one bounded SSE connection to an existing platform A2A task, yielding `A2ATaskEvent`s; it never reconnects (#4081).
- `browser()` waits up to 1920 seconds by default, the worker's supported execution window, instead of 300 (#4325).
- `ComputeTask.status` is typed as its six states and `phase` is the phase name (`string | null`); failed tasks carry `failure_class` and `error` (#3953, #3932).
- Types follow the API: `ComputeEndReason` adds `limit_reached`, goal warnings add `value_field_without_result_address`, and domains carry `email_authentication` (#4356, #3831, #3878).

## 0.65.0

- `personFind` sends `limit: 25` when none is given, not 100. The server prices a search per person in its limit, so older releases pay for 100 people on a call with no limit.

## 0.64.0

- `compute()` takes `purchase_limit_usdc`, the most per purchase, all in. The quote funds it and `price.purchases` shows what it adds; a live total above it waits for your approval. Without it, purchases are not funded and the goal pauses at one it can't afford. `ComputeGoalScope` accepts the same field, and warnings gain `purchase_limit_over_budget`.
- `quoteDomain(name, { mailbox_mode, addresses })` picks the domain's mode (`relay` by default, or `mailbox`) and its addresses (1 to 10, default `['agent']`). Quoting a domain you already have with new addresses prices adding them (`setup: 'domain_addresses'`); `buyDomain` buys either quote. `email()` drops `mailbox_mode`: a send never sets up a domain or an address. When the email quote answers `no_sending_domain` or `address_not_set_up`, `email()` returns the setup quote as `confirmation_required`, or `setup_required` / `setup_pending` with `requirements`, and sends nothing. `from_domain` alone sends from the domain's main address. `DomainWarmupState` gains `not_warmed` (relay domains and addresses, which are never warmed) (#3604).
- #3482: `ComputeEndReason` gains `runner_retired`: a goal left on the retired planner runner was ended with its unused budget credited, and can be started again as a new goal.
- #3174: Goal status includes `tool_requests` with each request's need, status and optional live tool name.
- A paid call answered `500 settlement_ambiguous` throws `SettlementAmbiguousError` with `settlementId` instead of a generic `ToolError(500)`. The payment may have gone through: don't pay again for the call; if it landed and the call did not run, it is credited to your account. It is not a `ToolError`, so a retry-on-5xx wrapper no longer signs a second payment, and an ETH-mode balance reservation is kept for it (#3489).

## 0.63.0

- Add `quoteDomain` and `buyDomain` for separate account setup. New-domain email confirmation buys the exact setup quote without sending; send separately after verification. Setup responses expose price and billing terms (#3387).

## 0.62.0

- Add `continueComputeGoalWithoutTool(goalId, { message })` to release a goal held in `awaiting_tool` without the tool it requested; the goal resumes with the message. `GoalStatus` gains `awaiting_tool` and `ComputeEndReason` gains `tool_timeout` (#3173).

## 0.61.0

- Add `disputeComputeGoal(goalId, { reason })` to dispute a goal that ended `impossible_unverified`; the dispute is recorded on the goal and its receipt and refunds nothing. `ComputeEndReason` gains `impossible` and `impossible_unverified` (#2705).
- Every person, company and business method takes `fresh: true` to bypass OneShot's shared store of earlier lookups and refresh it; their results carry `cached` and `fetched_at` (#2593).

## 0.60.0

- Deliver each signed proof once. Every send that carries `x-agent-proof` now asks for a connection of its own (`Connection: close`, `keepalive: false`), so in Bun the fetch has no pooled socket to re-send it on. A browser's fetch drops `Connection` as a forbidden request header and reads `keepalive` differently, so in a browser the HTTP stack's own pooling and retry rules still apply and the replayed-read recovery below is the SDK's only defence. Bun 1.3.13's fetch re-sent a request byte for byte on a fresh connection when the pooled socket it chose closed after the server had read it; the API spent the nonce on the first copy and rejected the second as a replay. With this change that socket death surfaces as a network error to the caller instead. The signed-send paths of 0.53.1 and 0.58.0 each sign their own proof per send; the duplicate came from below the SDK, and SDKs before this change keep producing it (#2517).
- Recover a read that still reached the API twice (a retrying proxy, a wrapper re-sending a captured header): when the API refuses a read's proof as already used (`proof_required`, nonce replay), sign a fresh proof and read once more. Writes are never repeated (#2517).

## 0.59.0

- Support access-token expiry and approval context for Identity Verification.
- Sign Identity Verification payment requests so retries retain the caller identity.

## 0.58.0

- Add public tool discovery and connected-system reads across SDK and framework adapters.
- Add connections listing, vehicle fuel economy and compound hazard lookup tools.
- Allow email replies to reference an agent-owned sent email.

## 0.57.0

- Add caller identity and shared voice-stack options to voice calls.
- Return call outcomes, recordings, and transcripts in voice results.
- Wait for calls to finish by default, with duration-aware polling timeouts.

## 0.56.0

- Add Predict simulation and forecast models across the SDK and adapters.
- Add compute polling cancellation, status callbacks, and retry timing; refresh expired agent proofs.
- Support unified person identity inputs and new protein lookup tools.

## 0.55.0

- Add typed Solve requests and results for routing, allocation, packing, and scheduling.
- Update lookup surfaces and person-profile inputs.

## 0.54.0

- Add single-use browser profile setup links and completion status for account sign-in.
- Clarify pending phone lookups when a reveal has no definite response yet.

## 0.53.1

- Allow five minutes for person dossier polling by default, while preserving caller timeouts.
- Describe phone lookup outcomes and the current per-person pricing contract.

## 0.53.0 — breaking release (#1336)

- Renamed `commerceSearch()` → `productFind()`; `CommerceSearchOptions`, `CommerceSearchProduct`, `CommerceSearchResult` → `ProductFindOptions`, `ProductFindProduct`, `ProductFindResult`, without aliases.
- Product discovery now calls `POST /v1/tools/find/product` (price key `find/product`), replacing `POST /v1/tools/commerce/search` (`commerce/search`). Input, results and Purchase compatibility are unchanged.
- Release together with the person/company and other tool renames in #1334 and #1382; publish only with the coordinated server release.
