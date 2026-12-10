import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface TipState {
  text: string;
  x: number;
  y: number;
}

/**
 * Lightweight global sleek tooltip controller (#111318, 6px radius, 12px font, 150ms delay).
 * Upgrades native `title` / `data-tip` attributes on pointer:fine desktop viewports without double-popups.
 */
export const GlobalTooltipHost: React.FC = () => {
  const [tip, setTip] = useState<TipState | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

    const clearPending = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (activeElRef.current) {
        const stored = activeElRef.current.dataset.tipSavedTitle;
        if (stored && !activeElRef.current.getAttribute('title')) {
          activeElRef.current.setAttribute('title', stored);
        }
        delete activeElRef.current.dataset.tipSavedTitle;
        activeElRef.current = null;
      }
      setTip(null);
    };

    const onMouseOver = (e: MouseEvent) => {
      const rawTarget = e.target as HTMLElement | null;
      const el = rawTarget?.closest('[title], [data-tip]') as HTMLElement | null;
      if (!el) {
        clearPending();
        return;
      }
      if (el === activeElRef.current) return;

      clearPending();

      const nativeTitle = el.getAttribute('title');
      const text = (el.dataset.tip || nativeTitle || '').trim();
      if (!text) return;

      if (nativeTitle) {
        el.dataset.tipSavedTitle = nativeTitle;
        el.removeAttribute('title');
      }
      activeElRef.current = el;

      timerRef.current = window.setTimeout(() => {
        if (!el.isConnected) return;
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const showBelow = rect.top < 46;
        const y = showBelow ? rect.bottom + 7 : rect.top - 7;
        setTip({ text, x: cx, y });
      }, 150);
    };

    const onMouseOut = (e: MouseEvent) => {
      const el = activeElRef.current;
      if (!el) return;
      const related = e.relatedTarget as Node | null;
      if (!related || !el.contains(related)) {
        clearPending();
      }
    };

    document.addEventListener('mouseover', onMouseOver, true);
    document.addEventListener('mouseout', onMouseOut, true);
    window.addEventListener('pointerdown', clearPending, true);
    window.addEventListener('scroll', clearPending, true);

    return () => {
      clearPending();
      document.removeEventListener('mouseover', onMouseOver, true);
      document.removeEventListener('mouseout', onMouseOut, true);
      window.removeEventListener('pointerdown', clearPending, true);
      window.removeEventListener('scroll', clearPending, true);
    };
  }, []);

  if (!tip) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const clampedLeft = Math.max(12, Math.min(tip.x, vw - 12));
  const isBelow = tip.y < 60;

  return createPortal(
    <div
      role="tooltip"
      className="sleek-tooltip"
      style={{
        left: clampedLeft,
        top: tip.y,
        transform: isBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)'
      }}
    >
      {tip.text}
    </div>,
    document.body
  );
};
