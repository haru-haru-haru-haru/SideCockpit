import React, { useCallback, useEffect, useState } from 'react';
import {
  AppWindow,
  Gamepad2,
  GripVertical,
  HeadphoneOff,
  Headphones,
  Layers,
  Mic,
  MicOff,
  Monitor,
  MonitorUp,
  PhoneCall,
  PhoneOff,
  Pin,
  Plus,
  Radio,
  RefreshCw,
  Settings,
  ShieldAlert,
  Trash2,
  User,
  Video,
  Volume2,
  VolumeX,
  Wifi
} from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import type {
  DiscordClientState,
  DiscordSnapshot,
  FavoriteVoiceChannel,
  PageId,
  ScreenShareTarget,
  WindowsSnapshot
} from '../types/protocol';

interface DiscordPageProps {
  discord: DiscordSnapshot;
  favoriteChannels: FavoriteVoiceChannel[];
  sharePriority: ScreenShareTarget[];
  onAction: (variant: 'normal' | 'ptb', action: 'mute' | 'deafen' | 'stream') => void;
  onShareTarget: (variant: 'normal' | 'ptb', target: ScreenShareTarget) => void;
  onSaveSharePriority: (targets: ScreenShareTarget[]) => void;
  onUserVoice: (variant: 'normal' | 'ptb', userId: string, volume?: number, localMute?: boolean) => void;
  onJoinVc: (variant: 'normal' | 'ptb', channelId: string) => void;
  onLeaveVc: (variant: 'normal' | 'ptb') => void;
  onAddFavoriteVc: (fav: Omit<FavoriteVoiceChannel, 'id'>) => void;
  onDeleteFavoriteVc: (id: string) => void;
  onTogglePtbMode?: (enablePtb: boolean) => void;
  onNavigate: (page: PageId) => void;
}

function pingColor(ms: number | null): string {
  if (ms === null) return '#94a3b8';
  if (ms < 60) return '#34d399';
  if (ms < 130) return '#fbbf24';
  return '#f87171';
}

export const DiscordPage: React.FC<DiscordPageProps> = ({
  discord,
  favoriteChannels,
  sharePriority,
  onAction,
  onShareTarget,
  onSaveSharePriority,
  onUserVoice,
  onJoinVc,
  onLeaveVc,
  onAddFavoriteVc,
  onDeleteFavoriteVc,
  onTogglePtbMode,
  onNavigate
}) => {
  const showPtb = discord.ptbEnabled !== false;
  const [winSnap, setWinSnap] = useState<WindowsSnapshot | null>(null);
  const [customAppQuery, setCustomAppQuery] = useState('');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const loadWindows = useCallback(async () => {
    try {
      const res = await fetch('/api/windows');
      if (res.ok) setWinSnap((await res.json()) as WindowsSnapshot);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadWindows();
  }, [loadWindows]);

  const reorderPriority = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= sharePriority.length || toIdx >= sharePriority.length) return;
    const next = [...sharePriority];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    onSaveSharePriority(next);
  };

  const togglePriorityEnabled = (id: string) => {
    onSaveSharePriority(
      sharePriority.map((item) => (item.id === id ? { ...item, enabled: !item.enabled } : item))
    );
  };

  const removePriority = (id: string) => {
    onSaveSharePriority(sharePriority.filter((item) => item.id !== id));
  };

  const addPriorityTarget = (item: Omit<ScreenShareTarget, 'id'>) => {
    const id = `${item.kind}-${Date.now().toString(36)}`;
    onSaveSharePriority([...sharePriority, { ...item, id }]);
  };

  const handleAddCustomApp = () => {
    const q = customAppQuery.trim();
    if (!q) return;
    addPriorityTarget({
      kind: 'app',
      label: q,
      target: q,
      enabled: true
    });
    setCustomAppQuery('');
  };

  const kindMeta = (kind: ScreenShareTarget['kind']) => {
    switch (kind) {
      case 'active_game':
        return { text: 'ゲーム', color: 'var(--accent-primary)', icon: <Gamepad2 size={13} color="var(--accent-primary)" /> };
      case 'foreground':
        return { text: '前面', color: 'var(--text-secondary)', icon: <Layers size={13} color="var(--text-secondary)" /> };
      case 'app':
        return { text: 'アプリ', color: 'var(--text-secondary)', icon: <AppWindow size={13} color="var(--text-secondary)" /> };
      default:
        return { text: 'モニター', color: 'var(--text-muted)', icon: <Monitor size={13} color="var(--text-muted)" /> };
    }
  };

  const uniqueOpenApps = React.useMemo(() => {
    if (!winSnap) return [];
    const seen = new Set<string>();
    const list: { processName: string; title: string }[] = [];
    for (const w of winSnap.windows) {
      const p = w.processName.toLowerCase();
      if (p === 'discord' || p === 'discordptb' || seen.has(p)) continue;
      seen.add(p);
      list.push({ processName: w.processName, title: w.title });
    }
    return list.slice(0, 10);
  }, [winSnap]);
  const renderInstancePanel = (client: DiscordClientState) => {
    const isFav = Boolean(
      client.channelId &&
        favoriteChannels.some(
          (f) => f.channelId === client.channelId && f.preferredVariant === client.variant
        )
    );

    return (
      <section className="card" key={client.variant} style={{ gap: 12 }}>
        {/* Instance Header + Prominent VC Banner */}
        <div className={`dc-vc-banner ${client.inVoiceChannel ? 'active' : ''}`} style={{ padding: '12px 14px' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                className={`dot ${client.inVoiceChannel ? 'dot-green' : ''}`}
                style={!client.inVoiceChannel ? { background: client.running ? 'var(--accent-primary)' : 'var(--text-muted)' } : undefined}
              />
              <span style={{ fontSize: 16, fontWeight: 700 }}>{client.label}</span>
              {client.username && (
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>({client.username})</span>
              )}
            </div>

            {client.inVoiceChannel ? (
              <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 17, fontWeight: 700, color: 'var(--text-primary)' }}>
                  <Volume2 size={17} color="var(--success)" />
                  <span>{client.channelName ?? 'ボイスチャンネル'}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--text-secondary)', flexWrap: 'wrap' }}>
                  {client.guildName && <span>{client.guildName}</span>}
                  <span>• {client.memberCount}人参加中</span>
                  {client.pingMs !== null && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 700, color: pingColor(client.pingMs) }}>
                      <Wifi size={12} />
                      {client.pingMs} ms {client.region ? `(${client.region})` : ''}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div style={{ marginTop: 6, fontSize: 13, color: 'var(--text-muted)' }}>
                {!client.running
                  ? 'Discord が起動していません'
                  : !client.rpcAuthorized
                    ? 'RPC未認証です（設定画面から1クリック認証するとVC情報・個別音量が使えます）'
                    : '現在ボイスチャンネルに参加していません'}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            {client.inVoiceChannel && client.channelId && (
              <>
                <button
                  className="btn btn-secondary"
                  style={{ height: 34, padding: '0 12px', fontSize: 12 }}
                  onClick={() =>
                    onAddFavoriteVc({
                      channelId: client.channelId!,
                      channelName: client.channelName ?? 'VC',
                      guildName: client.guildName ?? '',
                      preferredVariant: client.variant
                    })
                  }
                >
                  <Pin size={13} color={isFav ? 'var(--accent-primary)' : 'var(--text-secondary)'} />
                  <span>{isFav ? 'ピン留め済' : 'ピン留め'}</span>
                </button>
                <button
                  className="btn btn-danger"
                  style={{ height: 36, padding: '0 12px', fontSize: 12 }}
                  onClick={() => onLeaveVc(client.variant)}
                >
                  <PhoneOff size={14} />
                  <span>VC切断</span>
                </button>
              </>
            )}
            {!client.rpcAuthorized && (
              <button className="btn btn-primary" style={{ height: 36, fontSize: 12 }} onClick={() => onNavigate('settings')}>
                <Settings size={14} />
                <span>RPC認証へ</span>
              </button>
            )}
          </div>
        </div>

        {/* Quick Voice Action Bar */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: 8 }}>
          <button
            className={`dc-act-btn ${client.muted !== null ? (client.muted ? 'state-muted' : 'state-live') : ''}`}
            style={{ height: 42, fontSize: 13 }}
            onClick={() => onAction(client.variant, 'mute')}
          >
            {client.muted ? <MicOff size={16} /> : <Mic size={16} />}
            <span>{client.muted ? 'マイクミュート中' : 'マイク オン'}</span>
          </button>

          <button
            className={`dc-act-btn ${client.deafened !== null ? (client.deafened ? 'state-muted' : 'state-live') : ''}`}
            style={{ height: 42, fontSize: 13 }}
            onClick={() => onAction(client.variant, 'deafen')}
          >
            {client.deafened ? <HeadphoneOff size={16} /> : <Headphones size={16} />}
            <span>{client.deafened ? 'スピーカー消音中' : 'スピーカー オン'}</span>
          </button>

          <button
            className={`dc-act-btn ${client.localStreaming ? 'state-muted' : ''}`}
            style={{ height: 42, fontSize: 13 }}
            onClick={() => onAction(client.variant, 'stream')}
          >
            <MonitorUp size={16} />
            <span>
              {client.localStreaming
                ? `共有中 (${client.localStreamTarget ?? '停止'})`
                : '画面共有'}
            </span>
          </button>
        </div>

        {/* Full Member Volume Mixer or 1-Tap Favorite VCs when not in VC */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {!client.inVoiceChannel && client.rpcAuthorized && favoriteChannels.length > 0 ? (
            <>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <Pin size={12} />
                <span>ピン留め VC へワンタップ参加</span>
              </div>
              <div className="dc-pinned-list">
                {[
                  ...favoriteChannels.filter((f) => f.preferredVariant === client.variant),
                  ...favoriteChannels.filter((f) => f.preferredVariant !== client.variant)
                ]
                  .filter((fav, idx, arr) => arr.findIndex((x) => x.channelId === fav.channelId) === idx)
                  .map((fav) => (
                    <button
                      key={fav.id}
                      className="dc-pinned-row"
                      onClick={() => onJoinVc(client.variant, fav.channelId)}
                    >
                      <PhoneCall size={13} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                      <span className="dc-pinned-ch">{fav.channelName}</span>
                      {fav.guildName && (
                        <span className="dc-pinned-guild">{fav.guildName}</span>
                      )}
                    </button>
                  ))}
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                参加メンバー ({client.members.length}) — 個別音量 0〜200% &amp; 個別ミュート
              </div>

              {client.members.length === 0 ? (
                <EmptyState
                  icon={<Headphones size={24} />}
                  text="VCに参加すると、ここにメンバーごとの音量スライダーとステータスが表示されます。"
                  compact
                />
              ) : (
                client.members.map((m) => (
              <div
                key={m.userId}
                style={{
                  padding: '10px 12px',
                  borderRadius: 12,
                  background: m.speaking ? 'rgba(34, 197, 94, 0.12)' : 'var(--bg-card-inner)',
                  border: m.speaking ? '1px solid rgba(34, 197, 94, 0.45)' : '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <div className={`dc-member-avatar ${m.speaking ? 'speaking' : ''}`} style={{ width: 28, height: 28 }}>
                      {m.avatarUrl ? <img src={m.avatarUrl} alt="" /> : <User size={14} color="#94a3b8" />}
                    </div>
                    <span style={{ fontSize: 14, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {m.displayName}
                      {m.isSelf && <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 6 }}>(自分)</span>}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    {m.streaming && (
                      <span className="dc-live-pill">
                        <Radio size={10} />
                        LIVE
                      </span>
                    )}
                    {m.cameraOn && (
                      <span className="dc-cam-pill">
                        <Video size={11} />
                        カメラ
                      </span>
                    )}
                    {m.serverMuted && (
                      <span className="dc-srv-mute-pill">
                        <ShieldAlert size={11} />
                        鯖ミュート
                      </span>
                    )}
                    {m.muted && !m.serverMuted && <MicOff size={14} color="#f87171" />}
                    {m.deafened && <HeadphoneOff size={14} color="#f87171" />}
                  </div>
                </div>

                {!m.isSelf && (
                  <div className="dc-member-slider-row" style={{ padding: 0 }}>
                    <button
                      className={`btn ${m.localMuted ? 'btn-danger' : 'btn-secondary'}`}
                      style={{ height: 30, padding: '0 10px', fontSize: 11 }}
                      onClick={() => onUserVoice(client.variant, m.userId, undefined, !m.localMuted)}
                    >
                      {m.localMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                      <span>{m.localMuted ? 'ミュート中' : 'ミュート'}</span>
                    </button>

                    <input
                      type="range"
                      min={0}
                      max={200}
                      step={1}
                      value={m.volume}
                      onChange={(e) => onUserVoice(client.variant, m.userId, Number(e.target.value), undefined)}
                      className="dc-vol-range"
                    />

                    <span style={{ fontSize: 13, fontWeight: 800, minWidth: 42, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {m.volume}%
                    </span>
                  </div>
                )}
              </div>
            ))
              )}
            </>
          )}
        </div>
      </section>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 20 }}>
      {onTogglePtbMode && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Discord 表示モード
          </span>
          <div className="segmented">
            <button
              type="button"
              className={!showPtb ? 'active' : ''}
              onClick={() => onTogglePtbMode(false)}
            >
              通常版のみ
            </button>
            <button
              type="button"
              className={showPtb ? 'active' : ''}
              onClick={() => onTogglePtbMode(true)}
            >
              通常版 + PTB
            </button>
          </div>
        </div>
      )}

      {/* Normal / Dual Panels */}
      <div style={{ display: 'grid', gridTemplateColumns: showPtb ? 'repeat(auto-fit, minmax(420px, 1fr))' : '1fr', gap: 14 }}>
        {renderInstancePanel(discord.normal)}
        {showPtb && renderInstancePanel(discord.ptb)}
      </div>

      {/* Screen Share Priority List */}
      <section className="card" style={{ gap: 12 }}>
        <div className="card-header">
          <div className="card-title">
            <MonitorUp size={16} color="#a78bfa" />
            <span>画面共有（Go Live）の優先順位</span>
          </div>
          <button className="btn btn-secondary" style={{ height: 30, fontSize: 11, padding: '0 10px' }} onClick={() => void loadWindows()}>
            <RefreshCw size={12} />
            <span>起動中アプリ更新</span>
          </button>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          「画面共有」ボタンを押すと、<strong>上から順番に</strong>現在起動している対象を自動で選んで Discord の画面共有を開始します（すでに共有中なら自動停止）。
        </div>

        {sharePriority.length === 0 ? (
          <EmptyState icon={<MonitorUp size={24} />} text="共有対象がありません。下のボタンから追加してください。" compact />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {sharePriority.map((item, idx) => {
              const km = kindMeta(item.kind);
              const isDropTarget = dragOverIdx === idx && dragIdx !== null && dragIdx !== idx;
              return (
                <div
                  key={item.id}
                  data-dc-priority-idx={idx}
                  className="dc-dnd-row"
                  draggable
                  onDragStart={(e) => {
                    setDragIdx(idx);
                    setDragOverIdx(idx);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(idx));
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverIdx !== idx) setDragOverIdx(idx);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIdx !== null) reorderPriority(dragIdx, idx);
                    setDragIdx(null);
                    setDragOverIdx(null);
                  }}
                  onDragEnd={() => {
                    setDragIdx(null);
                    setDragOverIdx(null);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 12,
                    background: isDropTarget ? 'rgba(59, 130, 246, 0.14)' : 'var(--bg-card-inner)',
                    border: isDropTarget ? '1px solid rgba(59, 130, 246, 0.5)' : '1px solid var(--border-subtle)',
                    opacity: dragIdx === idx ? 0.45 : item.enabled ? 1 : 0.45,
                    transition: 'background 0.15s ease, border-color 0.15s ease'
                  }}
                >
                  <button
                    type="button"
                    aria-label="ドラッグして並び替え"
                    title="ドラッグして優先順位を並び替え"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: 24,
                      height: 28,
                      color: 'var(--text-muted)',
                      cursor: 'grab',
                      flexShrink: 0,
                      touchAction: 'none'
                    }}
                    onPointerDown={(e) => {
                      if (e.pointerType === 'mouse') return; // mouse uses native HTML5 draggable cleanly
                      e.preventDefault();
                      const startIdx = idx;
                      setDragIdx(startIdx);
                      setDragOverIdx(startIdx);
                      const onMove = (ev: PointerEvent) => {
                        const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-dc-priority-idx]');
                        const targetStr = el?.getAttribute('data-dc-priority-idx');
                        if (targetStr !== null && targetStr !== undefined) {
                          setDragOverIdx(Number(targetStr));
                        }
                      };
                      const onUp = (ev: PointerEvent) => {
                        const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-dc-priority-idx]');
                        const targetStr = el?.getAttribute('data-dc-priority-idx');
                        const finalIdx = targetStr !== null && targetStr !== undefined ? Number(targetStr) : startIdx;
                        reorderPriority(startIdx, finalIdx);
                        setDragIdx(null);
                        setDragOverIdx(null);
                        window.removeEventListener('pointermove', onMove);
                        window.removeEventListener('pointerup', onUp);
                      };
                      window.addEventListener('pointermove', onMove);
                      window.addEventListener('pointerup', onUp);
                    }}
                  >
                    <GripVertical size={15} />
                  </button>

                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 6,
                      background: 'var(--bg-surface-2)',
                      color: 'var(--text-secondary)',
                      fontSize: 10.5,
                      fontWeight: 700,
                      fontFamily: 'var(--font-mono)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0
                    }}
                  >
                    {idx + 1}
                  </span>

                  <input
                    id={`dc-prio-${item.id}`}
                    name={`dc-prio-${item.id}`}
                    aria-label={`${item.label} を有効化`}
                    type="checkbox"
                    checked={item.enabled}
                    onChange={() => togglePriorityEnabled(item.id)}
                    style={{ width: 15, height: 15, accentColor: 'var(--accent-primary)', cursor: 'pointer', flexShrink: 0 }}
                  />

                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '2px 7px',
                      borderRadius: 999,
                      fontSize: 10,
                      fontWeight: 700,
                      background: 'rgba(255,255,255,0.06)',
                      color: km.color,
                      flexShrink: 0
                    }}
                  >
                    {km.icon}
                    {km.text}
                  </span>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.label}
                    </div>
                    {item.kind === 'app' && item.target && item.target !== item.label && (
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>検索キー: {item.target}</div>
                    )}
                  </div>

                  {/* Direct 1-tap share for this specific item */}
                  <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                    {discord.normal.inVoiceChannel && (
                      <button
                        className="btn btn-primary"
                        style={{ height: 28, padding: '0 8px', fontSize: 10 }}
                        onClick={() => onShareTarget('normal', item)}
                        title={`Discord通常版で「${item.label}」を今すぐ共有`}
                      >
                        通常で共有
                      </button>
                    )}
                    {discord.ptb.inVoiceChannel && (
                      <button
                        className="btn btn-secondary"
                        style={{ height: 28, padding: '0 8px', fontSize: 10 }}
                        onClick={() => onShareTarget('ptb', item)}
                        title={`Discord PTBで「${item.label}」を今すぐ共有`}
                      >
                        PTBで共有
                      </button>
                    )}
                  </div>

                  {/* Delete */}
                  <button
                    className="ghost-btn ghost-btn-icon danger"
                    style={{ width: 28, height: 28, flexShrink: 0 }}
                    onClick={() => removePriority(item.id)}
                    aria-label="削除"
                    title="削除"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Quick Add Bar */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4, borderTop: '1px solid var(--border-subtle)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 700 }}>クイック追加:</span>
            <button
              className="btn btn-secondary"
              style={{ height: 28, fontSize: 11, padding: '0 10px' }}
              onClick={() => addPriorityTarget({ kind: 'active_game', label: '起動中のゲーム', target: '', enabled: true })}
            >
              <Gamepad2 size={12} color="#34d399" />
              <span>+ 起動中のゲーム</span>
            </button>
            <button
              className="btn btn-secondary"
              style={{ height: 28, fontSize: 11, padding: '0 10px' }}
              onClick={() => addPriorityTarget({ kind: 'foreground', label: '前面のウィンドウ', target: '', enabled: true })}
            >
              <Layers size={12} color="#fbbf24" />
              <span>+ 前面のウィンドウ</span>
            </button>
            {(winSnap?.monitors?.length ? winSnap.monitors : [{ index: 0, label: 'メイン' }, { index: 1, label: 'サブ' }]).map((m) => {
              const cleanLabel = m.label.replace(/（/g, '・').replace(/）/g, '');
              return (
                <button
                  key={m.index}
                  className="btn btn-secondary"
                  style={{ height: 28, fontSize: 11, padding: '0 10px' }}
                  onClick={() =>
                    addPriorityTarget({
                      kind: 'screen',
                      label: `画面 ${m.index + 1}（${cleanLabel}）`,
                      target: String(m.index + 1),
                      enabled: true
                    })
                  }
                >
                  <Monitor size={12} color="#a78bfa" />
                  <span>+ 画面 {m.index + 1}（{cleanLabel}）</span>
                </button>
              );
            })}
          </div>

          {uniqueOpenApps.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 700 }}>起動中アプリから追加:</span>
              {uniqueOpenApps.map((w) => (
                <button
                  key={w.processName}
                  className="btn btn-secondary"
                  style={{ height: 26, fontSize: 11, padding: '0 9px' }}
                  onClick={() =>
                    addPriorityTarget({
                      kind: 'app',
                      label: w.processName,
                      target: w.processName,
                      enabled: true
                    })
                  }
                  title={w.title}
                >
                  <Plus size={11} />
                  <span>{w.processName}</span>
                </button>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            <input
              id="dc-custom-app"
              name="dc-custom-app"
              aria-label="画面共有するアプリ名やウィンドウ名"
              className="text-input"
              style={{ flex: 1, height: 36, fontSize: 12 }}
              value={customAppQuery}
              onChange={(e) => setCustomAppQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddCustomApp()}
              placeholder="アプリ名やウィンドウ名を追加（例: VALORANT, chrome, OBS）"
            />
            <button className="btn btn-primary" style={{ height: 36, fontSize: 12, padding: '0 14px' }} onClick={handleAddCustomApp}>
              <Plus size={14} />
              <span>追加</span>
            </button>
          </div>
        </div>
      </section>

      {/* Pinned Voice Channels (Discord Brand #5865F2 subtle accent, zero heavy solid blue fill) */}
      <section className="card">
        <div className="card-header">
          <div className="card-title">
            <Pin size={16} color="var(--discord-brand)" />
            <span>ピン留め VC（ワンタップ参加・移動）</span>
          </div>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            VC参加中に上の「ピン留め」を押すとここに保存されます
          </span>
        </div>

        {favoriteChannels.length === 0 ? (
          <EmptyState
            icon={<Pin size={26} />}
            text="ピン留めされたVCはまだありません。参加中のVC右上の「ピン留め」ボタンから登録できます。"
          />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
            {favoriteChannels
              .filter((fav, idx, arr) => arr.findIndex((x) => x.channelId === fav.channelId) === idx)
              .map((fav) => (
              <div
                key={fav.id}
                style={{
                  padding: 14,
                  borderRadius: 14,
                  background: 'var(--bg-card-inner)',
                  border: '1px solid rgba(88, 101, 242, 0.25)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Pin size={13} color="var(--discord-brand)" />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {fav.channelName}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                      {fav.guildName || 'Discord サーバー'}
                    </div>
                  </div>
                  <button
                    className="ghost-btn ghost-btn-icon danger"
                    style={{ height: 34, width: 34, padding: 0, flexShrink: 0 }}
                    onClick={() => onDeleteFavoriteVc(fav.id)}
                    aria-label="削除"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: showPtb ? '1fr 1fr' : '1fr', gap: 8 }}>
                  <button
                    className="btn btn-secondary"
                    style={{
                      height: 40,
                      fontSize: 12,
                      background: 'var(--bg-surface-2)',
                      borderColor: 'rgba(88, 101, 242, 0.35)'
                    }}
                    disabled={!discord.normal.rpcAuthorized}
                    onClick={() => onJoinVc('normal', fav.channelId)}
                  >
                    <PhoneCall size={13} color="var(--discord-brand)" />
                    <span>{showPtb ? '通常で参加' : 'このVCへ参加'}</span>
                  </button>
                  {showPtb && (
                    <button
                      className="btn btn-secondary"
                      style={{
                        height: 40,
                        fontSize: 12,
                        background: 'var(--bg-surface-2)',
                        borderColor: 'var(--border-subtle)'
                      }}
                      disabled={!discord.ptb.rpcAuthorized}
                      onClick={() => onJoinVc('ptb', fav.channelId)}
                    >
                      <PhoneCall size={13} color="var(--text-secondary)" />
                      <span>PTBで参加</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
