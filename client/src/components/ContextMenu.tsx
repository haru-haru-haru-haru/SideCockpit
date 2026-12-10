import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface SleekMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  danger?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  items: SleekMenuItem[];
  onClose: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ open, x, y, items, onClose }) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; ready: boolean }>({
    left: x,
    top: y,
    ready: false
  });

  useLayoutEffect(() => {
    if (!open || items.length === 0) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = menuRef.current?.getBoundingClientRect();
    const w = rect?.width ?? 200;
    const h = rect?.height ?? items.length * 38 + 20;

    let nextLeft = x;
    if (nextLeft + w > vw - 10) {
      nextLeft = Math.max(10, vw - w - 10);
    }
    nextLeft = Math.max(10, nextLeft);

    // Flip upward if opening downward would clip the bottom edge of the viewport
    let nextTop = y;
    if (y + h > vh - 10) {
      const above = y - h - 10;
      nextTop = above >= 10 ? above : Math.max(10, vh - h - 10);
    }
    nextTop = Math.max(10, nextTop);

    setCoords({ left: nextLeft, top: nextTop, ready: true });
  }, [open, x, y, items.length]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const onScroll = () => onClose();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, onClose]);

  if (!open || items.length === 0) return null;

  const content = (
    <div
      ref={menuRef}
      role="menu"
      className="sleek-menu"
      style={{
        left: coords.left,
        top: coords.top,
        opacity: coords.ready ? 1 : 0
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {items.map((item) => (
        <React.Fragment key={item.id}>
          {item.dividerBefore && <div className="sleek-menu-sep" />}
          <button
            type="button"
            role="menuitem"
            className={`sleek-menu-item ${item.danger ? 'danger' : ''}`}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.icon && <span style={{ display: 'inline-flex', opacity: item.danger ? 1 : 0.78 }}>{item.icon}</span>}
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label}</span>
          </button>
        </React.Fragment>
      ))}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
