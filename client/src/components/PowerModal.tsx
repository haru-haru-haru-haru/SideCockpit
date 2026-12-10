import React, { useState } from 'react';
import { Lock, MonitorOff, Moon, Power, RotateCcw, X } from 'lucide-react';

export type PowerActionType = 'display-off' | 'lock' | 'sleep' | 'restart' | 'shutdown';

interface PowerModalProps {
  open: boolean;
  onClose: () => void;
  onExecute: (action: PowerActionType) => void;
}

export const PowerModal: React.FC<PowerModalProps> = ({ open, onClose, onExecute }) => {
  const [confirmAction, setConfirmAction] = useState<PowerActionType | null>(null);

  if (!open) return null;

  const actions: Array<{
    id: PowerActionType;
    label: string;
    desc: string;
    icon: React.ReactNode;
    danger?: boolean;
    instant?: boolean;
    fullWidth?: boolean;
  }> = [
    {
      id: 'display-off',
      label: '画面のみ消灯（モニター OFF）',
      desc: 'PC を動かしたままモニターだけ消灯（マウス／キーで即復帰）',
      icon: <MonitorOff size={18} color="var(--accent-primary)" />,
      instant: true,
      fullWidth: true
    },
    { id: 'lock', label: '画面をロック', desc: 'Windowsをロック画面にします', icon: <Lock size={18} /> },
    { id: 'sleep', label: 'スリープ', desc: 'PCをスリープ状態にします', icon: <Moon size={18} /> },
    { id: 'restart', label: '再起動', desc: 'Windowsを再起動します', icon: <RotateCcw size={18} />, danger: true },
    { id: 'shutdown', label: 'シャットダウン', desc: 'PCの電源を切ります', icon: <Power size={18} />, danger: true }
  ];

  const handleClose = () => {
    setConfirmAction(null);
    onClose();
  };

  return (
    <div className="overlay-backdrop" onClick={handleClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <span style={{ fontSize: 17, fontWeight: 800 }}>PC 電源操作</span>
          <button className="icon-btn" onClick={handleClose} aria-label="閉じる">
            <X size={19} />
          </button>
        </div>

        {!confirmAction ? (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            {actions.map((act) => (
              <button
                key={act.id}
                onClick={() => {
                  if (act.instant) {
                    onExecute(act.id);
                    handleClose();
                  } else {
                    setConfirmAction(act.id);
                  }
                }}
                style={{
                  gridColumn: act.fullWidth ? '1 / -1' : undefined,
                  padding: act.fullWidth ? '12px 14px' : 14,
                  borderRadius: 12,
                  background: act.danger
                    ? 'rgba(239, 68, 68, 0.08)'
                    : act.instant
                      ? 'rgba(59, 130, 246, 0.1)'
                      : 'var(--bg-surface-2)',
                  border: `1px solid ${
                    act.danger
                      ? 'rgba(239, 68, 68, 0.25)'
                      : act.instant
                        ? 'rgba(59, 130, 246, 0.3)'
                        : 'var(--border-subtle)'
                  }`,
                  display: 'flex',
                  flexDirection: act.fullWidth ? 'row' : 'column',
                  alignItems: act.fullWidth ? 'center' : 'flex-start',
                  gap: act.fullWidth ? 12 : 6,
                  textAlign: 'left',
                  color: act.danger ? 'var(--danger)' : 'var(--text-primary)'
                }}
              >
                <span style={{ flexShrink: 0, display: 'inline-flex' }}>{act.icon}</span>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 15, fontWeight: 700 }}>{act.label}</span>
                  <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{act.desc}</span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--text-secondary)' }}>
              本当に「<strong style={{ color: 'var(--text-primary)' }}>{actions.find((a) => a.id === confirmAction)?.label}</strong>」を実行しますか？
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              <button className="btn btn-secondary" onClick={() => setConfirmAction(null)}>
                キャンセル
              </button>
              <button
                className="btn btn-danger"
                onClick={() => {
                  onExecute(confirmAction);
                  handleClose();
                }}
              >
                実行する
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
