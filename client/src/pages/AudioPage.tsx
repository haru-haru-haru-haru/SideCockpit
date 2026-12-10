import React, { useState } from 'react';
import { ArrowLeft, ArrowLeftRight, ArrowRight, Check, ChevronDown, Mic, MicOff, Music, SlidersHorizontal, Speaker } from 'lucide-react';
import { ContextMenu, type SleekMenuItem } from '../components/ContextMenu';
import { EmptyState } from '../components/EmptyState';
import { VerticalFader } from '../components/VerticalFader';
import type { AudioPreset, AudioSnapshot, PageId } from '../types/protocol';

interface AudioPageProps {
  audio: AudioSnapshot;
  presets: AudioPreset[];
  sessionPriorityOrder: string[];
  onNavigate: (page: PageId) => void;
  onApplyPreset: (id: string) => void;
  onSetDefaultDevice: (deviceId: string) => void;
  onSetDeviceVolume: (deviceId: string, volume: number, commit?: boolean) => void;
  onSetDeviceMute: (deviceId: string, muted: boolean) => void;
  onSetMicVolume: (volume: number, commit?: boolean) => void;
  onSetMicMute: (muted: boolean) => void;
  onSetSessionVolume: (key: string, volume: number, commit?: boolean) => void;
  onSetSessionMute: (key: string, muted: boolean) => void;
  onSetSessionOutput: (key: string, deviceId: string | null) => void;
  onHideSession: (key: string) => void;
  onSaveSessionOrder: (order: string[]) => void;
  onSaveDeviceOrder: (orderedDeviceIds: string[]) => void;
}

export const AudioPage: React.FC<AudioPageProps> = ({
  audio,
  presets,
  sessionPriorityOrder,
  onNavigate,
  onApplyPreset,
  onSetDefaultDevice,
  onSetDeviceVolume,
  onSetDeviceMute,
  onSetMicVolume,
  onSetMicMute,
  onSetSessionVolume,
  onSetSessionMute,
  onSetSessionOutput,
  onHideSession,
  onSaveSessionOrder,
  onSaveDeviceOrder
}) => {
  const [reorderDevices, setReorderDevices] = useState(false);
  const [reorderApps, setReorderApps] = useState(false);
  const [routeMenu, setRouteMenu] = useState<{
    x: number;
    y: number;
    sessionKey: string;
    currentDeviceId: string | null;
  } | null>(null);

  const visibleDevices = audio.outputDevices.filter((d) => !d.hidden);

  const moveDevice = (index: number, delta: number) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= visibleDevices.length) return;
    const visibleIds = visibleDevices.map((d) => d.id);
    const [moved] = visibleIds.splice(index, 1);
    visibleIds.splice(nextIdx, 0, moved);
    const hiddenIds = audio.outputDevices.filter((d) => d.hidden).map((d) => d.id);
    onSaveDeviceOrder([...visibleIds, ...hiddenIds]);
  };

  const moveSession = (index: number, delta: number) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= audio.sessions.length) return;
    // Build full list starting with current visible session keys, preserving any offline pinned keys at the end
    const currentKeys = audio.sessions.map((s) => s.key);
    const [moved] = currentKeys.splice(index, 1);
    currentKeys.splice(nextIdx, 0, moved);
    const currentLower = new Set(currentKeys.map((k) => k.toLowerCase()));
    const offlinePinned = sessionPriorityOrder.filter((k) => !currentLower.has(k.toLowerCase()));
    onSaveSessionOrder([...currentKeys, ...offlinePinned]);
  };

  return (
    <div className="audio-page-layout">
      {/* Presets Sub-bar */}
      <div className="preset-strip">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)', fontSize: 13, fontWeight: 700, flexShrink: 0 }}>
          <SlidersHorizontal size={14} color="var(--text-secondary)" />
          <span>プリセット</span>
        </div>

        {presets.length === 0 ? (
          <button
            onClick={() => onNavigate('presets')}
            style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'left' }}
          >
            まだありません（「<span style={{ color: 'var(--accent-primary)', textDecoration: 'underline' }}>プリセット</span>」ページで保存できます）
          </button>
        ) : (
          <>
            {presets.map((p) => (
              <button key={p.id} className="preset-chip" onClick={() => onApplyPreset(p.id)}>
                {p.name}
              </button>
            ))}
            <button
              onClick={() => onNavigate('presets')}
              style={{ fontSize: 12, color: 'var(--accent-primary)', fontWeight: 600, flexShrink: 0, padding: '4px 8px' }}
            >
              + 管理
            </button>
          </>
        )}
      </div>

      {/* Top Row: Speakers + Microphone */}
      <div className="audio-top-row">
        {/* Speakers */}
        <section className="card">
          <div className="card-header">
            <div className="card-title">
              <Speaker size={16} color="var(--text-secondary)" />
              <span>スピーカー</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {reorderDevices ? '◀ ▶ で優先順位を変更' : '名前を押すと切り替え'}
              </span>
              {visibleDevices.length > 1 && (
                <button
                  className={`reorder-toggle-btn ${reorderDevices ? 'active' : ''}`}
                  onClick={() => setReorderDevices((v) => !v)}
                >
                  <ArrowLeftRight size={12} />
                  <span>{reorderDevices ? '完了' : '並び替え'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="audio-scroll-row">
            {visibleDevices.map((dev, idx) => (
              <VerticalFader
                key={dev.id}
                className="audio-device-card"
                label={dev.displayName}
                value={dev.volume}
                muted={dev.muted}
                meterKey={`dev:${dev.id}`}
                variant="violet"
                highlighted={dev.isDefault}
                nameButton
                nameActive={dev.isDefault}
                onNameClick={() => onSetDefaultDevice(dev.id)}
                onChange={(v, commit) => onSetDeviceVolume(dev.id, v, commit)}
                onToggleMute={() => onSetDeviceMute(dev.id, !dev.muted)}
                footerExtra={
                  reorderDevices ? (
                    <div className="reorder-bar">
                      <button
                        className="reorder-step-btn"
                        disabled={idx === 0}
                        onClick={() => moveDevice(idx, -1)}
                        aria-label={`${dev.displayName} を左へ移動`}
                      >
                        <ArrowLeft size={13} />
                      </button>
                      <span className="reorder-rank">#{idx + 1}</span>
                      <button
                        className="reorder-step-btn"
                        disabled={idx === visibleDevices.length - 1}
                        onClick={() => moveDevice(idx, 1)}
                        aria-label={`${dev.displayName} を右へ移動`}
                      >
                        <ArrowRight size={13} />
                      </button>
                    </div>
                  ) : undefined
                }
              />
            ))}
            {visibleDevices.length === 0 && (
              <EmptyState icon={<Speaker size={26} />} text="有効な再生デバイスが見つかりません" />
            )}
          </div>
        </section>

        {/* Microphone (Compact paired beside output devices) */}
        <section className="card">
          <div className="card-header">
            <div className="card-title">
              <Mic size={16} color="var(--text-secondary)" />
              <span>入力（マイク）</span>
            </div>
            {audio.microphone.available && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 140 }}>
                {audio.microphone.name}
              </span>
            )}
          </div>

          <div className="mic-panel-body">
            <div style={{ width: 96, flexShrink: 0, display: 'flex' }}>
              <VerticalFader
                label="マイク"
                value={audio.microphone.volume}
                muted={audio.microphone.muted}
                meterKey="mic"
                isMic
                hideHeaderLabel
                onChange={onSetMicVolume}
                onToggleMute={() => onSetMicMute(!audio.microphone.muted)}
              />
            </div>

            <button
              className={`mic-compact-btn ${audio.microphone.muted ? 'muted' : ''}`}
              onClick={() => onSetMicMute(!audio.microphone.muted)}
              disabled={!audio.microphone.available}
            >
              {audio.microphone.muted ? <MicOff size={26} /> : <Mic size={26} color="var(--text-primary)" />}
              <div style={{ fontSize: 14, fontWeight: 700 }}>
                {!audio.microphone.available ? '未接続' : audio.microphone.muted ? 'ミュート中' : 'マイク オン'}
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                {!audio.microphone.available
                  ? 'デバイスを確認'
                  : audio.microphone.muted
                    ? 'タップで解除'
                    : 'タップでミュート'}
              </div>
            </button>
          </div>
        </section>
      </div>

      {/* Bottom Row: Per-App Mixer + Output Routing */}
      <section className="card" style={{ flex: 1.35, minHeight: 220 }}>
        <div className="card-header">
          <div className="card-title">
            <Music size={16} color="var(--text-secondary)" />
            <span>アプリ</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {reorderApps
                ? '上位アプリがホーム画面に表示されます（幅に応じて調整）'
                : !audio.routingSupported
                  ? '※ 出力先ルーティングは現在のOS環境では非対応です'
                  : '上位アプリがホーム画面に表示'}
            </span>
            {audio.sessions.length > 1 && (
              <button
                className={`reorder-toggle-btn ${reorderApps ? 'active' : ''}`}
                onClick={() => setReorderApps((v) => !v)}
              >
                <ArrowLeftRight size={12} />
                <span>{reorderApps ? '完了' : '優先順位'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="audio-scroll-row">
          {audio.sessions.map((session, idx) => (
            <VerticalFader
              key={session.key}
              className="audio-app-card"
              label={session.displayName}
              value={session.volume}
              muted={session.muted}
              meterKey={`app:${session.key}`}
              variant="violet"
              iconUrl={session.iconUrl}
              onChange={(v, commit) => onSetSessionVolume(session.key, v, commit)}
              onToggleMute={() => onSetSessionMute(session.key, !session.muted)}
              onClose={!session.isSystemSounds && !reorderApps ? () => onHideSession(session.key) : undefined}
              footerExtra={
                reorderApps ? (
                  <div className="reorder-bar">
                    <button
                      className="reorder-step-btn"
                      disabled={idx === 0}
                      onClick={() => moveSession(idx, -1)}
                      aria-label={`${session.displayName} の優先順位を上げる`}
                    >
                      <ArrowLeft size={13} />
                    </button>
                    <span className={`reorder-rank ${idx < 3 ? 'home-slot' : ''}`}>
                      {idx < 3 ? `ホーム${idx + 1}` : `#${idx + 1}`}
                    </span>
                    <button
                      className="reorder-step-btn"
                      disabled={idx === audio.sessions.length - 1}
                      onClick={() => moveSession(idx, 1)}
                      aria-label={`${session.displayName} の優先順位を下げる`}
                    >
                      <ArrowRight size={13} />
                    </button>
                  </div>
                ) : session.isSystemSounds || !session.canRouteOutput ? (
                  <div style={{ marginTop: 8, minHeight: 32, display: 'flex', alignItems: 'center', fontSize: 10.5, color: 'var(--text-muted)', textAlign: 'center' }}>
                    {session.isSystemSounds ? '出力: 固定' : '出力: 既定'}
                  </div>
                ) : (
                  <button
                    type="button"
                    className="route-link-btn"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      setRouteMenu({
                        x: rect.left,
                        y: rect.bottom + 4,
                        sessionKey: session.key,
                        currentDeviceId: session.outputDeviceId ?? null
                      });
                    }}
                    title="出力先デバイスを切り替え"
                  >
                    <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>出力:</span>
                    <span style={{ maxWidth: 68, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: session.outputDeviceId ? 'var(--accent-primary)' : 'var(--text-secondary)' }}>
                      {visibleDevices.find((d) => d.id === session.outputDeviceId)?.displayName ?? '既定'}
                    </span>
                    <ChevronDown size={11} style={{ flexShrink: 0 }} />
                  </button>
                )
              }
            />
          ))}
          {audio.sessions.length === 0 && (
            <EmptyState icon={<Music size={26} />} text="音声を再生しているアプリはまだありません" />
          )}
        </div>
      </section>

      {routeMenu && (
        <ContextMenu
          open={!!routeMenu}
          x={routeMenu.x}
          y={routeMenu.y}
          items={[
            {
              id: 'route-default',
              label: '既定のデバイス',
              icon: !routeMenu.currentDeviceId ? <Check size={13} color="var(--accent-primary)" /> : undefined,
              onSelect: () => onSetSessionOutput(routeMenu.sessionKey, null)
            },
            ...visibleDevices.map((dev): SleekMenuItem => ({
              id: `route-${dev.id}`,
              label: dev.displayName,
              icon: routeMenu.currentDeviceId === dev.id ? <Check size={13} color="var(--accent-primary)" /> : undefined,
              onSelect: () => onSetSessionOutput(routeMenu.sessionKey, dev.id)
            }))
          ]}
          onClose={() => setRouteMenu(null)}
        />
      )}
    </div>
  );
};
