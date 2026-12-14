import type { ToolOptions, VoiceConsent } from './types';

export interface CallerId {
  id: string;
  phone_number: string;
  status: 'pending' | 'verified';
  created_at: string;
  verified_at: string | null;
  code?: string;
}

export interface BridgeCallOptions extends ToolOptions {
  person_number: string;
  target_number: string;
  caller_id?: string;
  recipient_timezone?: string;
  record?: 'off' | 'ask' | 'always';
  connect?: 'auto' | 'on_confirm';
  max_minutes?: number;
  webhook_url?: string;
}

export type SessionVoicemail =
  | { mode: 'skip' | 'person' }
  | { mode: 'audio_url'; audio_url: string }
  | { mode: 'speech'; text: string; voice_profile?: string };

export interface VoiceSessionOpener {
  voice_profile: string;
  objective: string;
  context?: string;
  caller_name: string;
  handoff_line: string;
  max_seconds: number;
}

export interface VoiceSessionOptions extends ToolOptions {
  person_number: string;
  ai_opener?: VoiceSessionOpener;
  caller_id?: string;
  record?: 'off' | 'ask' | 'always';
  voicemail?: SessionVoicemail;
  max_minutes?: number;
  webhook_url?: string;
}

export interface VoiceSessionTarget {
  number: string;
  recipient_timezone?: string;
  not_after?: string;
  metadata?: Record<string, unknown>;
  consent?: VoiceConsent | null;
}

export interface VoiceLegResult {
  state: string;
  answered_by: string | null;
  ringing_at: string | null;
  answered_at: string | null;
  joined_at: string | null;
  ended_at: string | null;
  end_reason: string | null;
  billable_minutes: number | null;
}

export interface VoiceCharge {
  quoted: string;
  charged: string | null;
  credit_issued: string | null;
  settled: boolean;
}

interface LiveVoiceResult {
  id: string;
  person_number: string;
  caller_id: string;
  max_minutes: number;
  person: VoiceLegResult | null;
  ended_reason: string | null;
  ended_at: string | null;
  transcript: Array<{ recordingRef: string; speaker: 'person' | 'target' | 'ai'; text: string; start: number; end: number }> | null;
  charge: VoiceCharge;
  receipt_id: string | null;
  created_at: string;
  request_id?: string;
  webhook_secret?: string;
}

export interface BridgeCallResult extends LiveVoiceResult {
  status: 'starting' | 'ringing' | 'holding' | 'connecting' | 'connected' | 'ended';
  target_number: string;
  target: VoiceLegResult | null;
  connect: 'auto' | 'on_confirm';
  connect_requested_at: string | null;
  hold_expires_at: string | null;
  recording: {
    mode: 'off' | 'ask' | 'always';
    paused: boolean | null;
    status: 'off' | 'in_call' | 'processing' | 'failed' | 'ready' | 'deleting' | 'deleted';
    files: Array<{ id: string; leg: 'person' | 'target' | null; started_at: string | null; url: string }>;
  };
}

export interface VoiceSessionTargetResult extends VoiceLegResult {
  id: string;
  seq: number | null;
  number: string;
  recipient_timezone: string | null;
  not_after: string | null;
  metadata: Record<string, unknown> | null;
  consent: VoiceConsent | null;
  outcome: 'no_answer' | 'busy' | 'voicemail_left' | 'voicemail_skipped' | 'human' | 'refused' | 'expired' | null;
  beep_at: string | null;
  transcript: LiveVoiceResult['transcript'];
}

export interface VoiceSessionResult extends LiveVoiceResult {
  ai_opener?: VoiceSessionOpener;
  status: 'starting' | 'ringing' | 'in_call' | 'dialling' | 'waiting' | 'ended';
  record: 'off' | 'ask' | 'always';
  voicemail: SessionVoicemail | { mode: 'speech'; text?: never; voice_profile?: string };
  current_target_id: string | null;
  targets: VoiceSessionTargetResult[];
  recording: { mode: 'off' | 'ask' | 'always'; status: 'off' | 'paused' | 'in_call' | 'processing' | 'failed' | 'ready' };
}

export interface SpeechOptions extends ToolOptions {
  text: string;
  format: 'mp3' | 'wav';
  voice_profile?: string;
  voice?: string;
}

export interface SpeechResult {
  audio_url: string;
  format: 'mp3' | 'wav';
  content_type: string;
  characters: number;
  bytes: number;
  voice: string;
  request_id: string;
  receipt_id: string;
  status: 'completed';
  tool: 'speech';
}
