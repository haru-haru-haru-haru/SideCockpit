import React, { useCallback, useEffect, useState } from 'react';
import {
  AppWindow,
  ArrowRightLeft,
  Columns2,
  Eye,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Monitor,
  PanelLeft,
  PanelRight,
  RefreshCw,
  X
} from 'lucide-react';
import { ContextMenu, type SleekMenuItem } from '../components/ContextMenu';
import { EmptyState } from '../components/EmptyState';
import type { ToastItem, WindowInfo, WindowsSnapshot } from '../types/protocol';

interface WindowsPageProps {
  onToast: (kind: ToastItem['kind'], message: string) => void;
}

export const WindowsPage: React.FC<WindowsPageProps> = ({ onToast }) => {
  const [snap, setSnap] = useState<WindowsSnapshot>({ monitors: [], windows: [] });
  const [selectedMonitor, setSelectedMonitor] = useState<number | 'all'>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [menuState, setMenuState] = useState<{ x: number; y: number; win: WindowInfo } | null>(null);
  const [confirmCloseHwnd, setConfirmCloseHwnd] = useState<string | null>(null);

  const fetchWindows = useCallback(async () => {
    try {
      const res = await fetch('/api/windows');
      if (res.ok) {
        setSnap((await res.json()) as WindowsSnapshot);
      }
    } catch {
      // ignore transient offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchWindows();
    const id = window.setInterval(() => void fetchWindows(), 2000);
    return () => window.clearInterval(id);
  }, [fetchWindows]);

  const runAction = async (endpoint: string, body: Record<string, unknown>, silentSuccess = false) => {
    try {
      const res = await fetch(`/api/windows/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = (await res.json()) as { ok: boolean; message: string };
      if (!data.ok) {
        onToast('error', data.message);
      } else if (!silentSuccess) {
        onToast('info', data.message);
      }
      window.setTimeout(() => void fetchWindows(), 180);
    } catch {
      onToast('error', 'ウィンドウ操作の送信に失敗しました');
    }
  };

  const getMonitorLabel = (idx: number) =>
    snap.monitors.find((m) => m.index === idx)?.label ?? `モニター ${idx + 1}`;

  const filteredWindows = snap.windows.filter((w) => {
    if (selectedMonitor !== 'all' && w.monitorIndex !== selectedMonitor) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      return w.title.toLowerCase().includes(q) || w.processName.toLowerCase().includes(q);
    }
    return true;
  });

  const renderWindowCard = (w: WindowInfo) => {
    const otherMonitor = snap.monitors.find((m) => m.index !== w.monitorIndex);
    return (
      <div
        key={w.hwnd}
        style={{
          padding: 15,
          borderRadius: 16,
          minHeight: 146,
          background: w.isForeground ? 'rgba(59, 130, 246, 0.08)' : 'var(--bg-card-inner)',
          border: w.isForeground
            ? '1px solid rgba(59, 130, 246, 0.45)'
            : '1px solid var(--border-subtle)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: 12
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuState({ x: e.clientX, y: e.clientY, win: w });
        }}
      >
        {/* Header: [Squircle Icon] + [App Name + 2-Line Window Title] + [✕ Close] */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11, minWidth: 0 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              background: 'var(--bg-surface-2)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              padding: 7
            }}
          >
            {w.iconUrl ? (
              <img src={w.iconUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
            ) : (
              <AppWindow size={18} color="var(--text-secondary)" />
            )}
          </div>

          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 500, marginBottom: 2 }}>
              {w.processName}
            </div>
            <div
              style={{
                fontSize: 13.5,
                fontWeight: 600,
                color: 'var(--text-primary)',
                lineHeight: 1.35,
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden'
              }}
              title={w.title}
            >
              {w.title}
            </div>
          </div>

          <button
            className={`ghost-btn ${confirmCloseHwnd === w.hwnd ? '' : 'ghost-btn-icon'} danger`}
            style={
              confirmCloseHwnd === w.hwnd
                ? {
                    height: 36,
                    padding: '0 10px',
                    flexShrink: 0,
                    background: 'var(--accent-danger)',
                    borderColor: 'var(--accent-danger)',
                    color: '#FFFFFF',
                    fontSize: 11.5,
                    fontWeight: 700
                  }
                : { width: 38, height: 38, flexShrink: 0 }
            }
            onClick={() => {
              if (confirmCloseHwnd === w.hwnd) {
                setConfirmCloseHwnd(null);
                void runAction('close', { hwnd: w.hwnd });
              } else {
                setConfirmCloseHwnd(w.hwnd);
                window.setTimeout(() => {
                  setConfirmCloseHwnd((prev) => (prev === w.hwnd ? null : prev));
                }, 3500);
              }
            }}
            title={confirmCloseHwnd === w.hwnd ? 'もう一度タップして閉じる' : 'ウィンドウを閉じる（誤操作防止のため2回タップ）'}
            aria-label={`${w.title} を閉じる`}
          >
            {confirmCloseHwnd === w.hwnd ? '閉じる?' : <X size={15} />}
          </button>
        </div>

        {/* Status: Current Monitor Pill */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'nowrap', overflow: 'hidden' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 11,
              fontWeight: 600,
              padding: '3px 10px',
              borderRadius: 9999,
              background: 'var(--bg-surface-2)',
              color: 'var(--text-secondary)',
              whiteSpace: 'nowrap'
            }}
          >
            <Monitor size={11} />
            <span>現在のモニター: {getMonitorLabel(w.monitorIndex)}</span>
          </span>
          {w.isForeground && (
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 600,
                padding: '3px 8px',
                borderRadius: 9999,
                background: 'rgba(59, 130, 246, 0.2)',
                color: '#93C5FD',
                whiteSpace: 'nowrap'
              }}
            >
              前面
            </span>
          )}
          {w.isMinimized && (
            <span
              style={{
                fontSize: 10.5,
                fontWeight: 600,
                padding: '3px 8px',
                borderRadius: 9999,
                background: 'rgba(255, 255, 255, 0.06)',
                color: 'var(--text-muted)',
                whiteSpace: 'nowrap'
              }}
            >
              最小化
            </span>
          )}
        </div>

        {/* Plump Touch Action Bar: [前面に表示] + [田 スナップ] + [⇄ モニター移動] */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            className={`btn ${w.isForeground ? 'btn-primary' : 'btn-secondary'}`}
            style={{ flex: 1.2, height: 42, fontSize: 12, padding: '0 10px' }}
            onClick={() => void runAction('focus', { hwnd: w.hwnd }, true)}
          >
            <Eye size={14} />
            <span>{w.isForeground ? '前面表示中' : '前面に表示'}</span>
          </button>

          <button
            className="btn btn-secondary"
            style={{ height: 42, padding: '0 12px', fontSize: 12 }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              setMenuState({ x: rect.left, y: rect.bottom + 4, win: w });
            }}
            title="左半分 / 右半分 / 最大化を選択"
            aria-label={`${w.title} のスナップメニュー`}
          >
            <LayoutGrid size={14} />
            <span>スナップ</span>
          </button>

          {otherMonitor && (
            <button
              className="btn btn-secondary"
              style={{ flex: 1, height: 42, padding: '0 10px', fontSize: 12 }}
              onClick={() => void runAction('move-monitor', { hwnd: w.hwnd, monitorIndex: otherMonitor.index }, true)}
              title={`${otherMonitor.label} へ移動`}
            >
              <ArrowRightLeft size={14} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {otherMonitor.label}へ
              </span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 16 }}>
      {/* Monitor Filter Bar & Search */}
      <div
        className="card"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 10,
          padding: '10px 14px'
        }}
      >
        <div className="segmented-control" style={{ marginBottom: 0, width: 'auto', flexWrap: 'wrap' }}>
          <button
            className={`segmented-item ${selectedMonitor === 'all' ? 'active' : ''}`}
            style={{ height: 30, padding: '0 12px', fontSize: 12 }}
            onClick={() => setSelectedMonitor('all')}
          >
            すべて ({snap.windows.length})
          </button>

          {snap.monitors.map((m) => {
            const count = snap.windows.filter((w) => w.monitorIndex === m.index).length;
            return (
              <button
                key={m.index}
                className={`segmented-item ${selectedMonitor === m.index ? 'active' : ''}`}
                onClick={() => setSelectedMonitor(m.index)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 30, padding: '0 12px', fontSize: 12 }}
              >
                <Monitor size={12} />
                <span>
                  {m.label} ({count})
                </span>
                <span style={{ fontSize: 10, opacity: 0.65, fontFamily: 'var(--font-mono)' }}>
                  {m.width}×{m.height}
                </span>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <input
            id="window-search"
            name="window-search"
            className="text-input"
            style={{ height: 34, width: 190, fontSize: 13 }}
            placeholder="ウィンドウを検索..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="btn btn-secondary" style={{ height: 34 }} onClick={() => void fetchWindows()}>
            <RefreshCw size={14} />
            <span>更新</span>
          </button>
        </div>
      </div>

      {/* Window Cards Grid */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">
            <Columns2 size={16} color="var(--text-secondary)" />
            <span>開いているウィンドウ ({filteredWindows.length})</span>
          </div>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            フルスクリーンゲーム中でもマウスを動かさずにサブ画面のアプリを切替・移動できます
          </span>
        </div>

        {loading ? (
          <EmptyState icon={<RefreshCw size={26} />} text="ウィンドウ一覧を取得中..." />
        ) : filteredWindows.length === 0 ? (
          <EmptyState icon={<AppWindow size={26} />} text="表示できるウィンドウがありません" />
        ) : (
          <div className="win-manage-grid">
            {filteredWindows.map(renderWindowCard)}
          </div>
        )}
      </section>

      {menuState && (
        <ContextMenu
          open={!!menuState}
          x={menuState.x}
          y={menuState.y}
          items={(() => {
            const w = menuState.win;
            const items: SleekMenuItem[] = [
              { id: 'focus', label: '前面に表示', icon: <Eye size={14} />, onSelect: () => void runAction('focus', { hwnd: w.hwnd }, true) },
              ...snap.monitors
                .filter((m) => m.index !== w.monitorIndex)
                .map((m) => ({
                  id: `m-${m.index}`,
                  label: `${m.label} へ移動`,
                  icon: <ArrowRightLeft size={14} />,
                  onSelect: () => void runAction('move-monitor', { hwnd: w.hwnd, monitorIndex: m.index }, true)
                })),
              { id: 'sl', label: '左半分に配置', icon: <PanelLeft size={14} />, dividerBefore: true, onSelect: () => void runAction('snap', { hwnd: w.hwnd, side: 'left' }, true) },
              { id: 'sr', label: '右半分に配置', icon: <PanelRight size={14} />, onSelect: () => void runAction('snap', { hwnd: w.hwnd, side: 'right' }, true) },
              { id: 'max', label: w.isMaximized ? 'サイズを復元' : '最大化', icon: <Maximize2 size={14} />, onSelect: () => void runAction('maximize', { hwnd: w.hwnd }, true) },
              { id: 'min', label: w.isMinimized ? '最小化を解除' : '最小化', icon: <Minimize2 size={14} />, onSelect: () => void runAction(w.isMinimized ? 'focus' : 'minimize', { hwnd: w.hwnd }, true) },
              { id: 'close', label: 'ウィンドウを閉じる', icon: <X size={14} />, danger: true, dividerBefore: true, onSelect: () => void runAction('close', { hwnd: w.hwnd }) }
            ];
            return items;
          })()}
          onClose={() => setMenuState(null)}
        />
      )}
    </div>
  );
};
