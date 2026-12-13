# Live calling and speech

## TypeScript

`voice({ ..., voiceProfile: 'named' })` selects a configured AI voice profile
(`voice_profile` remains supported). For a human-led call, verify the person's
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
optional `voice_profile`). AI or prerecorded voicemail for US targets requires
consent on each target; never invent consent. Target batches accept 1–50 entries,
with optional `recipient_timezone`, `not_after` and `metadata`. Quiet hours and
suppression checks remain server-enforced. AI opener and takeover are deferred
until the API supports them.

## Python

All methods have blocking and async forms (prefix the name with `a`):

| Operation | Python method |
| --- | --- |
| Verify / list / remove caller IDs | `add_caller_id(phone)`, `caller_ids()`, `delete_caller_id(id)` |
| Start a human-led bridge | `bridge_call(person_number, target_number, **options)` |
| Bridge controls and state | `connect_bridge_call(id)`, `hangup_bridge_call(id)`, `record_bridge_call(id, paused)`, `get_bridge_call(id)` |
| Start a calling session | `voice_session(person_number, **options)` |
| Session controls and state | `add_voice_session_targets(id, targets)`, `skip_voice_session(id, target_id=None)`, `record_voice_session(id)`, `end_voice_session(id)`, `get_voice_session(id)` |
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
AI opener and takeover await their API implementation. Existing `voice` and
`avoice` accept `voice_profile` for AI calls.

## MCP

- `oneshot_voice_caller_id_add`, `_list`, `_delete`: verify your phone, check its
  status, or remove it. Enter the returned verification code on the phone when
  the carrier rings. Writes require a wallet or OAuth session.
- `oneshot_voice_bridge`, `_get`, `_connect`, `_hangup`, `_recording`: connect a
  verified person's phone to a target, with confirmation and recording controls.
- `oneshot_voice_session_create`, `_add_targets`, `_get`, `_skip`, `_recording`,
  `_end`: keep the person connected while dialling targets one at a time.
- `oneshot_speech`: turn text into an MP3 or WAV file, optionally selecting a
  `voice_profile` and a named `voice` within that profile.

Create returns immediately with an ID for controls. Keep the returned webhook
secret when configuring a webhook. Start recording only after consent. Supply
`target_id` when skipping so retries cannot skip a later target. US targets need
consent for AI or prerecorded voicemail; never invent consent. AI opener and
takeover await the corresponding API endpoints. `oneshot_voice` already accepts
`voice_profile` for autonomous AI calls.

For a bridge or session held by action policy, retry the same input with the
returned `approval_id` after a human approves it. The adapter sends it as the
approval header rather than part of the call payload.

## LangChain

`OneShotToolkit.get_tools()` includes caller ID verification/list/delete,
bridged-call creation/get/connect/hangup/recording, calling-session
creation/get/add-targets/skip/recording/end, and speech generation. They use the
same `oneshot_voice_caller_id_*`, `oneshot_voice_bridge*`,
`oneshot_voice_session_*` and `oneshot_speech` names as MCP.

Import individual classes such as `BridgeCallTool`, `VoiceSessionTool`,
`VoiceSessionAddTargetsTool` and `SpeechTool` from `langchain_oneshot`.
Both `invoke` and `ainvoke` return JSON text with the SDK result. Creation returns
on admission so an agent can control the live call. Caller ID verification rings
the person's own phone and returns the code to enter there. Obtain consent before
recording or leaving AI/prerecorded voicemail; never invent it. `target_id` on
session skip protects retries from skipping a later target. `VoiceTool` accepts
`voice_profile`; AI opener and takeover are deferred until their API endpoints land.

For a bridge or session held by action policy, retry the same input with the
returned `approval_id` after a human approves it. The adapter sends it as the
approval header rather than part of the call payload.
