// ─── Slice 16: voice provider decision (relay now, SFU behind a flag) ──
// Configuration/decision layer ONLY: this module never connects to
// LiveKit and never mints tokens (no LiveKit library is installed).
// The live voice path stays the built-in WebSocket relay until a later
// slice wires a real SFU (see ARCHITECTURE.md §5 for the thresholds).
// The decision exists so enabling LiveKit later is a reviewed flag
// flip with validated config, not a code scramble.
//
// LiveKit is selected only when ALL of these hold:
//   VOICE_SFU_ENABLED=true, LIVEKIT_URL (valid wss:// or https://),
//   LIVEKIT_API_KEY and LIVEKIT_API_SECRET are present.
// Anything else resolves to the relay with a clear Arabic reason and a
// stable code — a misconfiguration can never break voice.

export type VoiceProviderKind = 'relay' | 'livekit';

export interface VoiceProviderDecision {
  kind: VoiceProviderKind;
  /** True only when the SFU flag is on AND the LiveKit config is complete/valid. */
  sfuEnabled: boolean;
  /** Compatibility signal: API key + secret present (as /api/health always reported). */
  livekitConfigured: boolean;
  /** Stable machine code for the decision. */
  reasonCode: string;
  /** Arabic explanation, safe to show/log (never contains secret values). */
  reason: string;
  /** Validated LiveKit URL when kind==='livekit', else null. Internal use. */
  url: string | null;
}

type EnvLike = Record<string, string | undefined>;

function trimmed(env: EnvLike, name: string): string {
  return (env[name] || '').trim();
}

function isValidLivekitUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (url.protocol === 'wss:' || url.protocol === 'https:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export function resolveVoiceProvider(env: EnvLike = process.env): VoiceProviderDecision {
  const flagOn = trimmed(env, 'VOICE_SFU_ENABLED').toLowerCase() === 'true';
  const url = trimmed(env, 'LIVEKIT_URL');
  const apiKey = trimmed(env, 'LIVEKIT_API_KEY');
  const apiSecret = trimmed(env, 'LIVEKIT_API_SECRET');
  const livekitConfigured = Boolean(apiKey && apiSecret);

  if (!flagOn) {
    return {
      kind: 'relay',
      sfuEnabled: false,
      livekitConfigured,
      reasonCode: 'SFU_DISABLED',
      reason: 'الصوت يعمل عبر المرحّل المدمج؛ علم SFU مغلق (VOICE_SFU_ENABLED غير مفعّل)',
      url: null,
    };
  }

  const missing: string[] = [];
  if (!url) missing.push('LIVEKIT_URL');
  if (!apiKey) missing.push('LIVEKIT_API_KEY');
  if (!apiSecret) missing.push('LIVEKIT_API_SECRET');
  if (missing.length > 0) {
    return {
      kind: 'relay',
      sfuEnabled: false,
      livekitConfigured,
      reasonCode: 'LIVEKIT_INCOMPLETE',
      reason: `علم SFU مفعّل لكن تهيئة LiveKit ناقصة (${missing.join('، ')})؛ يبقى الصوت على المرحّل المدمج`,
      url: null,
    };
  }

  if (!isValidLivekitUrl(url)) {
    return {
      kind: 'relay',
      sfuEnabled: false,
      livekitConfigured,
      reasonCode: 'LIVEKIT_URL_INVALID',
      reason: 'رابط LiveKit غير صالح (يلزم wss:// أو https://)؛ يبقى الصوت على المرحّل المدمج',
      url: null,
    };
  }

  return {
    kind: 'livekit',
    sfuEnabled: true,
    livekitConfigured,
    reasonCode: 'LIVEKIT_READY',
    reason: 'تهيئة LiveKit كاملة وصالحة؛ الاتصال الفعلي بالـSFU خطوة لاحقة، والصوت ما زال على المرحّل حتى تُربط',
    url,
  };
}
