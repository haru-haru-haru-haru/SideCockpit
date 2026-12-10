import React, { useState } from 'react';
import {
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Pin,
  Radio,
  Settings,
  ShieldAlert,
  User,
  Video,
  Volume2,
  VolumeX,
  Wifi
} from 'lucide-react';
import type { DiscordClientState, DiscordSnapshot, DiscordVoiceMember, FavoriteVoiceChannel } from '../types/protocol';
import { EmptyState } from './EmptyState';

interface DiscordDualStripProps {
  discord: DiscordSnapshot;
  favoriteChannels: FavoriteVoiceChannel[];
  gridW?: number;
  gridH?: number;
  pxW?: number;
  pxH?: number;
  onAction: (variant: 'normal' | 'ptb', action: 'mute' | 'deafen' | 'stream') => void;
  onUserVoice: (variant: 'normal' | 'ptb', userId: string, volume?: number, localMute?: boolean) => void;
  onJoinVc: (variant: 'normal' | 'ptb', channelId: string) => void;
  onLeaveVc: (variant: 'normal' | 'ptb') => void;
  onAddFavoriteVc: (fav: Omit<FavoriteVoiceChannel, 'id'>) => void;
  onOpenSettings?: () => void;
}

function getPingColor(ms: number | null): string {
  if (ms === null) return '#94a3b8';
  if (ms < 60) return '#34d399';
  if (ms < 130) return '#fbbf24';
  return '#f87171';
}

export const DiscordDualStrip: React.FC<DiscordDualStripProps> = ({
  discord,
  favoriteChannels,
  gridW = 8,
  gridH = 2,
  pxW = 0,
  pxH = 0,
  onAction,
  onUserVoice,
  onJoinVc,
  onLeaveVc,
  onAddFavoriteVc,
  onOpenSettings
}) => {
  const [selectedMemberKey, setSelectedMemberKey] = useState<string | null>(null);

  const effW = pxW > 0 ? pxW : gridW * 95;
  const effH = pxH > 0 ? pxH : gridH * 105;
  const showPtb = discord.ptbEnabled !== false;

  const isOneRow = gridH <= 1 || effH < 125;
  const verticalStack = showPtb && !isOneRow && effW < 460 && effH >= 200;
  const cardW = !showPtb || verticalStack ? effW : (effW - 6) / 2;
  const cardH = showPtb && verticalStack ? (effH - 6) / 2 : effH;
  const isNarrowCard = cardW < 220;
  const isUltraNarrowCard = cardW < 170;
  const isShortCard = cardH < 155;
  const expandedMembers = cardH >= 210;

  if (isOneRow) {
    const stackedOneRow = effW < 500;
    const miniBtnH = stackedOneRow ? 24 : 30;
    const miniBtnW = stackedOneRow ? 26 : 32;
    const renderMiniBar = (client: DiscordClientState) => {
      const mutedKnown = client.muted !== null;
      const deafKnown = client.deafened !== null;
      const shortTag = client.variant === 'ptb' ? 'PTB' : '通常';
      return (
        <div
          key={client.variant}
          className={`dc-dual-card ${client.inVoiceChannel ? 'in-vc' : ''} ${!client.running ? 'offline' : ''}`}
          style={{
            height: '100%',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: stackedOneRow ? '2px 6px' : '5px 8px',
            gap: 5
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, flex: 1 }}>
            <span
              className={`dot ${client.inVoiceChannel ? 'dot-green' : ''}`}
              style={!client.inVoiceChannel ? { background: client.running ? 'var(--accent-primary)' : 'var(--text-muted)' } : undefined}
            />
            <span className="dc-variant-tag">{shortTag}</span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: client.inVoiceChannel ? 'var(--text-primary)' : 'var(--text-muted)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {client.inVoiceChannel ? `${client.channelName ?? 'VC'} (${client.memberCount})` : client.running ? '未参加' : 'オフライン'}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexShrink: 0 }}>
            <button
              className={`dc-act-btn icon-only ${mutedKnown ? (client.muted ? 'state-muted' : 'state-live') : ''}`}
              style={{ height: miniBtnH, width: miniBtnW, flexBasis: miniBtnW }}
              onClick={() => onAction(client.variant, 'mute')}
              title={`${client.label} ミュート切替`}
            >
              {client.muted ? <MicOff size={12} /> : <Mic size={12} />}
            </button>
            <button
              className={`dc-act-btn icon-only ${deafKnown ? (client.deafened ? 'state-muted' : 'state-live') : ''}`}
              style={{ height: miniBtnH, width: miniBtnW, flexBasis: miniBtnW }}
              onClick={() => onAction(client.variant, 'deafen')}
              title={`${client.label} スピーカー切替`}
            >
              {client.deafened ? <HeadphoneOff size={12} /> : <Headphones size={12} />}
            </button>
            <button
              className={`dc-act-btn icon-only ${client.localStreaming ? 'state-muted' : ''}`}
              style={{ height: miniBtnH, width: miniBtnW, flexBasis: miniBtnW }}
              onClick={() => onAction(client.variant, 'stream')}
              title={`${client.label} 画面共有`}
            >
              <MonitorUp size={12} />
            </button>
            {client.inVoiceChannel && client.rpcAuthorized && (
              <button
                className="dc-mini-icon-btn leave"
                style={{ height: miniBtnH, width: miniBtnW }}
                onClick={() => onLeaveVc(client.variant)}
                title={`${client.label} VC切断`}
              >
                <PhoneOff size={11} />
              </button>
            )}
          </div>
        </div>
      );
    };

    return (
      <div
        className="dc-dual-grid"
        style={{
          height: '100%',
          gridTemplateColumns: !showPtb || stackedOneRow ? '1fr' : '1fr 1fr',
          gridTemplateRows: showPtb && stackedOneRow ? '1fr 1fr' : '1fr',
          gap: stackedOneRow ? 4 : 6
        }}
      >
        {renderMiniBar(discord.normal)}
        {showPtb && renderMiniBar(discord.ptb)}
      </div>
    );
  }

  const renderMemberBadges = (m: DiscordVoiceMember) => (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
      {m.streaming && (
        <span className="dc-live-pill" title="画面共有（配信中）">
          <Radio size={9} />
          LIVE
        </span>
      )}
      {m.cameraOn && (
        <span className="dc-cam-pill" title="カメラON">
          <Video size={10} />
        </span>
      )}
      {m.serverMuted && (
        <span className="dc-srv-mute-pill" title="サーバーミュート中">
          <ShieldAlert size={10} />
        </span>
      )}
      {m.localMuted && (
        <span title="あなたが個別ミュート中">
          <VolumeX size={11} color="#fb923c" />
        </span>
      )}
      {m.muted && !m.serverMuted && <MicOff size={11} color="#f87171" />}
      {m.deafened && <HeadphoneOff size={11} color="#f87171" />}
    </div>
  );

  const renderCard = (client: DiscordClientState) => {
    const isPtb = client.variant === 'ptb';
    const shortTitle = isNarrowCard ? (isPtb ? 'PTB' : '通常') : (isPtb ? 'Discord PTB' : 'Discord');
    const mutedKnown = client.muted !== null;
    const deafKnown = client.deafened !== null;
    const members = client.members ?? [];
    const isFav = Boolean(
      client.channelId &&
        favoriteChannels.some(
          (f) => f.channelId === client.channelId && f.preferredVariant === client.variant
        )
    );
    // Show ALL favorite VCs (deduplicated by channelId, prioritizing this variant's favorites first)
    const orderedFavs = [
      ...favoriteChannels.filter((f) => f.preferredVariant === client.variant),
      ...favoriteChannels.filter((f) => f.preferredVariant !== client.variant)
    ].filter((fav, idx, arr) => arr.findIndex((x) => x.channelId === fav.channelId) === idx);

    return (
      <div
        key={client.variant}
        className={`dc-dual-card ${client.inVoiceChannel ? 'in-vc' : ''} ${!client.running ? 'offline' : ''}`}
        style={{ height: '100%', padding: isShortCard || isNarrowCard ? '6px 7px' : undefined, gap: isShortCard ? 4 : undefined }}
      >
        {/* Prominent High-Readability VC Banner */}
        <div
          className={`dc-vc-banner ${client.inVoiceChannel ? 'active' : ''}`}
          style={isShortCard || isNarrowCard ? { padding: '4px 6px' } : undefined}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
              <span
                className={`dot ${client.inVoiceChannel ? 'dot-green' : ''}`}
                style={!client.inVoiceChannel ? { background: client.running ? 'var(--accent-primary)' : 'var(--text-muted)' } : undefined}
              />
              <span className="dc-variant-tag">{shortTitle}</span>
              {client.inVoiceChannel ? (
                <span className="dc-vc-title-main" title={client.channelName ?? ''} style={isNarrowCard ? { fontSize: 11 } : undefined}>
                  {!isNarrowCard && <Volume2 size={12} style={{ flexShrink: 0 }} />}
                  <span>{client.channelName ?? 'VC接続中'}</span>
                </span>
              ) : (
                <span style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {client.running ? 'VC未参加' : '未起動'}
                </span>
              )}
            </div>

            {client.inVoiceChannel && cardH >= 135 && (
              <div className="dc-vc-meta-row">
                {client.guildName && !isUltraNarrowCard && (
                  <span className="dc-vc-guild-label" title={client.guildName}>
                    {client.guildName}
                  </span>
                )}
                {client.memberCount > 0 && <span className="dc-meta-chip">{client.memberCount}人</span>}
                {client.pingMs !== null && !isUltraNarrowCard && (
                  <span className="dc-meta-chip" style={{ color: getPingColor(client.pingMs) }}>
                    <Wifi size={9} />
                    {client.pingMs}ms{client.region && !isNarrowCard ? ` ${client.region}` : ''}
                  </span>
                )}
              </div>
            )}
          </div>

          {client.inVoiceChannel && client.rpcAuthorized && client.channelId && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
              <button
                className={`dc-mini-icon-btn ${isFav ? 'pinned' : ''}`}
                title="このVCをピン留め"
                aria-label="VCをピン留め"
                onClick={() =>
                  onAddFavoriteVc({
                    channelId: client.channelId!,
                    channelName: client.channelName ?? 'VC',
                    guildName: client.guildName ?? '',
                    preferredVariant: client.variant
                  })
                }
              >
                <Pin size={12} />
              </button>
              <button
                className="dc-mini-icon-btn leave"
                title={`${client.label} のVCから切断`}
                aria-label="VC切断"
                onClick={() => onLeaveVc(client.variant)}
              >
                <PhoneOff size={12} />
              </button>
            </div>
          )}
        </div>

        {/* VC Participants Area */}
        <div className="dc-members-area">
          {client.inVoiceChannel && members.length > 0 ? (
            expandedMembers ? (
              <div className="dc-member-list">
                {members.map((m) => {
                  const key = `${client.variant}:${m.userId}`;
                  const isOpen = selectedMemberKey === key;
                  return (
                    <div key={m.userId} className={`dc-member-block ${m.speaking ? 'speaking' : ''}`}>
                      <button
                        className="dc-member-row-btn"
                        onClick={() => !m.isSelf && setSelectedMemberKey(isOpen ? null : key)}
                        style={{ cursor: m.isSelf ? 'default' : 'pointer' }}
                      >
                        <div className={`dc-member-avatar ${m.speaking ? 'speaking' : ''}`}>
                          {m.avatarUrl ? <img src={m.avatarUrl} alt="" /> : <User size={12} color="#94a3b8" />}
                        </div>
                        <span className="dc-member-name">
                          {m.displayName}
                          {m.isSelf && <span style={{ fontSize: 10, color: 'var(--text-muted)', marginLeft: 4 }}>(自分)</span>}
                        </span>
                        {!m.isSelf && (
                          <span style={{ fontSize: 10, color: 'var(--text-muted)', fontVariantNumeric: 'tabular-nums' }}>
                            {m.localMuted ? '消音' : `${m.volume}%`}
                          </span>
                        )}
                        {renderMemberBadges(m)}
                      </button>

                      {isOpen && !m.isSelf && (
                        <div className="dc-member-slider-row">
                          <button
                            className={`dc-mini-icon-btn ${m.localMuted ? 'leave' : ''}`}
                            onClick={() => onUserVoice(client.variant, m.userId, undefined, !m.localMuted)}
                            title={m.localMuted ? '個別ミュート解除' : '個別ミュート'}
                          >
                            {m.localMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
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
                          <span style={{ fontSize: 11, fontWeight: 700, minWidth: 34, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                            {m.volume}%
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="dc-member-chips">
                {members.map((m) => (
                  <button
                    key={m.userId}
                    className={`dc-member-chip ${m.speaking ? 'speaking' : ''} ${m.localMuted ? 'local-muted' : ''}`}
                    title={`${m.displayName} (${m.volume}%) — タップで個別ミュート切替`}
                    onClick={() => !m.isSelf && onUserVoice(client.variant, m.userId, undefined, !m.localMuted)}
                  >
                    <div className={`dc-member-avatar sm ${m.speaking ? 'speaking' : ''}`}>
                      {m.avatarUrl ? <img src={m.avatarUrl} alt="" /> : <User size={10} color="#94a3b8" />}
                    </div>
                    <span className="dc-member-chip-name">{m.displayName}</span>
                    {renderMemberBadges(m)}
                  </button>
                ))}
              </div>
            )
          ) : client.inVoiceChannel ? (
            <EmptyState icon={<Headphones size={20} />} text="VC接続中..." compact />
          ) : client.running && !client.rpcAuthorized ? (
            <button className="dc-rpc-hint" onClick={onOpenSettings}>
              <Settings size={11} />
              <span>設定でRPC認証するとVC名・参加者を表示</span>
            </button>
          ) : !client.inVoiceChannel && orderedFavs.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, width: '100%', alignSelf: 'stretch', justifyContent: 'flex-start', flex: 1, minHeight: 0 }}>
              <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <Pin size={10} />
                <span>ピン留めVC（タップで参加）</span>
              </div>
              <div className="dc-pinned-list" style={{ overflowY: 'auto' }}>
                {orderedFavs.slice(0, 6).map((fav) => (
                  <button
                    key={fav.id}
                    className="dc-pinned-row"
                    onClick={() => onJoinVc(client.variant, fav.channelId)}
                    title={`${fav.guildName} / ${fav.channelName} へ参加`}
                  >
                    <Pin size={11} color="var(--text-muted)" style={{ flexShrink: 0 }} />
                    <span className="dc-pinned-ch">{fav.channelName}</span>
                    {fav.guildName && (
                      <span className="dc-pinned-guild">{fav.guildName}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <EmptyState
              icon={<MicOff size={20} />}
              text={!client.running ? 'Discord が起動していません' : 'VC未参加（参加中にピン留め可能）'}
              compact
            />
          )}
        </div>

        {/* Bottom Controls */}
        <div className="dc-dual-btns" style={isNarrowCard ? { gap: 4 } : undefined}>
          <button
            className={`dc-act-btn ${mutedKnown ? (client.muted ? 'state-muted' : 'state-live') : ''}`}
            style={isShortCard || isNarrowCard ? { height: 28, padding: '0 5px', fontSize: 10 } : undefined}
            onClick={() => onAction(client.variant, 'mute')}
            title={`${client.label} マイクミュート切替`}
          >
            {client.muted ? <MicOff size={13} style={{ flexShrink: 0 }} /> : <Mic size={13} style={{ flexShrink: 0 }} />}
            {!isUltraNarrowCard && (
              <span>
                {isNarrowCard
                  ? (mutedKnown ? (client.muted ? 'ミュート' : 'ON') : 'ミュート')
                  : (mutedKnown ? (client.muted ? 'ミュート中' : 'マイクON') : 'ミュート')}
              </span>
            )}
          </button>

          <button
            className={`dc-act-btn icon-only ${deafKnown ? (client.deafened ? 'state-muted' : 'state-live') : ''}`}
            style={isShortCard || isNarrowCard ? { height: 28, flexBasis: 28, width: 28 } : undefined}
            onClick={() => onAction(client.variant, 'deafen')}
            title={`${client.label} スピーカーミュート切替`}
            aria-label={`${client.label} スピーカーミュート切替`}
          >
            {client.deafened ? <HeadphoneOff size={13} /> : <Headphones size={13} />}
          </button>

          <button
            className={`dc-act-btn icon-only ${client.localStreaming ? 'state-muted' : ''}`}
            style={isShortCard || isNarrowCard ? { height: 28, flexBasis: 28, width: 28 } : undefined}
            onClick={() => onAction(client.variant, 'stream')}
            title={
              client.localStreaming
                ? `${client.label} 画面共有中 (${client.localStreamTarget ?? ''}) — タップで停止`
                : `${client.label} 画面共有 (Go Live) 開始（優先順位順）`
            }
            aria-label={`${client.label} 画面共有切替`}
          >
            <MonitorUp size={13} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      className="dc-dual-grid"
      style={{
        height: '100%',
        gridTemplateColumns: !showPtb || verticalStack ? '1fr' : '1fr 1fr',
        gridTemplateRows: showPtb && verticalStack ? '1fr 1fr' : '1fr'
      }}
    >
      {renderCard(discord.normal)}
      {showPtb && renderCard(discord.ptb)}
    </div>
  );
};
