import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  LayoutTemplate,
  MapPin,
  RefreshCw,
  Settings
} from 'lucide-react';
import type { CalendarEvent, CalendarSnapshot, PageId } from '../types/protocol';

export type CalendarLayoutVariant = 'agenda' | 'month' | 'split' | 'next';

export const CALENDAR_VARIANTS: Array<{ id: CalendarLayoutVariant; label: string }> = [
  { id: 'agenda', label: 'リスト' },
  { id: 'month', label: '月間' },
  { id: 'split', label: '月＋予定' },
  { id: 'next', label: '次の予定' }
];

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

interface CalendarWidgetProps {
  calendar: CalendarSnapshot;
  gridW?: number;
  gridH?: number;
  pxW?: number;
  pxH?: number;
  variant?: string | null;
  onChangeVariant?: (next: CalendarLayoutVariant) => void;
  onRefresh: () => void;
  onNavigate: (page: PageId) => void;
}

function toDayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatTimeRange(ev: CalendarEvent): string {
  if (ev.allDay) return '終日';
  const s = new Date(ev.startUtc);
  const e = new Date(ev.endUtc);
  const fmt = (d: Date) =>
    `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${fmt(s)}–${fmt(e)}`;
}

function formatStartOnly(ev: CalendarEvent): string {
  if (ev.allDay) return '終日';
  const s = new Date(ev.startUtc);
  return `${String(s.getHours()).padStart(2, '0')}:${String(s.getMinutes()).padStart(2, '0')}`;
}

function formatDayBadge(startUtc: string, now: Date): string {
  const d = new Date(startUtc);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const evDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((evDay - today) / 86400000);
  if (diffDays === 0) return '今日';
  if (diffDays === 1) return '明日';
  if (diffDays === 2) return '明後日';
  return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS[d.getDay()]})`;
}

function formatCountdown(ev: CalendarEvent, nowMs: number): string | null {
  if (ev.allDay) return null;
  const startMs = new Date(ev.startUtc).getTime();
  const endMs = new Date(ev.endUtc).getTime();
  if (nowMs >= startMs && nowMs <= endMs) return '進行中';
  const diffMin = Math.ceil((startMs - nowMs) / 60000);
  if (diffMin <= 0) return null;
  if (diffMin < 60) return `あと${diffMin}分`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  if (h < 24) return m > 0 ? `あと${h}時間${m}分` : `あと${h}時間`;
  return `あと${Math.floor(h / 24)}日`;
}

function buildMonthCells(year: number, month: number): Array<{ date: Date; inMonth: boolean; key: string }> {
  const first = new Date(year, month, 1);
  const startOffset = first.getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;
  const cells: Array<{ date: Date; inMonth: boolean; key: string }> = [];
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(year, month, 1 - startOffset + i);
    cells.push({ date: d, inMonth: d.getMonth() === month, key: toDayKey(d) });
  }
  return cells;
}

export const CalendarWidget: React.FC<CalendarWidgetProps> = ({
  calendar,
  gridW = 4,
  gridH = 3,
  pxW = 0,
  pxH = 0,
  variant,
  onChangeVariant,
  onRefresh,
  onNavigate
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const todayDate = useMemo(() => new Date(nowMs), [nowMs]);
  const todayKey = toDayKey(todayDate);

  const [viewYear, setViewYear] = useState(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth());
  const [selectedDayKey, setSelectedDayKey] = useState<string>(() => toDayKey(new Date()));

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const activeVariant: CalendarLayoutVariant =
    variant === 'month' || variant === 'split' || variant === 'next' || variant === 'agenda'
      ? variant
      : 'agenda';

  const cycleVariant = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onChangeVariant) return;
    const idx = CALENDAR_VARIANTS.findIndex((v) => v.id === activeVariant);
    const next = CALENDAR_VARIANTS[(idx + 1) % CALENDAR_VARIANTS.length].id;
    onChangeVariant(next);
  };

  const effW = pxW > 0 ? pxW : gridW * 95;
  const effH = pxH > 0 ? pxH : gridH * 105;
  const isOneRow = gridH <= 1 || effH < 120;
  const isNarrow = effW < 235;
  const isTight = effW < 235 || effH < 205;
  const isLarge = effW >= 460 && effH >= 320;
  const now = todayDate;

  const cardPadStyle: React.CSSProperties = isTight
    ? { height: '100%', padding: '8px 9px' }
    : { height: '100%' };

  const upcoming = useMemo(
    () => calendar.events.filter((ev) => new Date(ev.endUtc).getTime() >= nowMs),
    [calendar.events, nowMs]
  );

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of calendar.events) {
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
  }, [calendar.events]);

  const monthCells = useMemo(() => buildMonthCells(viewYear, viewMonth), [viewYear, viewMonth]);
  const selectedDayEvents = eventsByDay.get(selectedDayKey) ?? [];
  const nextEvent = upcoming[0] ?? null;
  const secondEvent = upcoming[1] ?? null;

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const jumpToday = () => {
    const t = new Date();
    setViewYear(t.getFullYear());
    setViewMonth(t.getMonth());
    setSelectedDayKey(toDayKey(t));
  };

  // =========================================================================
  // 1-ROW HORIZONTAL BAR (2×1 .. 12×1)
  // =========================================================================
  if (isOneRow) {
    const countdown = nextEvent ? formatCountdown(nextEvent, nowMs) : null;
    return (
      <div
        className="card"
        onClick={() => onNavigate('calendar')}
        style={{
          height: '100%',
          padding: '6px 10px',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          cursor: 'pointer'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
          <Calendar size={14} color="#38bdf8" style={{ flexShrink: 0 }} />
          {calendar.feedCount === 0 && !calendar.googleConnected ? (
            <span style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Googleカレンダー未連携
            </span>
          ) : nextEvent ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
              <span className="dot" style={{ background: nextEvent.color || '#38bdf8' }} />
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)', flexShrink: 0 }}>
                {effW < 230 ? formatStartOnly(nextEvent) : `${formatDayBadge(nextEvent.startUtc, now)} ${formatStartOnly(nextEvent)}`}
              </span>
              <span style={{ fontSize: 12, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {nextEvent.title}
              </span>
              {countdown && effW >= 290 && (
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 800,
                    padding: '2px 7px',
                    borderRadius: 999,
                    background: countdown === '進行中' ? 'rgba(52, 211, 153, 0.2)' : 'rgba(56, 189, 248, 0.18)',
                    color: countdown === '進行中' ? '#6ee7b7' : '#7dd3fc',
                    flexShrink: 0
                  }}
                >
                  {countdown}
                </span>
              )}
              {secondEvent && effW >= 540 && (
                <>
                  <span style={{ color: 'rgba(148,163,184,0.35)', flexShrink: 0 }}>|</span>
                  <span className="dot" style={{ background: secondEvent.color || '#a855f7' }} />
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
                    {formatDayBadge(secondEvent.startUtc, now)} {formatStartOnly(secondEvent)}
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {secondEvent.title}
                  </span>
                </>
              )}
            </div>
          ) : (
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>直近の予定はありません</span>
          )}
        </div>
        <ChevronRight size={14} color="#64748b" style={{ flexShrink: 0 }} />
      </div>
    );
  }

  const renderHeader = (extraLeft?: React.ReactNode) => (
    <div className="card-header" style={{ marginBottom: isTight ? 4 : 6 }}>
      <div className="card-title" style={{ minWidth: 0 }}>
        <Calendar size={isTight ? 14 : 15} color="#38bdf8" style={{ flexShrink: 0 }} />
        <span style={{ fontSize: isTight ? 12 : undefined, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {extraLeft ?? (isNarrow ? '予定' : 'カレンダー')}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
        {onChangeVariant && (
          <button
            className="card-link-btn"
            onClick={cycleVariant}
            title={`レイアウト切替（現在: ${CALENDAR_VARIANTS.find((v) => v.id === activeVariant)?.label}）`}
            aria-label="カレンダーレイアウトを切り替え"
            style={{ padding: isTight ? '3px 5px' : '4px 6px' }}
          >
            <LayoutTemplate size={12} />
            {effW >= 320 && (
              <span style={{ fontSize: 10 }}>
                {CALENDAR_VARIANTS.find((v) => v.id === activeVariant)?.label}
              </span>
            )}
          </button>
        )}
        {(calendar.feedCount > 0 || calendar.googleConnected) && effW >= 210 && (
          <button
            className="card-link-btn"
            onClick={onRefresh}
            aria-label="カレンダーを更新"
            title="今すぐ同期"
            style={{ padding: isTight ? '3px 5px' : '4px 6px' }}
          >
            <RefreshCw size={12} />
          </button>
        )}
        <button className="card-link-btn" style={{ padding: isTight ? '3px 4px' : undefined }} onClick={() => onNavigate('calendar')}>
          {effW >= 260 && <span>詳細</span>}
          <ChevronRight size={13} />
        </button>
      </div>
    </div>
  );

  const renderEmptyUnlinked = () => (
    <div
      style={{
        flex: 1,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        textAlign: 'center',
        padding: 8
      }}
    >
      <div style={{ fontSize: isTight ? 11 : 12, color: 'var(--text-muted)' }}>
        Google カレンダーを連携すると予定が自動表示されます
      </div>
      <button
        className="btn btn-primary"
        style={{ height: 30, fontSize: 11, padding: '0 12px' }}
        onClick={() => onNavigate('settings')}
      >
        <Settings size={13} />
        <span>連携する</span>
      </button>
    </div>
  );

  const renderMonthGrid = (opts: { compact: boolean; showEventTitles: boolean }) => {
    const rows = monthCells.length / 7;
    const { compact, showEventTitles } = opts;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: compact ? 2 : 4, flex: 1, minHeight: 0, minWidth: 0 }}>
        {/* Month Nav Row */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
          <button
            type="button"
            className="card-link-btn"
            style={{ padding: compact ? '1px 4px' : '2px 6px' }}
            onClick={() => shiftMonth(-1)}
            aria-label="前の月"
          >
            <ChevronLeft size={13} />
          </button>
          <button
            type="button"
            onClick={jumpToday}
            title="今月に戻る"
            style={{
              background: 'transparent',
              border: 'none',
              color: '#f8fafc',
              fontSize: showEventTitles ? 14 : compact ? 11 : 12,
              fontWeight: 800,
              cursor: 'pointer',
              padding: '1px 6px',
              borderRadius: 6
            }}
          >
            {viewYear}年{viewMonth + 1}月
          </button>
          <button
            type="button"
            className="card-link-btn"
            style={{ padding: compact ? '1px 4px' : '2px 6px' }}
            onClick={() => shiftMonth(1)}
            aria-label="次の月"
          >
            <ChevronRight size={13} />
          </button>
        </div>

        {/* Weekday Headers */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 2, textAlign: 'center' }}>
          {WEEKDAYS.map((w, i) => (
            <div
              key={w}
              style={{
                fontSize: showEventTitles ? 10 : 9,
                fontWeight: 700,
                color: i === 0 ? '#fb7185' : i === 6 ? '#60a5fa' : 'var(--text-muted)'
              }}
            >
              {w}
            </div>
          ))}
        </div>

        {/* Date Cells */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
            gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
            gap: showEventTitles ? 3 : 2
          }}
        >
          {monthCells.map((cell) => {
            const isToday = cell.key === todayKey;
            const isSelected = cell.key === selectedDayKey;
            const dayEvs = eventsByDay.get(cell.key) ?? [];
            const dow = cell.date.getDay();
            return (
              <button
                key={cell.key}
                type="button"
                onClick={() => setSelectedDayKey(cell.key)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: showEventTitles ? 'stretch' : 'center',
                  justifyContent: showEventTitles ? 'flex-start' : 'center',
                  gap: showEventTitles ? 2 : 1,
                  padding: showEventTitles ? '3px 4px' : 1,
                  borderRadius: showEventTitles ? 8 : 6,
                  border: isSelected
                    ? '1px solid rgba(56, 189, 248, 0.85)'
                    : isToday
                      ? '1px solid rgba(56, 189, 248, 0.45)'
                      : showEventTitles
                        ? '1px solid rgba(255,255,255,0.06)'
                        : '1px solid transparent',
                  background: isToday
                    ? 'rgba(56, 189, 248, 0.22)'
                    : isSelected
                      ? 'rgba(255, 255, 255, 0.09)'
                      : showEventTitles
                        ? 'rgba(15,23,42,0.45)'
                        : 'transparent',
                  color: !cell.inMonth
                    ? 'rgba(148, 163, 184, 0.34)'
                    : isToday
                      ? '#ffffff'
                      : dow === 0
                        ? '#fda4af'
                        : dow === 6
                          ? '#93c5fd'
                          : '#e2e8f0',
                  fontSize: showEventTitles ? 11 : compact ? 9.5 : 11,
                  fontWeight: isToday || isSelected ? 800 : 600,
                  cursor: 'pointer',
                  minHeight: 0,
                  overflow: 'hidden',
                  textAlign: showEventTitles ? 'left' : 'center'
                }}
              >
                <span style={{ lineHeight: 1.05 }}>{cell.date.getDate()}</span>
                {showEventTitles ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minHeight: 0, overflow: 'hidden' }}>
                    {dayEvs.slice(0, effH >= 440 ? 3 : 2).map((ev) => (
                      <div
                        key={ev.id}
                        style={{
                          fontSize: 9,
                          fontWeight: 700,
                          padding: '1px 3px',
                          borderRadius: 4,
                          background: `${ev.color || '#38bdf8'}2c`,
                          borderLeft: `2px solid ${ev.color || '#38bdf8'}`,
                          color: '#f8fafc',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          lineHeight: 1.2
                        }}
                      >
                        {ev.title}
                      </div>
                    ))}
                    {dayEvs.length > (effH >= 440 ? 3 : 2) && (
                      <span style={{ fontSize: 8, color: 'var(--text-muted)', lineHeight: 1 }}>
                        +{dayEvs.length - (effH >= 440 ? 3 : 2)}
                      </span>
                    )}
                  </div>
                ) : (
                  dayEvs.length > 0 && (
                    <div style={{ display: 'flex', gap: 2, justifyContent: 'center', maxWidth: '100%' }}>
                      {dayEvs.slice(0, compact ? 2 : 3).map((ev) => (
                        <span
                          key={ev.id}
                          style={{
                            width: compact ? 3 : 4,
                            height: compact ? 3 : 4,
                            borderRadius: 999,
                            background: ev.color || '#38bdf8',
                            flexShrink: 0
                          }}
                        />
                      ))}
                    </div>
                  )
                )}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  // =========================================================================
  // VARIANT: MONTH (Compact dots when small, full event title chips when large!)
  // =========================================================================
  if (activeVariant === 'month') {
    const selParts = selectedDayKey.split('-').map(Number);
    const selLabel = selectedDayKey === todayKey ? '今日' : `${selParts[1]}/${selParts[2]}`;
    const showTitlesInCells = effW >= 480 && effH >= 340;
    const showBottomStrip = !showTitlesInCells && effH >= 240;

    return (
      <section className="card" style={cardPadStyle}>
        {renderHeader()}
        {renderMonthGrid({ compact: effH < 245 || effW < 250, showEventTitles: showTitlesInCells })}
        {showBottomStrip && (
          <div
            style={{
              marginTop: 5,
              paddingTop: 5,
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
              maxHeight: effH >= 340 ? 104 : 58,
              overflowY: 'auto'
            }}
          >
            {selectedDayEvents.length === 0 ? (
              <div style={{ fontSize: 10, color: 'var(--text-muted)', textAlign: 'center' }}>
                {selLabel}の予定はありません
              </div>
            ) : (
              selectedDayEvents.slice(0, 4).map((ev) => (
                <button
                  key={ev.id}
                  onClick={() => onNavigate('calendar')}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '3px 6px',
                    borderRadius: 7,
                    background: 'var(--bg-card-inner)',
                    border: 'none',
                    textAlign: 'left',
                    minWidth: 0
                  }}
                >
                  <span style={{ width: 6, height: 6, borderRadius: 999, background: ev.color || '#38bdf8', flexShrink: 0 }} />
                  <span style={{ fontSize: 10, color: 'var(--text-secondary)', fontWeight: 700, flexShrink: 0 }}>
                    {formatStartOnly(ev)}
                  </span>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#f8fafc', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                    {ev.title}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </section>
    );
  }

  // =========================================================================
  // VARIANT: SPLIT (Side-by-side when wide, vertical when tall, compact when 2×2!)
  // =========================================================================
  if (activeVariant === 'split') {
    const canSideBySide = effW >= 320;
    const canStackVertical = !canSideBySide && effH >= 265;
    const selDateObj = new Date(
      Number(selectedDayKey.slice(0, 4)),
      Number(selectedDayKey.slice(5, 7)) - 1,
      Number(selectedDayKey.slice(8, 10))
    );
    const selHeading =
      selectedDayKey === todayKey
        ? `今日（${selDateObj.getMonth() + 1}/${selDateObj.getDate()}）`
        : `${selDateObj.getMonth() + 1}月${selDateObj.getDate()}日（${WEEKDAYS[selDateObj.getDay()]}）`;

    if (!canSideBySide && !canStackVertical) {
      // Very small 2×2 box: gracefully render compact month grid without crushing into slivers
      return (
        <section className="card" style={cardPadStyle}>
          {renderHeader()}
          {renderMonthGrid({ compact: true, showEventTitles: false })}
        </section>
      );
    }

    return (
      <section className="card" style={cardPadStyle}>
        {renderHeader()}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'grid',
            gridTemplateColumns: canSideBySide
              ? effW >= 540
                ? 'minmax(200px, 1fr) minmax(0, 1.2fr)'
                : 'minmax(155px, 1.02fr) minmax(0, 1fr)'
              : '1fr',
            gridTemplateRows: canSideBySide ? '1fr' : 'minmax(135px, 1.05fr) minmax(0, 1fr)',
            gap: isLarge ? 14 : 9
          }}
        >
          {renderMonthGrid({ compact: effH < 245 || effW < 420, showEventTitles: false })}

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
              minHeight: 0,
              minWidth: 0,
              borderLeft: canSideBySide ? '1px solid var(--border-subtle)' : 'none',
              borderTop: !canSideBySide ? '1px solid var(--border-subtle)' : 'none',
              paddingLeft: canSideBySide ? (isLarge ? 12 : 9) : 0,
              paddingTop: !canSideBySide ? 6 : 0
            }}
          >
            <div style={{ fontSize: isLarge ? 13 : 11, fontWeight: 800, color: '#93c5fd', flexShrink: 0 }}>
              {selHeading}
            </div>
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 5 }}>
              {selectedDayEvents.length === 0 ? (
                <div style={{ fontSize: 11, color: 'var(--text-muted)', paddingTop: 6 }}>
                  予定はありません
                </div>
              ) : (
                selectedDayEvents.map((ev) => (
                  <button
                    key={ev.id}
                    onClick={() => onNavigate('calendar')}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      padding: isLarge ? '8px 10px' : '5px 7px',
                      borderRadius: 9,
                      background: 'var(--bg-card-inner)',
                      border: '1px solid var(--border-subtle)',
                      textAlign: 'left',
                      minWidth: 0
                    }}
                  >
                    <div style={{ width: 3, alignSelf: 'stretch', borderRadius: 999, background: ev.color || '#38bdf8', flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: isLarge ? 13 : 11, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {ev.title}
                      </div>
                      <div style={{ fontSize: isLarge ? 11 : 10, color: 'var(--text-muted)', marginTop: 1, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <span>{formatTimeRange(ev)}</span>
                        {isLarge && ev.location && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                            <MapPin size={9} />
                            {ev.location}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  // =========================================================================
  // VARIANT: NEXT (Horizontal split when wide & short; scaled hero at all sizes)
  // =========================================================================
  if (activeVariant === 'next') {
    const cd = nextEvent ? formatCountdown(nextEvent, nowMs) : null;
    const isLive = cd === '進行中';
    const isWideShortNext = effW >= 410 && effH < 250;
    const showFollowUps = isWideShortNext || effH >= 225;
    const followUps = upcoming.slice(1, isLarge ? 5 : effH >= 290 ? 3 : 2);

    const heroCard = nextEvent && (
      <button
        onClick={() => onNavigate('calendar')}
        style={{
          flex: 1,
          minHeight: 0,
          padding: isTight ? '8px 10px' : isLarge ? '16px 18px' : '11px 13px',
          borderRadius: 13,
          background: isLive ? 'rgba(16, 185, 129, 0.1)' : 'var(--bg-card-inner)',
          border: `1px solid ${isLive ? 'rgba(16, 185, 129, 0.4)' : 'var(--border-subtle)'}`,
          textAlign: 'left',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: isTight ? 4 : 6,
          minWidth: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <span style={{ fontSize: isLarge ? 12 : 10, fontWeight: 700, color: '#cbd5e1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {formatDayBadge(nextEvent.startUtc, now)}
            {effW >= 240 ? ` · ${nextEvent.calendarName}` : ''}
          </span>
          {cd && (
            <span
              style={{
                fontSize: isLarge ? 12 : 10,
                fontWeight: 900,
                padding: '2px 8px',
                borderRadius: 999,
                background: isLive ? 'rgba(52,211,153,0.28)' : 'rgba(56,189,248,0.26)',
                color: isLive ? '#6ee7b7' : '#e0f2fe',
                flexShrink: 0
              }}
            >
              {cd}
            </span>
          )}
        </div>

        <div
          style={{
            fontSize: isLarge ? 24 : effW >= 300 ? 18 : 14,
            fontWeight: 900,
            color: '#ffffff',
            lineHeight: 1.25,
            display: '-webkit-box',
            WebkitLineClamp: isTight ? 2 : 3,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden'
          }}
        >
          {nextEvent.title}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: isLarge ? 13 : 11, color: '#cbd5e1', flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700 }}>
            <Clock size={isLarge ? 13 : 11} />
            {formatTimeRange(nextEvent)}
          </span>
          {nextEvent.location && effW >= 230 && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              <MapPin size={11} />
              {nextEvent.location}
            </span>
          )}
        </div>
      </button>
    );

    return (
      <section className="card" style={cardPadStyle}>
        {renderHeader('次の予定')}
        {calendar.feedCount === 0 && !calendar.googleConnected ? (
          renderEmptyUnlinked()
        ) : !nextEvent ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
            直近30日間の予定はありません
          </div>
        ) : (
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              flexDirection: isWideShortNext ? 'row' : 'column',
              gap: 8
            }}
          >
            {heroCard}

            {showFollowUps && followUps.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  flex: isWideShortNext ? '0 0 42%' : '0 0 auto',
                  justifyContent: isWideShortNext ? 'center' : 'flex-start',
                  minWidth: 0
                }}
              >
                {followUps.map((ev) => (
                  <button
                    key={ev.id}
                    onClick={() => onNavigate('calendar')}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      padding: isLarge ? '6px 10px' : '4px 8px',
                      borderRadius: 8,
                      background: 'var(--bg-card-inner)',
                      border: '1px solid var(--border-subtle)',
                      textAlign: 'left',
                      minWidth: 0
                    }}
                  >
                    <span style={{ width: 6, height: 6, borderRadius: 999, background: ev.color || '#38bdf8', flexShrink: 0 }} />
                    <span style={{ fontSize: 10, color: 'var(--text-secondary)', fontWeight: 700, flexShrink: 0 }}>
                      {formatDayBadge(ev.startUtc, now)} {formatStartOnly(ev)}
                    </span>
                    <span style={{ fontSize: 11, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                      {ev.title}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    );
  }

  // =========================================================================
  // VARIANT: AGENDA (1-col when standard, 2-col responsive grid when wide >= 520px!)
  // =========================================================================
  const twoColAgenda = effW >= 520;
  const maxRows = twoColAgenda ? (effH >= 320 ? 12 : 6) : effH >= 340 ? 9 : effH >= 225 ? 5 : 3;
  const shown = upcoming.slice(0, maxRows);

  return (
    <section className="card" style={cardPadStyle}>
      {renderHeader()}

      {calendar.feedCount === 0 && !calendar.googleConnected ? (
        renderEmptyUnlinked()
      ) : shown.length === 0 ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
          直近30日間の予定はありません
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            display: 'grid',
            gridTemplateColumns: twoColAgenda ? 'repeat(2, minmax(0, 1fr))' : '1fr',
            alignContent: 'start',
            gap: isTight ? 4 : 6
          }}
        >
          {shown.map((ev, idx) => {
            const cd = idx === 0 ? formatCountdown(ev, nowMs) : null;
            const isLive = cd === '進行中';
            return (
              <button
                key={ev.id}
                onClick={() => onNavigate('calendar')}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: isTight ? 6 : 8,
                  padding: isTight ? '5px 7px' : isLarge ? '9px 11px' : '7px 9px',
                  borderRadius: 10,
                  background: isLive ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-card-inner)',
                  border: isLive ? '1px solid rgba(52, 211, 153, 0.45)' : '1px solid var(--border-subtle)',
                  textAlign: 'left',
                  minWidth: 0
                }}
              >
                <div style={{ width: 4, alignSelf: 'stretch', borderRadius: 999, background: ev.color || '#38bdf8', flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                    <span
                      style={{
                        fontSize: isLarge ? 13 : isTight ? 11 : 12,
                        fontWeight: 700,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        flex: 1
                      }}
                    >
                      {ev.title}
                    </span>
                    {cd && effW >= 210 && (
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 800,
                          padding: '1px 6px',
                          borderRadius: 999,
                          background: isLive ? 'rgba(52, 211, 153, 0.22)' : 'rgba(56, 189, 248, 0.18)',
                          color: isLive ? '#6ee7b7' : '#7dd3fc',
                          flexShrink: 0
                        }}
                      >
                        {cd}
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      fontSize: 10,
                      color: 'var(--text-muted)',
                      marginTop: 2,
                      overflow: 'hidden'
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
                      <Clock size={10} />
                      {formatDayBadge(ev.startUtc, now)} {isNarrow ? formatStartOnly(ev) : formatTimeRange(ev)}
                    </span>
                    {ev.location && !isNarrow && (
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 2,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        <MapPin size={9} style={{ flexShrink: 0 }} />
                        {ev.location}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};
