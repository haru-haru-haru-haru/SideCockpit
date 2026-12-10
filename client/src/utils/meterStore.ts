export interface AudioMetersPayload {
  devices: Record<string, number>;
  sessions: Record<string, number>;
  mic: number;
}

type MeterListener = (level: number) => void;

class AudioMeterStore {
  private listeners = new Map<string, Set<MeterListener>>();
  private values = new Map<string, number>();

  subscribe(meterKey: string, listener: MeterListener): () => void {
    const norm = meterKey.toLowerCase();
    let set = this.listeners.get(norm);
    if (!set) {
      set = new Set();
      this.listeners.set(norm, set);
    }
    set.add(listener);
    listener(this.values.get(norm) ?? 0);

    return () => {
      const s = this.listeners.get(norm);
      if (s) {
        s.delete(listener);
        if (s.size === 0) this.listeners.delete(norm);
      }
    };
  }

  publish(payload: AudioMetersPayload) {
    const nextMap = new Map<string, number>();
    nextMap.set('mic', payload.mic ?? 0);

    if (payload.devices) {
      for (const [id, val] of Object.entries(payload.devices)) {
        nextMap.set(`dev:${id.toLowerCase()}`, val);
      }
    }
    if (payload.sessions) {
      for (const [key, val] of Object.entries(payload.sessions)) {
        nextMap.set(`app:${key.toLowerCase()}`, val);
      }
    }

    // Notify all subscribed meters (resetting silent keys to 0)
    for (const [key, set] of this.listeners.entries()) {
      const val = nextMap.get(key) ?? 0;
      const prev = this.values.get(key) ?? 0;
      if (Math.abs(val - prev) >= 0.004 || (val === 0 && prev !== 0)) {
        this.values.set(key, val);
        for (const fn of set) fn(val);
      }
    }
  }
}

export const meterStore = new AudioMeterStore();
