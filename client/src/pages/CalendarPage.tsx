import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, ExternalLink, LayoutGrid, List, LogIn, MapPin, Plus, RefreshCw, Settings, X } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import type { CalendarEvent, CalendarSnapshot, PageId } from '../types/protocol';

interface CalendarPageProps {
  calendar: CalendarSnapshot;
  onRefresh: () => void;
  onStartGoogleOAuth?: () => Promise<{ ok: boolean; authUrl?: string; message: string }>;
  onNavigate: (page: PageId) => void;
}

function toDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatDayHeading(date: Date, now: Date): string {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diff = Math.round((target - today) / 86400000);
  const wd = ['日', '月', '火', '水', '木', '金', '土'][date.getDay()];
  const base = `${date.getMonth() + 1}月${date.getDate()}日（${wd}）`;
  if (diff === 0) return `今日 — ${base}`;
  if (diff === 1) return `明日 — ${base}`;
  if (diff === 2) return `明後日 — ${base}`;
  return base;
}

function formatTimeRange(ev: CalendarEvent): string {
  if (ev.allDay) return '終日';
  const s = new Date(ev.startUtc);
  const e = new Date(ev.endUtc);
  const fmt = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${fmt(s)} 〜 ${fmt(e)}`;
}

function formatRelative(ev: CalendarEvent, nowMs: number): string | null {
  if (ev.allDay) return null;
  const startMs = new Date(ev.startUtc).getTime();
  const endMs = new Date(ev.endUtc).getTime();
  if (nowMs >= startMs && nowMs <= endMs) return '進行中';
  const diffMin = Math.ceil((startMs - nowMs) / 60000);
  if (diffMin <= 0) return null;
  if (diffMin < 60) return `あと ${diffMin} 分`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  if (h < 24) return m > 0 ? `あと ${h} 時間 ${m} 分` : `あと ${h} 時間`;
  return `あと ${Math.floor(h / 24)} 日`;
}

export const CalendarPage: React.FC<CalendarPageProps> = ({ calendar, onRefresh, onStartGoogleOAuth, onNavigate }) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [viewMode, setViewMode] = useState<'list' | 'month'>('month');
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth());
  const [selectedDayKey, setSelectedDayKey] = useState<string>(() => toDayKey(new Date()));
  const [selectedCalId, setSelectedCalId] = useState<string>('all');
  const [loggingIn, setLoggingIn] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickDate, setQuickDate] = useState(() => toDayKey(new Date()));
  const [quickStart, setQuickStart] = useState('21:00');
  const [quickDurationMin, setQuickDurationMin] = useState(60);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!createOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setCreateOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createOpen]);

  const now = new Date(nowMs);

  const calendarFilters = useMemo(() => {
    const map = new Map<string, { id: string; name: string; color: string }>();
    for (const gc of calendar.googleCalendars ?? []) {
      if (gc.enabled) map.set(gc.id, { id: gc.id, name: gc.name, color: gc.color || '#38bdf8' });
    }
    for (const ev of calendar.events) {
      if (!map.has(ev.calendarId)) {
        map.set(ev.calendarId, { id: ev.calendarId, name: ev.calendarName, color: ev.color || '#38bdf8' });
      }
    }
    return Array.from(map.values());
  }, [calendar.googleCalendars, calendar.events]);

  const upcoming = useMemo(
    () =>
      calendar.events.filter(
        (ev) =>
          new Date(ev.endUtc).getTime() >= nowMs &&
          (selectedCalId === 'all' || ev.calendarId === selectedCalId)
      ),
    [calendar.events, nowMs, selectedCalId]
  );

  const filteredAllEvents = useMemo(
    () =>
      calendar.events.filter((ev) => selectedCalId === 'all' || ev.calendarId === selectedCalId),
    [calendar.events, selectedCalId]
  );

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of filteredAllEvents) {
      const start = new Date(ev.startUtc);
      const end = new Date(ev.endUtc);
      const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
      const endDay = ev.allDay
        ? new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1)
        : new Date(end.getFullYear(), end.getMonth(), end.getDate());
      const lastDay = endDay >= startDay ? endDay : startDay;
      for (let step = 0; step < 14; step++) {
        const cur = new Date(startDay.getFullYear(), startDay.getMonth(), startDay.getDate() + step);
        if (cur > lastDay) break;
        const k = toDayKey(cur);
        const list = map.get(k) ?? [];
        list.push(ev);
        map.set(k, list);
      }
    }
    return map;
  }, [filteredAllEvents]);

  const monthCells = useMemo(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const startOffset = first.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;
    const cells: Array<{ date: Date; inMonth: boolean; key: string }> = [];
    for (let i = 0; i < totalCells; i++) {
      const d = new Date(viewYear, viewMonth, 1 - startOffset + i);
      cells.push({ date: d, inMonth: d.getMonth() === viewMonth, key: toDayKey(d) });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const todayKey = toDayKey(now);
  const selectedDayEvents = eventsByDay.get(selectedDayKey) ?? [];
  const selectedDayDate = new Date(
    Number(selectedDayKey.slice(0, 4)),
    Number(selectedDayKey.slice(5, 7)) - 1,
    Number(selectedDayKey.slice(8, 10))
  );

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const nextEvent = upcoming[0] ?? null;

  const groupedByDay = useMemo(() => {
    const map = new Map<string, { date: Date; items: CalendarEvent[] }>();
    for (const ev of upcoming) {
      const d = new Date(ev.startUtc);
      const key = toDayKey(d);
      const entry = map.get(key) ?? { date: d, items: [] };
      entry.items.push(ev);
      map.set(key, entry);
    }
    return Array.from(map.values());
  }, [upcoming]);

  const openGoogleCalendarCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTitle.trim() || '新しい予定';
    const [y, mo, da] = quickDate.split('-').map(Number);
    const [hh, mm] = quickStart.split(':').map(Number);
    const start = new Date(y, (mo || 1) - 1, da || 1, hh || 0, mm || 0, 0);
    const end = new Date(start.getTime() + Math.max(15, quickDurationMin) * 60000);
    const toGcalUtc = (d: Date) =>
      `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}T${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}00Z`;
    const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${toGcalUtc(start)}/${toGcalUtc(end)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    setQuickTitle('');
    setCreateOpen(false);
  };

  const openCreateModal = (dayKey?: string) => {
    setQuickDate(dayKey ?? selectedDayKey);
    setCreateOpen(true);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 20 }}>
      {/* Top Action & Sync Status Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--text-secondary)', flexWrap: 'wrap' }}>
          {calendar.googleConnected && (
            <span
              style={{
                padding: '2px 9px',
                borderRadius: 999,
                background: 'rgba(52,211,153,0.16)',
                border: '1px solid rgba(52,211,153,0.38)',
                color: '#6ee7b7',
                fontWeight: 700
              }}
            >
              Google連携: {calendar.googleAccountEmail || '接続中'}
            </span>
          )}
          <span>連携カレンダー: <strong>{calendar.feedCount} 件</strong></span>
          {calendar.lastSyncedUtc && (
            <span>
              最終同期: {new Date(calendar.lastSyncedUtc).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          {calendar.lastError && <span style={{ color: '#fca5a5' }}>※ {calendar.lastError}</span>}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="segmented-control" style={{ marginBottom: 0 }}>
            <button
              className={`segmented-item ${viewMode === 'month' ? 'active' : ''}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 28, padding: '0 10px' }}
              onClick={() => setViewMode('month')}
            >
              <LayoutGrid size={13} />
              <span>月間</span>
            </button>
            <button
              className={`segmented-item ${viewMode === 'list' ? 'active' : ''}`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 28, padding: '0 10px' }}
              onClick={() => setViewMode('list')}
            >
              <List size={13} />
              <span>リスト</span>
            </button>
          </div>
          <button className="btn btn-primary" style={{ height: 34, padding: '0 12px', fontSize: 12 }} onClick={() => openCreateModal()}>
            <Plus size={14} />
            <span>予定追加</span>
          </button>
          <button className="btn btn-secondary" style={{ height: 34, padding: '0 12px', fontSize: 12 }} onClick={onRefresh}>
            <RefreshCw size={13} />
            <span>同期</span>
          </button>
          <button className="btn btn-secondary" style={{ height: 34, width: 34, padding: 0 }} onClick={() => onNavigate('settings')} title="カレンダー設定" aria-label="カレンダー設定">
            <Settings size={14} />
          </button>
        </div>
      </div>

      {/* Multi-Calendar Filter Pills */}
      {calendarFilters.length > 1 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            className={`btn ${selectedCalId === 'all' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ height: 30, padding: '0 12px', fontSize: 12 }}
            onClick={() => setSelectedCalId('all')}
          >
            すべて ({calendarFilters.length})
          </button>
          {calendarFilters.map((cal) => {
            const active = selectedCalId === cal.id;
            return (
              <button
                key={cal.id}
                className="btn btn-secondary"
                style={{
                  height: 30,
                  padding: '0 11px',
                  fontSize: 12,
                  borderColor: active ? cal.color : undefined,
                  background: active ? `${cal.color}28` : undefined,
                  color: active ? '#f8fafc' : undefined
                }}
                onClick={() => setSelectedCalId(active ? 'all' : cal.id)}
              >
                <span style={{ width: 8, height: 8, borderRadius: 999, background: cal.color, flexShrink: 0 }} />
                <span>{cal.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Hero Next Event Banner */}
      {nextEvent && (
        <section
          className="card"
          style={{
            background: 'var(--bg-surface-2)',
            borderColor: 'rgba(59, 130, 246, 0.35)',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
            <div
              style={{
                width: 6,
                height: 44,
                borderRadius: 999,
                background: nextEvent.color || '#38bdf8',
                flexShrink: 0
              }}
            />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--accent-primary)' }}>
                次の予定 • {nextEvent.calendarName}
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>{nextEvent.title}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--text-secondary)', marginTop: 2, flexWrap: 'wrap' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontFamily: 'var(--font-mono)' }}>
                  <Clock size={12} />
                  {formatDayHeading(new Date(nextEvent.startUtc), now)} {formatTimeRange(nextEvent)}
                </span>
                {nextEvent.location && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <MapPin size={12} />
                    {nextEvent.location}
                  </span>
                )}
              </div>
            </div>
          </div>

          {formatRelative(nextEvent, nowMs) && (
            <div
              style={{
                padding: '5px 12px',
                borderRadius: 999,
                background: formatRelative(nextEvent, nowMs) === '進行中' ? 'rgba(16, 185, 129, 0.16)' : 'rgba(59, 130, 246, 0.16)',
                border: formatRelative(nextEvent, nowMs) === '進行中' ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid rgba(59, 130, 246, 0.4)',
                color: formatRelative(nextEvent, nowMs) === '進行中' ? 'var(--success)' : '#93C5FD',
                fontSize: 13,
                fontWeight: 700,
                fontFamily: 'var(--font-mono)'
              }}
            >
              {formatRelative(nextEvent, nowMs)}
            </div>
          )}
        </section>
      )}

      {/* Setup Guide if no feeds configured */}
      {calendar.feedCount === 0 && !calendar.googleConnected ? (
        <section className="card" style={{ alignItems: 'center', textAlign: 'center', padding: 28, gap: 12 }}>
          <Calendar size={38} color="#38bdf8" />
          <div style={{ fontSize: 16, fontWeight: 800 }}>Google カレンダーがまだ連携されていません</div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', maxWidth: 560, lineHeight: 1.7 }}>
            {calendar.hasBundledGoogleApp
              ? 'Google アカウントでログインするだけで、メイン・サブ・共有カレンダーすべてが自動で同期されます。'
              : '設定画面から Google カレンダーを連携すると、メイン・サブ・共有カレンダーすべてが自動で同期されます。'}
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
            {calendar.hasBundledGoogleApp && onStartGoogleOAuth && (
              <button
                className="btn btn-primary"
                style={{ height: 42, padding: '0 22px', fontSize: 14, fontWeight: 800 }}
                disabled={loggingIn}
                onClick={async () => {
                  setLoggingIn(true);
                  try {
                    await onStartGoogleOAuth();
                  } finally {
                    setLoggingIn(false);
                  }
                }}
              >
                <LogIn size={16} />
                <span>{loggingIn ? 'ブラウザを起動中...' : 'Google アカウントでログイン'}</span>
              </button>
            )}
            <button
              className={calendar.hasBundledGoogleApp ? 'btn btn-secondary' : 'btn btn-primary'}
              onClick={() => onNavigate('settings')}
            >
              <Settings size={15} />
              <span>カレンダー設定を開く</span>
            </button>
          </div>
        </section>
      ) : viewMode === 'month' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <section className="card" style={{ gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button className="btn btn-secondary" style={{ height: 32, width: 32, padding: 0 }} onClick={() => shiftMonth(-1)} aria-label="前の月">
                  <ChevronLeft size={16} />
                </button>
                <span style={{ fontSize: 17, fontWeight: 900, minWidth: 112, textAlign: 'center' }}>
                  {viewYear}年 {viewMonth + 1}月
                </span>
                <button className="btn btn-secondary" style={{ height: 32, width: 32, padding: 0 }} onClick={() => shiftMonth(1)} aria-label="次の月">
                  <ChevronRight size={16} />
                </button>
              </div>
              <button
                className="btn btn-secondary"
                style={{ height: 32, padding: '0 12px', fontSize: 12 }}
                onClick={() => {
                  const t = new Date();
                  setViewYear(t.getFullYear());
                  setViewMonth(t.getMonth());
                  setSelectedDayKey(toDayKey(t));
                }}
              >
                今日
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6, textAlign: 'center' }}>
              {['日', '月', '火', '水', '木', '金', '土'].map((wd) => (
                <div key={wd} style={{ fontSize: 11, fontWeight: 600, color: '#9CA3AF' }}>
                  {wd}
                </div>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6 }}>
              {monthCells.map((cell) => {
                const isToday = cell.key === todayKey;
                const isSelected = cell.key === selectedDayKey;
                const dayEvs = eventsByDay.get(cell.key) ?? [];
                return (
                  <button
                    key={cell.key}
                    type="button"
                    onClick={() => setSelectedDayKey(cell.key)}
                    style={{
                      minHeight: 76,
                      padding: '6px 6px 5px',
                      borderRadius: 11,
                      background: isToday
                        ? 'rgba(59, 130, 246, 0.05)'
                        : isSelected
                          ? 'var(--bg-surface-2)'
                          : 'var(--bg-card-inner)',
                      border: isToday
                        ? '1.5px solid #3B82F6'
                        : isSelected
                          ? '1px solid rgba(59, 130, 246, 0.65)'
                          : '1px solid var(--border-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'stretch',
                      gap: 3,
                      textAlign: 'left',
                      opacity: cell.inMonth ? 1 : 0.4,
                      cursor: 'pointer',
                      overflow: 'hidden'
                    }}
                  >
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: isToday || isSelected ? 700 : 500,
                        fontFamily: 'var(--font-mono)',
                        color: isToday ? 'var(--accent-primary)' : 'var(--text-primary)'
                      }}
                    >
                      {cell.date.getDate()}
                    </div>
                    {dayEvs.slice(0, 3).map((ev) => (
                      <div
                        key={ev.id}
                        style={{
                          fontSize: 10,
                          fontWeight: 500,
                          padding: '2px 5px',
                          borderRadius: 4,
                          background: 'rgba(255, 255, 255, 0.04)',
                          borderLeft: `2px solid ${ev.color || '#3B82F6'}`,
                          color: 'var(--text-primary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {ev.title}
                      </div>
                    ))}
                    {dayEvs.length > 3 && (
                      <div style={{ fontSize: 9, color: 'var(--text-muted)', fontWeight: 700 }}>
                        +{dayEvs.length - 3} 件
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Selected Day Details (smooth animation on date change) */}
          <section key={selectedDayKey} className="card" style={{ gap: 8, animation: 'sleekFadeIn 0.18s ease-out' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={14} color="var(--accent-primary)" />
                <span>{formatDayHeading(selectedDayDate, now)}（{selectedDayEvents.length} 件）</span>
              </div>
              <button
                type="button"
                className="ghost-btn"
                style={{ height: 28, fontSize: 11 }}
                onClick={() => openCreateModal(selectedDayKey)}
              >
                <Plus size={12} />
                <span>この日に予定追加</span>
              </button>
            </div>
            {selectedDayEvents.length === 0 ? (
              <EmptyState icon={<Calendar size={22} />} text="この日の予定はありません。" compact />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {selectedDayEvents.map((ev) => (
                  <div
                    key={ev.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '10px 12px',
                      borderRadius: 12,
                      background: 'var(--bg-card-inner)',
                      border: '1px solid var(--border-subtle)'
                    }}
                  >
                    <div style={{ width: 4, alignSelf: 'stretch', borderRadius: 999, background: ev.color || '#38bdf8', flexShrink: 0 }} />
                    <div style={{ minWidth: 96, fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                      {formatTimeRange(ev)}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 700 }}>{ev.title}</div>
                      <div style={{ display: 'flex', gap: 10, fontSize: 11, color: 'var(--text-muted)', marginTop: 2, flexWrap: 'wrap' }}>
                        <span>{ev.calendarName}</span>
                        {ev.location && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                            <MapPin size={10} />
                            {ev.location}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : groupedByDay.length === 0 ? (
        <section className="card" style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)' }}>
          今後30日間の予定はありません。
        </section>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {groupedByDay.map((group) => (
            <section className="card" key={toDayKey(group.date)} style={{ gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#93c5fd', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={14} />
                <span>{formatDayHeading(group.date, now)}</span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {group.items.map((ev) => {
                  const rel = formatRelative(ev, nowMs);
                  const isLive = rel === '進行中';
                  return (
                    <div
                      key={ev.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: '10px 12px',
                        borderRadius: 12,
                        background: isLive ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-card-inner)',
                        border: isLive ? '1px solid rgba(52, 211, 153, 0.45)' : '1px solid var(--border-subtle)'
                      }}
                    >
                      <div style={{ width: 4, alignSelf: 'stretch', borderRadius: 999, background: ev.color || '#38bdf8', flexShrink: 0 }} />
                      <div style={{ minWidth: 96, fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
                        {formatTimeRange(ev)}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 14, fontWeight: 700 }}>{ev.title}</div>
                        <div style={{ display: 'flex', gap: 10, fontSize: 11, color: 'var(--text-muted)', marginTop: 2, flexWrap: 'wrap' }}>
                          <span>{ev.calendarName}</span>
                          {ev.location && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                              <MapPin size={10} />
                              {ev.location}
                            </span>
                          )}
                        </div>
                        {ev.description && (
                          <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4, lineHeight: 1.4 }}>
                            {ev.description}
                          </div>
                        )}
                      </div>
                      {rel && (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 800,
                            padding: '3px 9px',
                            borderRadius: 999,
                            background: isLive ? 'rgba(52, 211, 153, 0.22)' : 'rgba(56, 189, 248, 0.16)',
                            color: isLive ? '#6ee7b7' : '#7dd3fc',
                            flexShrink: 0
                          }}
                        >
                          {rel}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {createOpen && (
        <div className="overlay-backdrop" onClick={() => setCreateOpen(false)}>
          <form
            className="modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={openGoogleCalendarCreate}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <span style={{ fontSize: 16, fontWeight: 700 }}>Google カレンダーに予定を追加</span>
              <button type="button" className="icon-btn" onClick={() => setCreateOpen(false)} aria-label="閉じる">
                <X size={18} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>タイトル</div>
                <input
                  id="gcal-quick-title"
                  name="gcal-quick-title"
                  className="text-input"
                  placeholder="例: VALORANT フルパ / 打ち合わせ"
                  value={quickTitle}
                  onChange={(e) => setQuickTitle(e.target.value)}
                  autoFocus
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 100px', gap: 8 }}>
                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>日付</div>
                  <input
                    id="gcal-quick-date"
                    name="gcal-quick-date"
                    type="date"
                    className="text-input"
                    value={quickDate}
                    onChange={(e) => setQuickDate(e.target.value)}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>開始時刻</div>
                  <input
                    id="gcal-quick-start"
                    name="gcal-quick-start"
                    type="time"
                    className="text-input"
                    value={quickStart}
                    onChange={(e) => setQuickStart(e.target.value)}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>所要時間</div>
                  <select
                    id="gcal-quick-dur"
                    name="gcal-quick-dur"
                    className="text-input"
                    value={quickDurationMin}
                    onChange={(e) => setQuickDurationMin(Number(e.target.value))}
                  >
                    <option value={30}>30分</option>
                    <option value={60}>1時間</option>
                    <option value={120}>2時間</option>
                    <option value={180}>3時間</option>
                  </select>
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>
                  キャンセル
                </button>
                <button type="submit" className="btn btn-primary">
                  <ExternalLink size={14} />
                  <span>Google カレンダーで作成</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
