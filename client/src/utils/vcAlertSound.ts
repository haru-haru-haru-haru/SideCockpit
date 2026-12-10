let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Unlocks Web Audio API on first touch/click so iPadOS Safari permits alert chimes later.
 */
export function initVcAlertAudioUnlock(): () => void {
  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  return () => window.removeEventListener('pointerdown', unlock);
}

/**
 * Synthesizes a clean, pleasant two-tone chime using Web Audio API (zero external audio files, 0ms latency).
 * - join: ascending C5 -> G5
 * - leave: soft descending E5 -> B4
 */
export function playVcAlertChime(kind: 'join' | 'leave'): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const notes = kind === 'join' ? [523.25, 783.99] : [659.25, 493.88];

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.095;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = kind === 'join' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  } catch {
    // ignore audio autoplay restriction errors
  }
}

/**
 * Synthesizes selectable alarm tones using Web Audio API (zero external audio files, 0ms latency).
 */
export function playTimerAlarmChime(sound: 'chime' | 'digital' | 'bell' | 'gentle' | 'silent' = 'chime'): void {
  if (sound === 'silent') return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    if (sound === 'digital') {
      // Classic 4-beep digital timer
      const times = [0, 0.12, 0.24, 0.36, 0.65, 0.77, 0.89, 1.01];
      times.forEach((t) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(1760, now + t);
        gain.gain.setValueAtTime(0.0001, now + t);
        gain.gain.exponentialRampToValueAtTime(0.11, now + t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + t + 0.085);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + t);
        osc.stop(now + t + 0.095);
      });
      return;
    }

    if (sound === 'bell') {
      // Warm harmonic bell (two resonant strikes)
      [0, 0.45].forEach((offset) => {
        [523.25, 1046.5, 1567.98].forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + offset);
          const peak = idx === 0 ? 0.2 : idx === 1 ? 0.09 : 0.04;
          gain.gain.setValueAtTime(0.0001, now + offset);
          gain.gain.exponentialRampToValueAtTime(peak, now + offset + 0.012);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.62);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + offset);
          osc.stop(now + offset + 0.65);
        });
      });
      return;
    }

    if (sound === 'gentle') {
      // Soft ascending C-major arpeggio
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        const start = now + idx * 0.16;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.15, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.45);
      });
      return;
    }

    // Default 'chime': crisp 3-note chime × 2
    const notes = [880, 1108.73, 1318.51, 880, 1108.73, 1318.51];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.13 + (idx >= 3 ? 0.18 : 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.22, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  } catch {
    // ignore
  }
}

/**
 * Gentle two-note chime for upcoming Google Calendar reminders.
 */
export function playCalendarReminderChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const notes = [587.33, 880.0];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.14;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.35);
    });
  } catch {
    // ignore
  }
}
