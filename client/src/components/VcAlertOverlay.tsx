import React from 'react';
import { LogIn, LogOut, User } from 'lucide-react';
import type { DiscordVcEvent } from '../types/protocol';

interface VcAlertOverlayProps {
  alerts: DiscordVcEvent[];
  onDismiss: (id: string) => void;
}

export const VcAlertOverlay: React.FC<VcAlertOverlayProps> = ({ alerts, onDismiss }) => {
  if (alerts.length === 0) return null;

  return (
    <div className="vc-alert-stack" role="status" aria-live="polite">
      {alerts.map((ev) => {
        const isJoin = ev.kind === 'join';
        return (
          <button
            key={ev.id}
            className={`vc-alert-card ${isJoin ? 'join' : 'leave'}`}
            onClick={() => onDismiss(ev.id)}
          >
            <div className={`vc-alert-avatar ${isJoin ? 'join' : 'leave'}`}>
              {ev.avatarUrl ? <img src={ev.avatarUrl} alt="" /> : <User size={16} color="#e2e8f0" />}
            </div>

            <div className="vc-alert-body">
              <div className="vc-alert-top">
                <span className="vc-alert-name">{ev.displayName}</span>
                <span className="dc-variant-tag">{ev.variant === 'ptb' ? 'PTB' : '通常'}</span>
              </div>
              <div className="vc-alert-sub">
                {isJoin ? <LogIn size={12} color="#34d399" /> : <LogOut size={12} color="#fb7185" />}
                <span>
                  #{ev.channelName} {isJoin ? 'に参加しました' : 'から退出しました'}
                </span>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
};
