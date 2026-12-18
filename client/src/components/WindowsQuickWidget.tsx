import React, { useCallback, useEffect, useState } from 'react';
import {
  AppWindow,
  ArrowRightLeft,
  ChevronRight,
  Columns2,
  Eye,
  Maximize2,
  Minimize2,
  Monitor,
  MoreVertical,
  PanelLeft,
  PanelRight,
  RefreshCw,
  X
} from 'lucide-react';
import type { PageId, ToastItem, WindowInfo, WindowsSnapshot } from '../types/protocol';
import { ContextMenu, type SleekMenuItem } from './ContextMenu';
import { EmptyState } from './EmptyState';

interface WindowsQuickWidgetProps {
  gridW?: number;
  gridH?: number;
  pxW?: number;
  pxH?: number;
  preview?: boolean;
  onNavigate: (page: PageId) => void;
  onToast: (kind: ToastItem['kind'], message: string) => void;
}

export const WindowsQuickWidget: React.FC<WindowsQuickWidgetProps> = ({
  gridW = 6,
  gridH = 4,
  pxW = 0,
  pxH = 0,
  preview = false,
  onNavigate,
  onToast
}) => {
  const [snap, setSnap] = useState<WindowsSnapshot>({ monitors: [], windows: [] });
  const [monitorFilter, setMonitorFilter] = useState<'all' | number>('all');
  const [menuState, setMenuState] = useState<{ x: number; y: number; win: WindowInfo } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/windows');
      if (res.ok) setSnap((await res.json()) as WindowsSnapshot);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (preview) return;
    void load();
    const id = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 4000);
    return () => window.clearInterval(id);
  }, [load, preview]);

  const act = async (endpoint: string, body: Record<string, unknown>) => {
    try {
      const res = await fetch(`/api/windows/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = (await res.json()) as { ok: boolean; message: string };
      if (!data.ok) onToast('error', data.message);
      window.setTimeout(() => void load(), 180);
    } catch {
      onToast('error', 'ウィンドウ操作に失敗しました');
    }
  };

  const buildMenuItems = (w: WindowInfo): SleekMenuItem[] => [
    {
      id: 'focus',
      label: '前面に表示',
      icon: <Eye size={14} />,
      onSelect: () => void act('focus', { hwnd: w.hwnd })
    },
    ...snap.monitors
      .filter((m) => m.index !== w.monitorIndex)
      .map((m) => ({
        id: `move-${m.index}`,
        label: `${m.label} へ移動`,
        icon: <ArrowRightLeft size={14} />,
        onSelect: () => void act('move-monitor', { hwnd: w.hwnd, monitorIndex: m.index })
      })),
    {
      id: 'snap-left',
      label: '左半分にスナップ',
      icon: <PanelLeft size={14} />,
      dividerBefore: true,
      onSelect: () => void act('snap', { hwnd: w.hwnd, side: 'left' })
    },
    {
      id: 'snap-right',
      label: '右半分にスナップ',
      icon: <PanelRight size={14} />,
      onSelect: () => void act('snap', { hwnd: w.hwnd, side: 'right' })
    },
    {
      id: 'maximize',
      label: w.isMaximized ? 'サイズを復元' : '最大化',
      icon: <Maximize2 size={14} />,
      onSelect: () => void act('maximize', { hwnd: w.hwnd })
    },
    {
      id: 'minimize',
      label: w.isMinimized ? '最小化を解除' : '最小化',
      icon: <Minimize2 size={14} />,
      onSelect: () => void act(w.isMinimized ? 'focus' : 'minimize', { hwnd: w.hwnd })
    },
    {
      id: 'close',
      label: 'ウィンドウを閉じる',
      icon: <X size={14} />,
      danger: true,
      dividerBefore: true,
      onSelect: () => void act('close', { hwnd: w.hwnd })
    }
  ];

  const effW = pxW > 0 ? pxW : gridW * 95;
  const effH = pxH > 0 ? pxH : gridH * 105;

  const isOneRow = gridH <= 1 || effH < 120;
  const isCompactH = !isOneRow && effH < 215;
  const isNarrow = effW < 300;
  const cols = effW >= 680 ? 3 : effW >= 340 ? 2 : 1;
  const showFilterTabs = effW >= 440 && effH >= 230 && snap.monitors.length > 1;
  const showExtraActions = effW >= 680 && effH >= 320;

  const filteredWindows =
    monitorFilter === 'all'
      ? snap.windows
      : snap.windows.filter((w) => w.monitorIndex === monitorFilter);

  const maxItems = isOneRow ? 10 : isCompactH ? cols * 3 : cols * 3;
  const displayed = filteredWindows.slice(0, maxItems);

  // Mode 1: Ultra-compact 1-row horizontal switcher strip
  if (isOneRow) {
    return (
      <div
        className="card"
        style={{
          height: '100%',
          padding: '6px 10px',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            flexShrink: 0,
            color: 'var(--text-secondary)',
            fontSize: 12,
            fontWeight: 600
          }}
        >
          <AppWindow size={14} />
          {gridW >= 5 && <span>ウィンドウ</span>}
        </div>

        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            overflowX: 'auto',
            scrollbarWidth: 'none'
          }}
        >
          {displayed.map((w) => {
            const otherMon = snap.monitors.find((m) => m.index !== w.monitorIndex);
            return (
              <div
                key={w.hwnd}
                className={`win-row ${w.isForeground ? 'foreground' : ''}`}
                style={{ height: 34, padding: '0 8px', flexShrink: 0, maxWidth: 195 }}
                onContextMenu={(e) => {
                  if (preview) return;
                  e.preventDefault();
                  setMenuState({ x: e.clientX, y: e.clientY, win: w });
                }}
              >
                <button
                  className="win-row-main"
                  onClick={() => void act('focus', { hwnd: w.hwnd })}
                  title={`${w.title} を前面表示`}
                >
                  {w.iconUrl ? (
                    <img src={w.iconUrl} alt="" style={{ width: 15, height: 15, flexShrink: 0 }} />
                  ) : (
                    <AppWindow size={14} color="var(--text-muted)" style={{ flexShrink: 0 }} />
                  )}
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 500,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {w.processName}
                  </span>
                </button>
                {otherMon && gridW >= 6 && (
                  <div className="win-row-actions">
                    <button
                      className="ghost-btn ghost-btn-icon"
                      onClick={() => void act('move-monitor', { hwnd: w.hwnd, monitorIndex: otherMon.index })}
                      title={`${otherMon.label} へ移動`}
                    >
                      <ArrowRightLeft size={11} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {displayed.length === 0 && (
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>ウィンドウなし</span>
          )}
        </div>

        <button
          className="card-link-btn"
          style={{ flexShrink: 0 }}
          onClick={() => onNavigate('windows')}
          aria-label="ウィンドウ一覧へ"
        >
          <ChevronRight size={14} />
        </button>

        {menuState && (
          <ContextMenu
            open={!!menuState}
            x={menuState.x}
            y={menuState.y}
            items={buildMenuItems(menuState.win)}
            onClose={() => setMenuState(null)}
          />
        )}
      </div>
    );
  }

  // Mode 2..4: Responsive sleek list cards — text & icon by default; Ghost buttons fade in on hover
  return (
    <div
      className="card"
      style={{
        height: '100%',
        padding: isCompactH || isNarrow ? '10px 11px' : undefined
      }}
    >
      <div className="card-header" style={{ marginBottom: isCompactH ? 6 : 8 }}>
        <div className="card-title">
          <Columns2 size={15} color="var(--text-secondary)" />
          <span>ウィンドウ切替</span>
          {!isNarrow && (
            <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 500, fontFamily: 'var(--font-mono)' }}>
              {filteredWindows.length}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {showFilterTabs && (
            <div className="segmented-control" style={{ marginBottom: 0, width: 'auto' }}>
              <button
                className={`segmented-item ${monitorFilter === 'all' ? 'active' : ''}`}
                style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                onClick={() => setMonitorFilter('all')}
              >
                すべて
              </button>
              {snap.monitors.map((m) => (
                <button
                  key={m.index}
                  className={`segmented-item ${monitorFilter === m.index ? 'active' : ''}`}
                  style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                  onClick={() => setMonitorFilter(m.index)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          )}
          <button className="card-link-btn" onClick={() => void load()} aria-label="更新" title="一覧を更新">
            <RefreshCw size={12} />
          </button>
          <button className="card-link-btn" onClick={() => onNavigate('windows')}>
            {!isNarrow && <span>すべて</span>}
            <ChevronRight size={13} />
          </button>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'grid',
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          alignContent: 'start',
          gap: isCompactH ? 5 : 6
        }}
      >
        {displayed.map((w) => {
          const curMon = snap.monitors.find((m) => m.index === w.monitorIndex);
          const otherMonitors = snap.monitors.filter((m) => m.index !== w.monitorIndex);

          return (
            <div
              key={w.hwnd}
              className={`win-row ${w.isForeground ? 'foreground' : ''}`}
              style={{ padding: isCompactH || isNarrow ? '6px 8px' : '7px 10px' }}
              onContextMenu={(e) => {
                if (preview) return;
                e.preventDefault();
                setMenuState({ x: e.clientX, y: e.clientY, win: w });
              }}
            >
              <button
                className="win-row-main"
                onClick={() => void act('focus', { hwnd: w.hwnd })}
                onPointerDown={(e) => {
                  if (preview || e.button !== 0 || !otherMonitors[0]) return;
                  const targetMon = otherMonitors[0].index;
                  const timer = window.setTimeout(() => {
                    void act('move-monitor', { hwnd: w.hwnd, monitorIndex: targetMon });
                  }, 520);
                  const clear = () => {
                    window.clearTimeout(timer);
                    window.removeEventListener('pointerup', clear);
                    window.removeEventListener('pointercancel', clear);
                    window.removeEventListener('pointermove', clear);
                  };
                  window.addEventListener('pointerup', clear);
                  window.addEventListener('pointercancel', clear);
                  window.addEventListener('pointermove', clear);
                }}
                title={`${w.title} — タップで前面化`}
              >
                {w.iconUrl ? (
                  <img
                    src={w.iconUrl}
                    alt=""
                    style={{ width: 18, height: 18, borderRadius: 4, flexShrink: 0, objectFit: 'contain' }}
                  />
                ) : (
                  <AppWindow size={18} color="var(--text-muted)" style={{ flexShrink: 0 }} />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: w.isForeground ? 700 : 500,
                      color: 'var(--text-primary)',
                      opacity: w.isForeground ? 1 : 0.88,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {w.title}
                  </div>
                  {!isNarrow && curMon && (
                    <div
                      style={{
                        fontSize: 10,
                        color: 'var(--text-muted)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        marginTop: 1
                      }}
                    >
                      <span
                        style={{
                          padding: '0px 5px',
                          borderRadius: 9999,
                          background: 'var(--accent-muted)',
                          color: 'var(--text-secondary)',
                          fontSize: 9.5,
                          fontWeight: 500,
                          flexShrink: 0
                        }}
                      >
                        {curMon.label}
                      </span>
                    </div>
                  )}
                </div>
              </button>

              <div className="win-row-actions">
                <button
                  className="ghost-btn win-row-touch-hide"
                  onClick={() => void act('focus', { hwnd: w.hwnd })}
                >
                  前面
                </button>

                {otherMonitors.slice(0, 2).map((mon) => (
                  <button
                    key={mon.index}
                    className="ghost-btn win-row-touch-hide"
                    style={{ maxWidth: 74, overflow: 'hidden', textOverflow: 'ellipsis' }}
                    onClick={() => void act('move-monitor', { hwnd: w.hwnd, monitorIndex: mon.index })}
                  >
                    {mon.label}
                  </button>
                ))}

                {showExtraActions && (
                  <button
                    className="ghost-btn ghost-btn-icon win-row-touch-hide"
                    onClick={() => void act(w.isMinimized ? 'focus' : 'minimize', { hwnd: w.hwnd })}
                    title={w.isMinimized ? '復元' : '最小化'}
                  >
                    <Minimize2 size={11} />
                  </button>
                )}

                {!preview && (
                  <button
                    className="ghost-btn ghost-btn-icon"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setMenuState({ x: rect.right, y: rect.bottom + 4, win: w });
                    }}
                    aria-label={`${w.title} のメニューを開く`}
                  >
                    <MoreVertical size={12} />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {displayed.length === 0 && (
          <div style={{ gridColumn: '1 / -1' }}>
            <EmptyState icon={<AppWindow size={24} />} text="表示できるウィンドウがありません" compact />
          </div>
        )}
      </div>

      {menuState && (
        <ContextMenu
          open={!!menuState}
          x={menuState.x}
          y={menuState.y}
          items={buildMenuItems(menuState.win)}
          onClose={() => setMenuState(null)}
        />
      )}
    </div>
  );
};
