import type { MessageKey } from './messages';

type AudioAsset = { error?: string };
const missing = new Set(['missing-file', 'remote-missing']);
const unavailable = new Set(['remote-denied', 'user-denied', 'app-denied', 'too-large', 'audio-decode-failed']);

export function summarizeAudio(assets: AudioAsset[], invalidSound: boolean): { available: boolean; reason?: MessageKey } {
  if (!assets.length && !invalidSound) return { available: false, reason: 'motionSoundNone' };
  const available = assets.some(({ error }) => !error || (!missing.has(error) && !unavailable.has(error)));
  if (assets.some(({ error }) => error && missing.has(error))) return { available, reason: 'motionSoundMissing' };
  if (invalidSound || assets.some(({ error }) => error)) return { available, reason: 'motionSoundUnavailable' };
  return { available };
}
