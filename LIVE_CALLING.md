# Live calling and speech

## AI opener and takeover

Pass `ai_opener` when creating a session to have an assistant introduce the
caller after a human answers. The person stays connected and can speak at any
time. The assistant leaves after saying `handoff_line`; takeover removes it
early without hanging up either person or skipping the target. Omit `ai_opener`
for a person-led session. The session quote includes the AI leg when enabled.

```json
{
  "voice_profile": "named",
  "objective": "Introduce Sam and hand over the call.",
  "context": "Returning a requested call about an appointment.",
  "caller_name": "Sam",
  "handoff_line": "Sam, over to you.",
  "max_seconds": 30
}
```

Only `context` is optional. `max_seconds` is an integer from 1 to 3600,
including setup. Use 2–140 characters for `handoff_line`. For an AI opener or
`speech`/`audio_url` voicemail, supply real `consent` on each target covered by
the account's consent rules. Never invent consent.

## TypeScript

Use `agent.voice({ ...call, voiceProfile: 'live', voice: 'cedar' })` to choose
a profile and speaker for an outbound call. The alias `voice_profile` is supported.
Read `await agent.voicePreference()` for the saved choice and voice catalog.
Wallet sessions can save `await agent.setVoicePreference('female')` or reset
with `'auto'`. Omit `voice` to use the saved choice. Explicit `'auto'` follows
the caller identity for this call. Janine defaults to a female voice.
Both `'male'` and `'female'` work across profiles. An exact name requires a
compatible profile. The quote pins the speaker through payment.

For a human-led call, verify the person's
phone with `addCallerId(phone)`: the carrier rings it and the person enters the
returned `code`. Use `callerIds()` to check verification and `deleteCallerId(id)`
to remove it. Verification changes require a wallet or OAuth session.

```typescript
const call = await agent.bridgeCall({
  person_number: '+442079460000', target_number: '+442079460001',
  connect: 'on_confirm', record: 'ask',
});
await agent.connectBridgeCall(call.id);
// Resume only after the people on the call consent to recording.
await agent.recordBridgeCall(call.id, false);
const state = await agent.getBridgeCall(call.id);
await agent.hangupBridgeCall(call.id);
```

After a bridge ends, `await agent.deleteBridgeRecordings(id)` discards its audio and transcript.
Poll `getBridgeCall(id)` while `recording.status` is `deleting`. The final status is `deleted`.
The call and its charges remain available.

`bridgeCall` and `voiceSession` return on admission without polling, even when
`wait: true` is supplied. They use the normal quote/payment transport, including
`maxCost`, `idempotencyKey` and `approvalId`. Keep a returned `webhook_secret` if
you supplied a webhook. Read status after an uncertain control response before
retrying; creating a new call can ring the person again.

```typescript
const session = await agent.voiceSession({
  person_number: '+442079460000', record: 'ask', voicemail: { mode: 'skip' },
});
await agent.addVoiceSessionTargets(session.id, [{ number: '+442079460001' }]);
const current = await agent.getVoiceSession(session.id);
if (current.current_target_id) await agent.skipVoiceSession(session.id, current.current_target_id);
await agent.endVoiceSession(session.id);
const audio = await agent.speech({ text: 'Hello there.', format: 'mp3', voice_profile: 'named' });
```

`recordVoiceSession(id)` starts session recording after consent. Voicemail modes
are `skip`, `person`, `audio_url` (with `audio_url`) and `speech` (with `text` and
optional `voice_profile`). Session responses omit speech `text` after retention erases it.
Target batches accept 1–50 entries,
with optional `recipient_timezone`, `not_after` and `metadata`. Quiet hours and
suppression checks remain server-enforced.

With `opener` set to the `VoiceSessionOpener` object above:

```typescript
const started = await agent.voiceSession({ person_number: '+442079460000', ai_opener: opener });
await agent.addVoiceSessionTargets(started.id, [{ number: '+442079460001', consent }]);
// Invoke when the caller wants to interrupt the assistant.
const takeOver = () => agent.takeoverVoiceSession(started.id);
```

## Python

All methods have blocking and async forms (prefix the name with `a`):

| Operation | Python method |
| --- | --- |
| Verify / list / remove caller IDs | `add_caller_id(phone)`, `caller_ids()`, `delete_caller_id(id)` |
| Start a human-led bridge | `bridge_call(person_number, target_number, **options)` |
| Bridge controls and state | `connect_bridge_call(id)`, `hangup_bridge_call(id)`, `record_bridge_call(id, paused)`, `get_bridge_call(id)` |
| Start a calling session | `voice_session(person_number, ai_opener=opener, **options)` (opener optional) |
| Session controls and state | `add_voice_session_targets(id, targets)`, `takeover_voice_session(id)`, `skip_voice_session(id, target_id=None)`, `record_voice_session(id)`, `end_voice_session(id)`, `get_voice_session(id)` |
| Render audio | `speech(text, format, voice_profile=..., voice=...)` |

Caller ID verification rings your phone; enter the returned `code` there and
check `caller_ids()` for verified status. Verification changes require a wallet
or OAuth session. Bridge/session creation returns immediately so you can control
the call, regardless of `wait`. Pass `max_cost`, `idempotency_key`, `timeout_sec`
and `approval_id` as transport options; these are not sent in the request body.
Keep the returned `webhook_secret` when supplying `webhook_url`.

```python
session = await client.avoice_session(
    "+442079460000", record="ask", voicemail={"mode": "skip"},
)
await client.aadd_voice_session_targets(session["id"], [{"number": "+442079460001"}])
state = await client.aget_voice_session(session["id"])
if state["current_target_id"]:
    await client.askip_voice_session(session["id"], state["current_target_id"])
await client.aend_voice_session(session["id"])
audio = await client.aspeech("Hello there.", "mp3", voice_profile="named")
```

Targets support `recipient_timezone`, `not_after`, `metadata` and `consent`.
Voicemail modes are `skip`, `person`, `audio_url` (with `audio_url`) and `speech`
(with `text` and optional `voice_profile`). Obtain consent before recording or
using AI/prerecorded voicemail where required; never invent it. Supplying the
current `target_id` when skipping protects retries from skipping a later target.
For an opener, use `await client.avoice_session(person_number, ai_opener=opener)`
with the `VoiceSessionOpener` dict above. Once the assistant is speaking, use
`await client.atakeover_voice_session(session["id"])` to interrupt it. Existing
`voice` and `avoice` accept `voice_profile` and `voice` for AI calls. Use
`get_voice_preference()` and `set_voice_preference("auto")` to read or reset
the saved choice. Async methods have the prefix `a`.

## MCP

- `oneshot_voice_caller_id_add`, `_list`, `_delete`: verify your phone, check its
  status, or remove it. Enter the returned verification code on the phone when
  the carrier rings. Writes require a wallet or OAuth session.
- `oneshot_voice_bridge`, `_get`, `_connect`, `_hangup`, `_recording`: connect a
  verified person's phone to a target, with confirmation and recording controls.
- `oneshot_voice_session_create`, `_add_targets`, `_get`, `_takeover`, `_skip`, `_recording`,
  `_end`: keep the person connected while dialling targets one at a time.
- `oneshot_speech`: turn text into an MP3 or WAV file, optionally selecting a
  `voice_profile` and a named `voice` within that profile.

Create returns immediately with an ID for controls. Keep the returned webhook
secret when configuring a webhook. Start recording only after consent. Supply
`target_id` when skipping so retries cannot skip a later target. Pass the object
above as `ai_opener` to `oneshot_voice_session_create`, then call
`oneshot_voice_session_takeover` with `{"id": "<session id>"}` to interrupt the
assistant. `oneshot_voice` accepts
`voice_profile` and `voice` for autonomous AI calls.

For a bridge or session held by action policy, retry the same input with the
returned `approval_id` after a human approves it. The adapter sends it as the
approval header rather than part of the call payload.

## LangChain

`OneShotToolkit.get_tools()` includes caller ID verification/list/delete,
bridged-call creation/get/connect/hangup/recording, calling-session
creation/get/add-targets/takeover/skip/recording/end, and speech generation. They use the
same `oneshot_voice_caller_id_*`, `oneshot_voice_bridge*`,
`oneshot_voice_session_*` and `oneshot_speech` names as MCP.

Import individual classes such as `BridgeCallTool`, `VoiceSessionTool`,
`VoiceSessionAddTargetsTool` and `SpeechTool` from `langchain_oneshot`.
Both `invoke` and `ainvoke` return JSON text with the SDK result. Creation returns
on admission so an agent can control the live call. Caller ID verification rings
the person's own phone and returns the code to enter there. Obtain consent before
recording or leaving AI/prerecorded voicemail; never invent it. `target_id` on
session skip protects retries from skipping a later target. `VoiceTool` accepts
`voice_profile` and `voice`. Pass `ai_opener` to `VoiceSessionTool` as in MCP. To take over,
import `VoiceSessionTakeoverTool` from `langchain_oneshot` and call
`VoiceSessionTakeoverTool(client=client).invoke({"id": session_id})`.

For a voice call, bridge or session held by action policy, retry the same input with the
returned `approval_id` after a human approves it. The adapter sends it as the
approval header rather than part of the call payload.
