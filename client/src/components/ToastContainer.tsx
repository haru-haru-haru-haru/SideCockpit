import React, { useEffect, useState } from 'react';
import { Coffee, Download, Power, RotateCcw, X } from 'lucide-react';
import type { AfkState, ToastItem, UpdateStatus } from '../types/protocol';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  connected?: boolean;
  authRequired?: boolean;
  authChecking?: boolean;
  machineName?: string;
  wakingSecLeft?: number;
  afk?: AfkState;
  update?: UpdateStatus;
  onTriggerWake?: () => void;
  onCancelWake?: () => void;
  onToggleAfk?: () => void;
  onApplyUpdate?: () => void;
  onOpenUpdateSettings?: () => void;
}

const DOT_CLASS: Record<ToastItem['kind'], string> = {
  info: 'dot-blue',
  success: 'dot-green',
  warning: 'dot-amber',
  error: 'dot-red'
};

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  onDismiss,
  connected = true,
  authRequired = false,
  authChecking = false,
  machineName = 'PC',
  wakingSecLeft = 0,
  afk,
  update,
  onTriggerWake,
  onCancelWake,
  onToggleAfk,
  onApplyUpdate,
  onOpenUpdateSettings
}) => {
  const [dismissedUpdateVer, setDismissedUpdateVer] = useState<string | null>(null);
  // Grace period (2.5s) before showing the offline banner so normal page reloads never flash "disconnected"
  const [offlineVisible, setOfflineVisible] = useState(false);
  useEffect(() => {
    if (connected || authRequired || authChecking) {
      setOfflineVisible(false);
      return;
    }
    const id = window.setTimeout(() => setOfflineVisible(true), 2500);
    return () => window.clearTimeout(id);
  }, [authChecking, authRequired, connected]);
  const showOffline = offlineVisible && !connected && !authRequired && !authChecking;
  const showAfk = Boolean(afk?.active);
  const isUpdateBusy =
    update?.state === 'downloading' ||
    update?.state === 'verifying' ||
    update?.state === 'extracting' ||
    update?.state === 'applying' ||
    update?.state === 'restarting';
  const showUpdateCard =
    !authRequired &&
    Boolean(
      isUpdateBusy ||
        (update?.updateAvailable &&
          update.latestVersion &&
          dismissedUpdateVer !== update.latestVersion)
    );

  if (toasts.length === 0 && !showOffline && !showAfk && !showUpdateCard) return null;

  const updatePhaseText =
    update?.state === 'downloading'
      ? `ダウンロード中 (${update.progressPercent}%)`
      : update?.state === 'verifying'
        ? 'チェックサム検証中...'
        : update?.state === 'extracting'
          ? 'パッケージ展開中...'
          : update?.state === 'applying' || update?.state === 'restarting'
            ? '更新を適用して再起動中...'
            : update?.latestVersion
              ? `v${update.currentVersion} → v${update.latestVersion}`
              : '';

  return (
    <div className="toast-stack" aria-live="polite">
      {/* Persistent Floating System Notification Cards (Top-Right, non-blocking) */}
      {showUpdateCard && update && (
        <div className="floating-sys-card" role="status">
          <div className="toast-left">
            <span className={`dot ${isUpdateBusy ? 'dot-amber dot-pulse' : 'dot-blue'}`} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <Download size={13} color="var(--accent-primary)" />
                <span>{isUpdateBusy ? 'SideCockpit アップデート中' : '新しいアップデートが利用可能'}</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {updatePhaseText}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
            {!isUpdateBusy && update.canSelfUpdate && onApplyUpdate && (
              <button
                className="btn btn-primary"
                style={{ height: 28, padding: '0 10px', fontSize: 11 }}
                onClick={onApplyUpdate}
              >
                今すぐ更新
              </button>
            )}
            {!isUpdateBusy && !update.canSelfUpdate && onOpenUpdateSettings && (
              <button className="ghost-btn" onClick={onOpenUpdateSettings}>
                詳細
              </button>
            )}
            {!isUpdateBusy && update.latestVersion && (
              <button
                className="icon-btn"
                style={{ width: 24, height: 24 }}
                onClick={() => setDismissedUpdateVer(update.latestVersion)}
                aria-label="閉じる"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      )}
      {showAfk && onToggleAfk && (
        <div className="floating-sys-card" role="status">
          <div className="toast-left">
            <span className="dot dot-amber" />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <Coffee size={13} color="var(--accent-amber)" />
                <span>離席モード中</span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {afk?.summary || 'マイク・Discord ミュート中'}
              </div>
            </div>
          </div>
          <button
            className="btn btn-primary"
            style={{ height: 28, padding: '0 10px', fontSize: 11, flexShrink: 0 }}
            onClick={onToggleAfk}
          >
            <RotateCcw size={12} />
            <span>復帰</span>
          </button>
        </div>
      )}

      {showOffline && onTriggerWake && (
        <div className="floating-sys-card" role="status">
          <div className="toast-left">
            <span className={`dot ${wakingSecLeft > 0 ? 'dot-amber dot-pulse' : 'dot-red'}`} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                {wakingSecLeft > 0 ? `${machineName} の起動を待機中 (${wakingSecLeft}s)` : `${machineName} に未接続`}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {wakingSecLeft > 0 ? '起動すると自動で再接続します' : '電源OFF・スリープ時は起動できます'}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
            {wakingSecLeft > 0 && onCancelWake && (
              <button className="ghost-btn" onClick={onCancelWake}>
                中止
              </button>
            )}
            <button
              className="btn btn-primary"
              style={{ height: 28, padding: '0 10px', fontSize: 11 }}
              onClick={onTriggerWake}
            >
              <Power size={12} />
              <span>{wakingSecLeft > 0 ? '再送' : '起動'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Ephemeral Toasts */}
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item ${t.kind}`}>
          <div className="toast-left">
            <span className={`dot ${DOT_CLASS[t.kind]}`} />
            <span style={{ minWidth: 0, wordBreak: 'break-word' }}>{t.message}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {t.actionLabel && t.onAction && (
              <button
                className="ghost-btn"
                onClick={() => {
                  t.onAction?.();
                  onDismiss(t.id);
                }}
              >
                {t.actionLabel}
              </button>
            )}
            <button
              className="icon-btn"
              style={{ width: 24, height: 24 }}
              onClick={() => onDismiss(t.id)}
              aria-label="閉じる"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};
