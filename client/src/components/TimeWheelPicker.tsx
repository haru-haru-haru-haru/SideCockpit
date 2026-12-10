import React, { useEffect, useRef } from 'react';

export type WheelPickerSize = 'xs' | 'sm' | 'md' | 'lg';

interface ResolvedSpec {
  colW: number;
  bandH: number;
  rowH: number;
  mainFont: number;
  subFont: number;
  farFont: number;
  unitFont: number;
  colonFont: number;
  colonW: number;
  padX: number;
  padY: number;
  radius: number;
  stepPx: number;
  rows: 3 | 5;
}

const SIZE_TO_SCALE: Record<WheelPickerSize, number> = {
  xs: 0.66,
  sm: 0.82,
  md: 1.0,
  lg: 1.18
};

export function computeWheelSpec(scale: number, rows: 3 | 5 = 3): ResolvedSpec {
  const s = Math.max(0.58, Math.min(2.0, scale));
  const bandH = Math.round(44 * s);
  const rowH = Math.round((rows === 5 ? 32 : 34) * s);
  return {
    colW: Math.round(78 * s),
    bandH,
    rowH,
    mainFont: Math.round(34 * s),
    subFont: Math.round(18 * s),
    farFont: Math.round(13 * s),
    unitFont: Math.max(9, Math.round(11 * s)),
    colonFont: Math.round(28 * s),
    colonW: Math.round(18 * s),
    padX: Math.round(12 * s),
    padY: Math.round(10 * s),
    radius: Math.round(16 * Math.min(s, 1.5)),
    stepPx: Math.max(14, Math.round(20 * s)),
    rows
  };
}

export function getWheelFrameWidth(showHours: boolean, scale: number, rows: 3 | 5 = 3): number {
  const spec = computeWheelSpec(scale, rows);
  const cols = showHours ? 3 : 2;
  const colons = cols - 1;
  return spec.padX * 2 + cols * spec.colW + colons * spec.colonW;
}

export function getWheelFrameHeight(scale: number, rows: 3 | 5 = 3, showUnits = true): number {
  const spec = computeWheelSpec(scale, rows);
  const drumH = spec.bandH + spec.rowH * (rows - 1);
  const unitH = showUnits ? spec.unitFont + Math.round(8 * Math.min(scale, 1.4)) : 0;
  return spec.padY * 2 + drumH + unitH;
}

interface WheelColumnProps {
  label: string;
  value: number;
  max: number;
  onChange: (next: number) => void;
  spec: ResolvedSpec;
}

function wrap(val: number, max: number): number {
  const mod = max + 1;
  return ((val % mod) + mod) % mod;
}

const WheelColumn: React.FC<WheelColumnProps> = ({
  label,
  value,
  max,
  onChange,
  spec
}) => {
  const elRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const wheelAccumRef = useRef(0);
  const dragRef = useRef<{ active: boolean; captured: boolean; moved: boolean; startY: number; lastStep: number } | null>(null);
  const justDraggedRef = useRef(false);

  valueRef.current = value;
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const stepSize = e.shiftKey ? 5 : 1;
      const dy = e.deltaY;
      // Ascending top-to-bottom (prev above, next below): scrolling down moves to next (+), up moves to prev (-)
      if (Math.abs(dy) >= 40) {
        wheelAccumRef.current = 0;
        const dir = dy > 0 ? 1 : -1;
        onChangeRef.current(wrap(valueRef.current + dir * stepSize, max));
      } else {
        wheelAccumRef.current += dy;
        if (Math.abs(wheelAccumRef.current) >= 24) {
          const dir = wheelAccumRef.current > 0 ? 1 : -1;
          wheelAccumRef.current = 0;
          onChangeRef.current(wrap(valueRef.current + dir * stepSize, max));
        }
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [max]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    justDraggedRef.current = false;
    // Defer setPointerCapture until drag threshold is exceeded so taps on neighbor rows fire onClick reliably
    dragRef.current = { active: true, captured: false, moved: false, startY: e.clientY, lastStep: 0 };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st || !st.active) return;
    if (!st.captured && Math.abs(st.startY - e.clientY) >= 6) {
      st.moved = true;
      justDraggedRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
        st.captured = true;
      } catch {
        // ignore
      }
    }
    const steps = Math.trunc((st.startY - e.clientY) / spec.stepPx);
    if (steps !== st.lastStep) {
      const diff = steps - st.lastStep;
      st.lastStep = steps;
      onChangeRef.current(wrap(valueRef.current + diff, max));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.captured) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    if (dragRef.current?.moved) {
      window.setTimeout(() => {
        justDraggedRef.current = false;
      }, 60);
    }
    dragRef.current = null;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      onChange(wrap(value + step, max));
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      onChange(wrap(value - step, max));
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      onChange(wrap(value + 5, max));
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      onChange(wrap(value - 5, max));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChange(0);
    }
  };

  const pad = (n: number) => String(n).padStart(2, '0');
  const offsets = spec.rows === 5 ? [-2, -1, 0, 1, 2] : [-1, 0, 1];

  return (
    <div
      ref={elRef}
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      title={`${label}（ホイール／上下ドラッグ／矢印キーで変更）`}
      style={{
        width: spec.colW,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'ns-resize',
        userSelect: 'none',
        touchAction: 'none',
        position: 'relative',
        zIndex: 1
      }}
    >
      {offsets.map((offset) => {
        const num = wrap(value + offset, max);
        if (offset === 0) {
          return (
            <div
              key={offset}
              style={{
                height: spec.bandH,
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: spec.mainFont,
                fontWeight: 800,
                lineHeight: 1,
                fontVariantNumeric: 'tabular-nums',
                color: '#f8fafc',
                letterSpacing: '0.03em'
              }}
            >
              {pad(num)}
            </div>
          );
        }

        const isFar = Math.abs(offset) === 2;
        return (
          <button
            key={offset}
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              if (justDraggedRef.current) return;
              onChange(num);
            }}
            style={{
              height: spec.rowH,
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: 'none',
              padding: 0,
              fontSize: isFar ? spec.farFont : spec.subFont,
              fontWeight: isFar ? 600 : 700,
              lineHeight: 1,
              fontVariantNumeric: 'tabular-nums',
              color: isFar ? 'rgba(148, 163, 184, 0.18)' : 'rgba(148, 163, 184, 0.42)',
              cursor: 'pointer',
              transition: 'color 0.12s ease'
            }}
          >
            {pad(num)}
          </button>
        );
      })}
    </div>
  );
};

/**
 * Single inline wheel-scrollable numeric pill for ultra-compact 1-row horizontal widgets.
 */
export const InlineWheelUnit: React.FC<{
  value: number;
  max: number;
  unit: string;
  accentColor?: string;
  onChange: (next: number) => void;
}> = ({ value, max, unit, accentColor = '#38bdf8', onChange }) => {
  const elRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const accumRef = useRef(0);
  const dragRef = useRef<{ active: boolean; startY: number; lastStep: number } | null>(null);

  valueRef.current = value;
  onChangeRef.current = onChange;

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 5 : 1;
      if (Math.abs(e.deltaY) >= 40) {
        accumRef.current = 0;
        onChangeRef.current(wrap(valueRef.current + (e.deltaY > 0 ? 1 : -1) * step, max));
      } else {
        accumRef.current += e.deltaY;
        if (Math.abs(accumRef.current) >= 24) {
          const dir = accumRef.current > 0 ? 1 : -1;
          accumRef.current = 0;
          onChangeRef.current(wrap(valueRef.current + dir * step, max));
        }
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [max]);

  const endInlineDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.active) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    }
    dragRef.current = null;
  };

  return (
    <div
      ref={elRef}
      role="spinbutton"
      tabIndex={0}
      aria-label={unit}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 5 : 1;
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
          e.preventDefault();
          onChange(wrap(value + step, max));
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
          e.preventDefault();
          onChange(wrap(value - step, max));
        }
      }}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = { active: true, startY: e.clientY, lastStep: 0 };
      }}
      onPointerMove={(e) => {
        const st = dragRef.current;
        if (!st?.active) return;
        const steps = Math.trunc((st.startY - e.clientY) / 14);
        if (steps !== st.lastStep) {
          const diff = steps - st.lastStep;
          st.lastStep = steps;
          onChangeRef.current(wrap(valueRef.current + diff, max));
        }
      }}
      onPointerUp={endInlineDrag}
      onPointerCancel={endInlineDrag}
      title={`${unit}（ホイール／上下ドラッグ／矢印キーで調整）`}
      style={{
        display: 'inline-flex',
        alignItems: 'baseline',
        gap: 2,
        padding: '3px 8px',
        borderRadius: 8,
        background: 'rgba(255, 255, 255, 0.05)',
        border: `1px solid ${accentColor}44`,
        cursor: 'ns-resize',
        userSelect: 'none',
        touchAction: 'none'
      }}
    >
      <span style={{ fontSize: 15, fontWeight: 800, fontVariantNumeric: 'tabular-nums', color: '#f8fafc' }}>
        {String(value).padStart(2, '0')}
      </span>
      <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-secondary)' }}>{unit}</span>
    </div>
  );
};

interface TimeWheelPickerProps {
  hours?: number;
  minutes: number;
  seconds: number;
  showHours?: boolean;
  size?: WheelPickerSize;
  scale?: number;
  rows?: 3 | 5;
  showUnits?: boolean;
  compact?: boolean;
  accentColor?: string;
  onChange: (next: { hours: number; minutes: number; seconds: number }) => void;
}

export const TimeWheelPicker: React.FC<TimeWheelPickerProps> = ({
  hours = 0,
  minutes,
  seconds,
  showHours = true,
  size,
  scale,
  rows = 3,
  showUnits = true,
  compact = false,
  accentColor = '#38bdf8',
  onChange
}) => {
  const resolvedScale = scale ?? SIZE_TO_SCALE[size ?? (compact ? 'sm' : 'md')];
  const spec = computeWheelSpec(resolvedScale, rows);
  const drumH = spec.bandH + spec.rowH * (rows - 1);

  const colonStyle: React.CSSProperties = {
    width: spec.colonW,
    height: drumH,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: spec.colonFont,
    fontWeight: 700,
    color: 'rgba(203, 213, 225, 0.45)',
    userSelect: 'none',
    lineHeight: 1,
    position: 'relative',
    zIndex: 1,
    paddingBottom: Math.round(2 * Math.min(resolvedScale, 1.5))
  };

  return (
    <div
      style={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: `${spec.padY}px ${spec.padX}px`,
        borderRadius: spec.radius,
        background: '#111318',
        border: '1px solid var(--border-subtle)',
        position: 'relative'
      }}
    >
      {/* Drum area with single continuous horizontal selection band */}
      <div
        style={{
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: drumH
        }}
      >
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: -Math.round(spec.padX * 0.45),
            right: -Math.round(spec.padX * 0.45),
            top: '50%',
            transform: 'translateY(-50%)',
            height: spec.bandH,
            borderRadius: Math.max(8, Math.round(spec.radius * 0.62)),
            background: 'rgba(59, 130, 246, 0.14)',
            borderTop: '1px solid rgba(59, 130, 246, 0.35)',
            borderBottom: '1px solid rgba(59, 130, 246, 0.35)',
            pointerEvents: 'none'
          }}
        />

        {showHours && (
          <>
            <WheelColumn
              label="時間"
              value={hours}
              max={23}
              spec={spec}
              onChange={(h) => onChange({ hours: h, minutes, seconds })}
            />
            <span style={colonStyle}>:</span>
          </>
        )}
        <WheelColumn
          label="分"
          value={minutes}
          max={59}
          spec={spec}
          onChange={(m) => onChange({ hours, minutes: m, seconds })}
        />
        <span style={colonStyle}>:</span>
        <WheelColumn
          label="秒"
          value={seconds}
          max={59}
          spec={spec}
          onChange={(s) => onChange({ hours, minutes, seconds: s })}
        />
      </div>

      {/* Subtle aligned unit footer */}
      {showUnits && (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginTop: Math.max(4, Math.round(6 * Math.min(resolvedScale, 1.4)))
          }}
        >
          {showHours && (
            <>
              <span style={{ width: spec.colW, textAlign: 'center', fontSize: spec.unitFont, fontWeight: 700, color: 'rgba(148, 163, 184, 0.72)', letterSpacing: '0.06em' }}>
                時間
              </span>
              <span style={{ width: spec.colonW }} />
            </>
          )}
          <span style={{ width: spec.colW, textAlign: 'center', fontSize: spec.unitFont, fontWeight: 700, color: 'rgba(148, 163, 184, 0.72)', letterSpacing: '0.06em' }}>
            分
          </span>
          <span style={{ width: spec.colonW }} />
          <span style={{ width: spec.colW, textAlign: 'center', fontSize: spec.unitFont, fontWeight: 700, color: 'rgba(148, 163, 184, 0.72)', letterSpacing: '0.06em' }}>
            秒
          </span>
        </div>
      )}
    </div>
  );
};
