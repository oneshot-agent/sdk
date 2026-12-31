# Live calling and speech

Use a bridge to connect two people. Use a session to keep one caller on the line while you dial a list. Both ring the caller first and return an ID you can use to control the call.

| Task | TypeScript method |
| --- | --- |
| Connect two phones | [`bridgeCall`](https://docs.oneshotagent.com/api-reference/voice/bridge) |
| Dial one person at a time | [`voiceSession`](https://docs.oneshotagent.com/api-reference/voice/sessions) |
| Have an AI agent handle the call | [`voice`](https://docs.oneshotagent.com/api-reference/voice/call) |
| Generate MP3 or WAV audio | [`speech`](https://docs.oneshotagent.com/api-reference/speech) |

[TypeScript](#typescript) · [Python](#python) · [MCP](#mcp) · [LangChain](#langchain)

## Before you call

1. [Verify the caller's number](https://docs.oneshotagent.com/api-reference/voice/caller-ids) with a wallet or OAuth session. The caller enters the returned code when their phone rings. Check for `verified` before dialing.
2. Get [consent](https://docs.oneshotagent.com/sdk/voice-consent) before recording. For an AI opener or recorded voicemail, supply the recipient's actual consent record wherever required.
3. Check [pricing](https://docs.oneshotagent.com/pricing). Save a unique `idempotencyKey` for each paid start. If you retry `bridgeCall` or `voiceSession`, use the same key and the same inputs.

Bridge and session creation return immediately, even with `wait: true`. Save the ID and any `webhook_secret`. After an uncertain control response, read the current state before retrying.

## TypeScript

Use a [configured client](https://docs.oneshotagent.com/sdk/installation) named `agent`. Supply phone numbers in E.164 format. Calling either function below places a real call.

### Connect two people

```typescript
async function startBridge(person: string, target: string, key: string) {
  return agent.bridgeCall({
    person_number: person,
    target_number: target,
    idempotencyKey: key,
    connect: 'on_confirm',
    record: 'ask',
    maxCost: 5,
  });
}
```

With `on_confirm`, call `connectBridgeCall(id)` within the 40-second hold. Use `getBridgeCall(id)` to check status.

| Action | Method |
| --- | --- |
| Verify, list or remove caller IDs | `addCallerId(phone)`, `callerIds()`, `deleteCallerId(id)` |
| Record after consent | `recordBridgeCall(id, false)` |
| Pause recording | `recordBridgeCall(id, true)` |
| End the call | `hangupBridgeCall(id)` |
| Delete audio and transcript after the call | `deleteBridgeRecordings(id)` |

After deletion, check `recording.status` until it changes from `deleting` to `deleted`. The call and its charges remain in your records.

### Dial a list

```typescript
async function startSession(person: string, key: string) {
  return agent.voiceSession({
    person_number: person,
    idempotencyKey: key,
    voicemail: { mode: 'skip' },
    record: 'ask',
    maxCost: 5,
  });
}
```

Add 1 to 50 targets at a time with `agent.addVoiceSessionTargets(id, [{ number }])`. Each target can include `recipient_timezone`, `not_after`, `metadata` and `consent`. Quiet hours and suppression rules still apply.

- Check `getVoiceSession(id)`. Pass its `current_target_id` to `skipVoiceSession(id, targetId)` so a retry cannot skip the next person.
- Start recording with `recordVoiceSession(id)` after consent. Use `endVoiceSession(id)` to disconnect.
- Voicemail modes are `skip`, `person`, `audio_url` with an HTTPS URL, or `speech` with `text` and optional `voice_profile`. The session omits text after its retention period.

## AI opener and takeover

To introduce the caller, pass this object as `ai_opener` to `voiceSession`. The quote includes the assistant. Omit it for a human-led session.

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

Only `context` is optional. Set `max_seconds` to an integer from 1 to 3600 including setup. Use 2 to 140 characters for `handoff_line`.

The assistant speaks after a human answers and leaves after the handoff line. The caller can speak at any time. `agent.takeoverVoiceSession(id)` removes the assistant early and keeps both people connected.

### Choose a voice

For autonomous calls, `voiceProfile` (or `voice_profile`) selects the profile. `voice` selects a compatible speaker, `'male'`, `'female'` or `'auto'`. The quote locks in that choice.

Read `agent.voicePreference()` for available voices and the saved preference. A wallet session can call `setVoicePreference('female')` or reset with `'auto'`. Omit `voice` to use the saved preference. Explicit `'auto'` follows the caller identity.

```typescript
const audio = await agent.speech({
  text: 'Your appointment is confirmed.',
  format: 'mp3',
  voice_profile: 'named',
});
```

## Python

Use the [Python client](https://docs.oneshotagent.com/sdk/installation#install-via-pip-python). Prefix methods with `a` for async calls. Pass `max_cost`, `idempotency_key`, `timeout_sec` and `approval_id` as keyword arguments.

```python
async def start_session(client, person, key):
    return await client.avoice_session(
        person, idempotency_key=key, max_cost=5,
        record="ask", voicemail={"mode": "skip"},
    )
```

| Task | Methods |
| --- | --- |
| Caller ID | `add_caller_id`, `caller_ids`, `delete_caller_id` |
| Bridge | `bridge_call`, `get_bridge_call`, `connect_bridge_call`, `record_bridge_call`, `hangup_bridge_call` |
| Session | `voice_session`, `get_voice_session`, `add_voice_session_targets`, `skip_voice_session`, `record_voice_session`, `end_voice_session` |
| AI handoff | `voice_session(person, ai_opener=opener)`, `takeover_voice_session(id)` |
| Speech and preferences | `speech`, `voice`, `get_voice_preference`, `set_voice_preference` |

## MCP

Use [MCP](https://docs.oneshotagent.com/sdk/mcp) with these tools. If a call is held for approval, wait for a human decision. After approval, retry the same input with the returned `approval_id`.

| Task | Tool |
| --- | --- |
| Verify a number | `oneshot_voice_caller_id_add`, then `oneshot_voice_caller_id_list` |
| Connect a bridge | `oneshot_voice_bridge`, then `oneshot_voice_bridge_connect` for manual confirmation |
| Start dialing a list | `oneshot_voice_session_create`, then `oneshot_voice_session_add_targets` |
| Interrupt an opener | `oneshot_voice_session_takeover` with `{"id": "<session id>"}` |
| Skip one recipient | `oneshot_voice_session_skip` with `id` and `target_id` |
| Generate audio | `oneshot_speech` |

## LangChain

`OneShotToolkit.get_tools()` exposes the MCP tool names. Import individual tools from `langchain_oneshot`. Both `invoke` and `ainvoke` return JSON text.

Use `BridgeCallTool` for a bridge or `VoiceSessionTool` with `VoiceSessionAddTargetsTool` for a list. Pass `ai_opener` at creation. Use the same approval flow as MCP.

```python
from langchain_oneshot import VoiceSessionTakeoverTool

def take_over(client, session_id):
    return VoiceSessionTakeoverTool(client=client).invoke({"id": session_id})
```
