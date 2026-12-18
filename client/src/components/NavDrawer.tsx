import React, { useEffect } from 'react';
import { AppWindow, Calendar, Cpu, Gamepad2, Headphones, Home, Layers, Settings, Sliders, Sparkles, Timer, X } from 'lucide-react';
import type { PageId } from '../types/protocol';

interface NavDrawerProps {
  open: boolean;
  current: PageId;
  machineName: string;
  onSelect: (page: PageId) => void;
  onOpenSetupWizard?: () => void;
  onClose: () => void;
}

const ITEMS: Array<{ id: PageId; label: string; icon: React.ReactNode }> = [
  { id: 'home', label: 'ホーム', icon: <Home size={19} /> },
  { id: 'gamehub', label: 'ゲームハブ (Rust/VALO/Apex/MC)', icon: <Gamepad2 size={19} /> },
  { id: 'audio', label: 'オーディオ', icon: <Sliders size={19} /> },
  { id: 'discord', label: 'Discord VC', icon: <Headphones size={19} /> },
  { id: 'calendar', label: 'カレンダー', icon: <Calendar size={19} /> },
  { id: 'timer', label: 'タイマー', icon: <Timer size={19} /> },
  { id: 'windows', label: 'ウィンドウ・画面移動', icon: <AppWindow size={19} /> },
  { id: 'launcher', label: 'アプリ起動', icon: <Gamepad2 size={19} /> },
  { id: 'system', label: 'PCの状態', icon: <Cpu size={19} /> },
  { id: 'presets', label: 'プリセット', icon: <Layers size={19} /> },
  { id: 'settings', label: '設定', icon: <Settings size={19} /> }
];

export const NavDrawer: React.FC<NavDrawerProps> = ({ open, current, machineName, onSelect, onOpenSetupWizard, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <>
      <div className="overlay-backdrop" onClick={onClose} />
      <aside className="drawer-panel">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 8px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <img src="/icons/icon.svg" alt="" width={28} height={28} style={{ borderRadius: 7, flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: 17, fontWeight: 800, letterSpacing: '-0.01em' }}>SideCockpit</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{machineName}</div>
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="閉じる">
            <X size={20} />
          </button>
        </div>

        {ITEMS.map((item) => (
          <button
            key={item.id}
            className={`drawer-item ${current === item.id ? 'active' : ''}`}
            onClick={() => {
              onSelect(item.id);
              onClose();
            }}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}

        {onOpenSetupWizard && (
          <button
            className="drawer-item"
            style={{ marginTop: 'auto', borderTop: '1px solid var(--border-subtle)', paddingTop: 12, color: '#93c5fd' }}
            onClick={() => {
              onClose();
              onOpenSetupWizard();
            }}
          >
            <Sparkles size={19} />
            <span>初期セットアップウィザード</span>
          </button>
        )}
      </aside>
    </>
  );
};
