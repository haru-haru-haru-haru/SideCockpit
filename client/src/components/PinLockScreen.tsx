import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Delete, Lock, QrCode, ShieldCheck } from 'lucide-react';

interface PinLockScreenProps {
  machineName: string;
  onVerify: (pin: string) => Promise<{ ok: boolean; message: string; rateLimited?: boolean }>;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'BS'] as const;

export const PinLockScreen: React.FC<PinLockScreenProps> = ({ machineName, onVerify }) => {
  const [pin, setPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onVerifyRef = useRef(onVerify);
  onVerifyRef.current = onVerify;

  const submitPin = useCallback(async (value: string) => {
    const trimmed = value.trim();
    if (trimmed.length < 4 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await onVerifyRef.current(trimmed);
      if (!res.ok) {
        setError(res.message || 'PIN が正しくありません');
        setPin('');
      }
    } finally {
      setSubmitting(false);
    }
  }, [submitting]);

  const handleKey = useCallback((key: string) => {
    if (submitting) return;
    setError(null);
    if (key === 'C') {
      setPin('');
      return;
    }
    if (key === 'BS') {
      setPin((prev) => prev.slice(0, -1));
      return;
    }
    if (/^\d$/.test(key)) {
      setPin((prev) => (prev.length >= 8 ? prev : prev + key));
    }
  }, [submitting]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        handleKey(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleKey('BS');
      } else if (e.key === 'Escape') {
        e.preventDefault();
        handleKey('C');
      } else if (e.key === 'Enter' && pin.length >= 4) {
        e.preventDefault();
        void submitPin(pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleKey, pin, submitPin]);

  const content = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SideCockpit PIN ロック画面"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2500,
        background: 'radial-gradient(circle at 50% 20%, rgba(56, 189, 248, 0.14), rgba(7, 10, 20, 0.98) 65%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20
      }}
    >
      <div
        className="card"
        style={{
          width: 'min(360px, 94vw)',
          padding: '24px 22px',
          alignItems: 'center',
          gap: 16,
          background: 'rgba(15, 22, 39, 0.94)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)'
        }}
      >
        <div
          style={{
            width: 50,
            height: 50,
            borderRadius: 16,
            background: 'rgba(56, 189, 248, 0.14)',
            border: '1px solid rgba(56, 189, 248, 0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          <Lock size={24} color="#38bdf8" />
        </div>

        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 18, fontWeight: 900, color: '#f8fafc' }}>SideCockpit ロック中</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>
            <strong>{machineName}</strong> へ接続するには PIN（4〜8桁）を入力してください
          </div>
        </div>

        {/* PIN Dot Indicator */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            minHeight: 28,
            padding: '6px 14px',
            borderRadius: 12,
            background: 'rgba(255, 255, 255, 0.04)',
            border: `1px solid ${error ? 'rgba(248, 113, 113, 0.65)' : 'rgba(255, 255, 255, 0.09)'}`,
            width: '100%'
          }}
        >
          {Array.from({ length: Math.max(4, pin.length) }).map((_, i) => (
            <span
              key={i}
              style={{
                width: 12,
                height: 12,
                borderRadius: '50%',
                background: i < pin.length ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)',
                transition: 'background 0.12s ease, transform 0.12s ease',
                transform: i < pin.length ? 'scale(1.08)' : 'scale(1)'
              }}
            />
          ))}
        </div>

        {error && (
          <div style={{ fontSize: 12, fontWeight: 700, color: '#fca5a5', textAlign: 'center', marginTop: -6 }}>
            {error}
          </div>
        )}

        {/* Touch Keypad */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, width: '100%' }}>
          {KEYS.map((k) => (
            <button
              key={k}
              type="button"
              className="btn btn-secondary"
              disabled={submitting}
              onClick={() => handleKey(k)}
              aria-label={k === 'C' ? 'クリア' : k === 'BS' ? '1文字削除' : k}
              style={{
                height: 52,
                fontSize: k === 'C' ? 14 : 20,
                fontWeight: 800,
                borderRadius: 14,
                color: k === 'C' ? 'var(--text-muted)' : '#f8fafc'
              }}
            >
              {k === 'BS' ? <Delete size={19} /> : k}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={pin.length < 4 || submitting}
          onClick={() => void submitPin(pin)}
          style={{ width: '100%', height: 46, fontSize: 15, fontWeight: 800, borderRadius: 14 }}
        >
          <ShieldCheck size={17} />
          <span>{submitting ? '確認中...' : 'ロック解除'}</span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-muted)', textAlign: 'center' }}>
          <QrCode size={13} style={{ flexShrink: 0 }} />
          <span>PC 側「設定」の QR コードを読み取ると自動でロック解除されます</span>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
