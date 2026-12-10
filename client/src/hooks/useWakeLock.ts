import { useCallback, useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (type: string, listener: () => void) => void;
}

export function useWakeLock(initialEnabled = true) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  const acquire = useCallback(async () => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (!nav.wakeLock) {
      setActive(true);
      return;
    }
    try {
      if (sentinelRef.current && !sentinelRef.current.released) return;
      const sentinel = await nav.wakeLock.request('screen');
      sentinelRef.current = sentinel;
      setActive(true);
      sentinel.addEventListener('release', () => {
        setActive(false);
      });
    } catch {
      // Browser may require a user gesture before granting WakeLock
      setActive(false);
    }
  }, []);

  const release = useCallback(async () => {
    try {
      await sentinelRef.current?.release();
    } catch {
      // ignore
    }
    sentinelRef.current = null;
    setActive(false);
  }, []);

  useEffect(() => {
    if (!enabled) {
      void release();
      return;
    }
    void acquire();

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && enabled) {
        void acquire();
      }
    };
    const onFirstTouch = () => {
      if (enabled && (!sentinelRef.current || sentinelRef.current.released)) {
        void acquire();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pointerdown', onFirstTouch, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointerdown', onFirstTouch);
      void release();
    };
  }, [enabled, acquire, release]);

  const toggle = useCallback(() => {
    setEnabled((prev) => !prev);
  }, []);

  return { enabled, active: enabled && active, toggle };
}
