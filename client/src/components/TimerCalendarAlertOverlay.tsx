import React from 'react';
import { BellOff, Calendar, Clock, MapPin, Plus, Timer, X } from 'lucide-react';
import type { CalendarReminder, PageId, TimerAlarm } from '../types/protocol';

interface TimerCalendarAlertOverlayProps {
  timerAlarms: TimerAlarm[];
  calendarReminders: CalendarReminder[];
  onDismissTimer: (timerId: string) => void;
  onSnoozeTimer: (timerId: string, seconds: number) => void;
  onDismissCalendarReminder: (id: string) => void;
  onNavigate: (page: PageId) => void;
}

function formatStartClock(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const TimerCalendarAlertOverlay: React.FC<TimerCalendarAlertOverlayProps> = ({
  timerAlarms,
  calendarReminders,
  onDismissTimer,
  onSnoozeTimer,
  onDismissCalendarReminder,
  onNavigate
}) => {
  if (timerAlarms.length === 0 && calendarReminders.length === 0) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 66,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 1300,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        width: 'min(440px, calc(100vw - 28px))',
        pointerEvents: 'none'
      }}
      role="status"
      aria-live="assertive"
    >
      {timerAlarms.map((alarm) => {
        const isAutoTransition =
          alarm.label.includes('開始') || alarm.label.includes('リピート');
        return (
          <div
            key={alarm.id}
            style={{
              pointerEvents: 'auto',
              borderRadius: 16,
              padding: '12px 14px',
              background: 'var(--bg-surface-3)',
              border: isAutoTransition
                ? '1px solid rgba(59, 130, 246, 0.55)'
                : '1px solid rgba(239, 68, 68, 0.65)',
              boxShadow: 'var(--shadow-soft)',
              backdropFilter: 'blur(14px)',
              display: 'flex',
              alignItems: 'center',
              gap: 12
            }}
          >
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                background: isAutoTransition ? 'rgba(129,140,248,0.22)' : 'rgba(251,113,133,0.22)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <Timer size={20} color={isAutoTransition ? '#a5b4fc' : '#fda4af'} />
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: isAutoTransition ? '#a5b4fc' : '#fda4af', letterSpacing: '0.04em' }}>
                {isAutoTransition ? 'タイマー通知' : 'タイマー終了！'}
              </div>
              <div
                style={{
                  fontSize: 15,
                  fontWeight: 800,
                  color: '#ffffff',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                {alarm.label}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              {!isAutoTransition && (
                <button
                  className="btn btn-secondary"
                  style={{ height: 34, padding: '0 10px', fontSize: 12 }}
                  onClick={() => onSnoozeTimer(alarm.timerId, 60)}
                >
                  <Plus size={13} />
                  <span>1分</span>
                </button>
              )}
              <button
                className={isAutoTransition ? 'btn btn-secondary' : 'btn btn-danger'}
                style={{ height: 34, padding: '0 12px', fontSize: 12 }}
                onClick={() => onDismissTimer(alarm.timerId)}
              >
                {isAutoTransition ? <X size={13} /> : <BellOff size={13} />}
                <span>{isAutoTransition ? '閉じる' : '止める'}</span>
              </button>
            </div>
          </div>
        );
      })}

      {calendarReminders.map((rem) => (
        <div
          key={rem.id}
          style={{
            pointerEvents: 'auto',
            borderRadius: 16,
            padding: '12px 14px',
            background: 'var(--bg-surface-3)',
            border: `1px solid ${rem.color || 'var(--accent-primary)'}`,
            boxShadow: 'var(--shadow-soft)',
            backdropFilter: 'blur(14px)',
            display: 'flex',
            alignItems: 'center',
            gap: 12
          }}
        >
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: `${rem.color || '#38bdf8'}26`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}
          >
            <Calendar size={19} color={rem.color || '#38bdf8'} />
          </div>

          <button
            style={{
              flex: 1,
              minWidth: 0,
              background: 'transparent',
              border: 'none',
              padding: 0,
              textAlign: 'left',
              cursor: 'pointer'
            }}
            onClick={() => {
              onDismissCalendarReminder(rem.id);
              onNavigate('calendar');
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: rem.color || '#38bdf8' }}>
              <Clock size={12} />
              <span>
                {rem.minutesUntilStart <= 0 ? 'まもなく開始' : `あと ${rem.minutesUntilStart} 分`}（{formatStartClock(rem.startUtc)}）
              </span>
              <span style={{ color: 'var(--text-muted)' }}>· {rem.calendarName}</span>
            </div>
            <div
              style={{
                fontSize: 14,
                fontWeight: 800,
                color: '#f8fafc',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                marginTop: 2
              }}
            >
              {rem.title}
            </div>
            {rem.location && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 11,
                  color: 'var(--text-secondary)',
                  marginTop: 2,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                <MapPin size={11} />
                <span>{rem.location}</span>
              </div>
            )}
          </button>

          <button
            className="btn btn-secondary"
            style={{ height: 32, width: 32, padding: 0, flexShrink: 0 }}
            onClick={() => onDismissCalendarReminder(rem.id)}
            aria-label="リマインダーを閉じる"
          >
            <X size={15} />
          </button>
        </div>
      ))}
    </div>
  );
};
