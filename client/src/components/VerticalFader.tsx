import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Volume2, VolumeX, X } from 'lucide-react';
import { meterStore } from '../utils/meterStore';

interface VerticalFaderProps {
  label: string;
  value: number;
  muted: boolean;
  onChange: (value: number, commit?: boolean) => void;
  onToggleMute: () => void;
  meterKey?: string;
  variant?: 'home' | 'violet';
  highlighted?: boolean;
  iconUrl?: string | null;
  isMic?: boolean;
  hideHeaderLabel?: boolean;
  nameButton?: boolean;
  nameActive?: boolean;
  onNameClick?: () => void;
  onClose?: () => void;
  footerExtra?: React.ReactNode;
  className?: string;
}

const EMIT_INTERVAL_MS = 22;
const SYNC_COOLDOWN_MS = 450;

export const VerticalFader: React.FC<VerticalFaderProps> = ({
  label,
  value,
  muted,
  onChange,
  onToggleMute,
  meterKey,
  variant = 'home',
  highlighted = false,
  iconUrl,
  isMic = false,
  hideHeaderLabel = false,
  nameButton = false,
  nameActive = false,
  onNameClick,
  onClose,
  footerExtra,
  className = ''
}) => {
  const [localVal, setLocalVal] = useState(value);
  const [confirmHide, setConfirmHide] = useState(false);
  const confirmHideTimerRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const lastLocalTouchRef = useRef(0);
  const lastEmitTimeRef = useRef(0);
  const lastSentValRef = useRef(value);
  const pendingValRef = useRef<number | null>(null);
  const trailingTimerRef = useRef<number | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const railRectRef = useRef<DOMRect | null>(null);
  const meterFillRef = useRef<HTMLDivElement | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!meterKey) return;
    return meterStore.subscribe(meterKey, (level) => {
      const el = meterFillRef.current;
      if (!el) return;
      const clamped = Math.max(0, Math.min(1, level));
      el.style.transform = `scaleY(${clamped.toFixed(3)})`;
      el.style.opacity = clamped > 0.015 ? '1' : '0.12';
    });
  }, [meterKey]);

  useEffect(() => {
    if (draggingRef.current) return;
    if (performance.now() - lastLocalTouchRef.current < SYNC_COOLDOWN_MS) return;
    setLocalVal(value);
    lastSentValRef.current = value;
  }, [value]);

  useEffect(() => {
    return () => {
      if (trailingTimerRef.current !== null) {
        window.clearTimeout(trailingTimerRef.current);
      }
      if (confirmHideTimerRef.current !== null) {
        window.clearTimeout(confirmHideTimerRef.current);
      }
    };
  }, []);

  const computeValueFromY = (clientY: number) => {
    const rect = railRectRef.current ?? railRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return localVal;
    const ratio = 1 - (clientY - rect.top) / rect.height;
    return Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  };

  const clearTrailing = () => {
    if (trailingTimerRef.current !== null) {
      window.clearTimeout(trailingTimerRef.current);
      trailingTimerRef.current = null;
    }
    pendingValRef.current = null;
  };

  const emitValue = (nextVal: number, commit: boolean) => {
    const now = performance.now();
    lastLocalTouchRef.current = now;

    if (commit) {
      clearTrailing();
      lastEmitTimeRef.current = now;
      lastSentValRef.current = nextVal;
      onChangeRef.current(nextVal, true);
      return;
    }

    if (nextVal === lastSentValRef.current) return;

    const elapsed = now - lastEmitTimeRef.current;
    if (elapsed >= EMIT_INTERVAL_MS) {
      clearTrailing();
      lastEmitTimeRef.current = now;
      lastSentValRef.current = nextVal;
      onChangeRef.current(nextVal, false);
    } else {
      pendingValRef.current = nextVal;
      if (trailingTimerRef.current === null) {
        trailingTimerRef.current = window.setTimeout(() => {
          trailingTimerRef.current = null;
          const pending = pendingValRef.current;
          pendingValRef.current = null;
          if (pending !== null && pending !== lastSentValRef.current) {
            lastEmitTimeRef.current = performance.now();
            lastSentValRef.current = pending;
            onChangeRef.current(pending, false);
          }
        }, EMIT_INTERVAL_MS - elapsed);
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    railRectRef.current = railRef.current?.getBoundingClientRect() ?? null;
    draggingRef.current = true;
    const next = computeValueFromY(e.clientY);
    setLocalVal(next);
    emitValue(next, false);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const next = computeValueFromY(e.clientY);
    if (next !== localVal) {
      setLocalVal(next);
    }
    emitValue(next, false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const next = computeValueFromY(e.clientY);
    railRectRef.current = null;
    setLocalVal(next);
    emitValue(next, true);
  };

  const nudge = (delta: number) => {
    const next = Math.max(0, Math.min(100, localVal + delta));
    setLocalVal(next);
    emitValue(next, true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      nudge(5);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      nudge(-5);
    }
  };

  const cardHighlightClass = highlighted ? 'primary-highlight' : '';
  const isEffectiveMuted = muted || localVal === 0;

  return (
    <div className={`fader-card ${cardHighlightClass} ${className}`} title={hideHeaderLabel ? `${label} (${localVal}%)` : undefined}>
      {onClose && (
        <button
          className="fader-close-btn"
          style={
            confirmHide
              ? {
                  width: 'auto',
                  padding: '0 6px',
                  background: 'var(--accent-danger)',
                  color: '#FFFFFF',
                  opacity: 1,
                  fontSize: 10,
                  fontWeight: 700,
                  zIndex: 5
                }
              : undefined
          }
          onClick={() => {
            if (confirmHide) {
              setConfirmHide(false);
              if (confirmHideTimerRef.current !== null) window.clearTimeout(confirmHideTimerRef.current);
              onClose();
            } else {
              setConfirmHide(true);
              if (confirmHideTimerRef.current !== null) window.clearTimeout(confirmHideTimerRef.current);
              confirmHideTimerRef.current = window.setTimeout(() => setConfirmHide(false), 3200);
            }
          }}
          title={confirmHide ? 'もう一度タップで非表示' : '非表示にする（誤操作防止のため2回タップ）'}
          aria-label={`${label} を非表示にする`}
        >
          {confirmHide ? '非表示?' : <X size={13} />}
        </button>
      )}

      {!hideHeaderLabel && (
        <div className="fader-header" style={onClose ? { padding: '0 22px 0 4px' } : undefined}>
          {nameButton ? (
            <button
              className={`fader-name-pill ${nameActive ? 'active' : ''}`}
              onClick={onNameClick}
              title={`${label} に切り替え`}
            >
              {label}
            </button>
          ) : (
            <span className="fader-label" title={label}>
              {label}
            </span>
          )}
        </div>
      )}

      <div
        role="slider"
        tabIndex={0}
        aria-label={`${label} 音量`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={localVal}
        className="fader-track-area"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
      >
        <div ref={railRef} className={`cc-fader-rail ${isEffectiveMuted ? 'is-muted' : ''}`}>
          <div
            className={`cc-fader-fill ${isEffectiveMuted ? 'muted' : ''}`}
            style={{ transform: `scaleY(${localVal / 100})` }}
          />
          <div className="cc-fader-inner" aria-hidden="true">
            <div className="cc-fader-icon-wrap">
              {iconUrl ? (
                <img src={iconUrl} alt="" className="cc-fader-inner-icon" style={isEffectiveMuted ? { opacity: 0.48 } : undefined} />
              ) : isMic ? (
                <Mic size={18} color={isEffectiveMuted ? 'var(--text-muted)' : 'var(--text-primary)'} />
              ) : (
                <Volume2 size={18} color={isEffectiveMuted ? 'var(--text-muted)' : 'var(--text-primary)'} />
              )}
              {isEffectiveMuted && (
                <svg viewBox="0 0 20 20" style={{ position: 'absolute', inset: 0, width: 20, height: 20, pointerEvents: 'none' }}>
                  <line x1="3" y1="17" x2="17" y2="3" stroke="#EF4444" strokeWidth="2.4" strokeLinecap="round" />
                </svg>
              )}
            </div>
            <span className="cc-fader-inner-pct" style={isEffectiveMuted ? { color: '#EF4444' } : undefined}>
              {localVal}%
            </span>
          </div>
          {meterKey && (
            <div className="fader-meter-track" aria-hidden="true">
              <div ref={meterFillRef} className="fader-meter-fill" />
            </div>
          )}
        </div>
      </div>

      {hideHeaderLabel && (
        <div
          className="fader-label"
          title={label}
          style={{
            width: '100%',
            textAlign: 'center',
            fontSize: 10,
            marginTop: 4,
            lineHeight: 1.2,
            padding: '0 2px'
          }}
        >
          {label}
        </div>
      )}

      <div className="fader-footer">
        <button
          className={`fader-mute-btn ${muted ? 'muted' : ''}`}
          style={{ width: 42, height: 32 }}
          onClick={onToggleMute}
          aria-label={muted ? `${label} のミュート解除` : `${label} をミュート`}
          title={muted ? 'ミュート解除' : 'ミュート'}
        >
          {isMic ? (
            muted ? <MicOff size={14} /> : <Mic size={14} />
          ) : muted ? (
            <VolumeX size={14} />
          ) : (
            <Volume2 size={14} />
          )}
        </button>
      </div>

      {footerExtra}
    </div>
  );
};
