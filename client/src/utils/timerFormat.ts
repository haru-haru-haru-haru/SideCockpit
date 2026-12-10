import type { TimerItem } from '../types/protocol';

/**
 * Computes exact live remaining (countdown) or elapsed (stopwatch) seconds on the client
 * so the UI ticks smoothly every second with zero server WebSocket polling traffic.
 */
export function getLiveTimerSeconds(t: TimerItem, nowMs: number): number {
  if (!t.running || !t.startedAtUtc) return t.remainingSeconds;
  const startMs = new Date(t.startedAtUtc).getTime();
  if (Number.isNaN(startMs)) return t.remainingSeconds;
  const elapsed = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  if (t.mode === 'stopwatch') {
    return t.remainingSeconds + elapsed;
  }
  return Math.max(0, t.remainingSeconds - elapsed);
}

export function formatTimerSeconds(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
