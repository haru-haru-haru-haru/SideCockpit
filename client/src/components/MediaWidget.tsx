import React from 'react';
import { Disc3, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import type { MediaSnapshot } from '../types/protocol';

interface MediaWidgetProps {
  media: MediaSnapshot;
  gridW?: number;
  gridH?: number;
  pxW?: number;
  pxH?: number;
  onAction: (action: 'toggle' | 'next' | 'previous') => void;
}

export const MediaWidget: React.FC<MediaWidgetProps> = ({
  media,
  gridW = 3,
  gridH = 2,
  pxW = 0,
  pxH = 0,
  onAction
}) => {
  const effW = pxW > 0 ? pxW : gridW * 95;
  const effH = pxH > 0 ? pxH : gridH * 105;

  const isMiniRow = gridH <= 1 || effH < 125;
  const isTall = !isMiniRow && effH >= 235;
  const isWide = !isMiniRow && !isTall && effW >= 340;
  const showMiniThumb = effW >= 205;
  const showMiniSkip = effW >= 255;
  const isBigTall = isTall && effW >= 360 && effH >= 340;
  const tallArtSize = Math.max(54, Math.min(220, Math.round(Math.min(effW * 0.48, Math.max(54, effH - 165) * 0.72))));
  const tallBtnH = isBigTall ? 46 : effH < 275 ? 34 : 40;
  const tallTitleSize = isBigTall ? Math.min(22, Math.round(14 + (effW - 360) * 0.02)) : 15;
  const tallArtistSize = isBigTall ? 14 : 12;
  const wideThumbSize = effH < 145 ? 46 : 62;

  if (isMiniRow) {
    return (
      <div
        className="card"
        style={{
          height: '100%',
          padding: effW < 220 ? '6px 8px' : '8px 10px',
          flexDirection: 'row',
          alignItems: 'center',
          gap: effW < 220 ? 6 : 10
        }}
      >
        {showMiniThumb && (
          <div className="media-thumb" style={{ width: 34, height: 34, borderRadius: 8 }}>
            {media.thumbnailUrl ? (
              <img src={media.thumbnailUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Disc3 size={17} color="var(--text-muted)" />
            )}
          </div>
        )}
        <div className="media-text">
          <div className="media-title" style={{ fontSize: 12 }}>
            {media.hasSession ? media.title : 'メディア待機中'}
          </div>
          <div className="media-artist" style={{ fontSize: 10 }}>
            {media.hasSession ? media.artist || media.appName || '再生中' : 'Spotify / YouTube'}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {showMiniSkip && (
            <button className="media-ctrl-btn" style={{ width: 28, height: 28 }} onClick={() => onAction('previous')} aria-label="前へ">
              <SkipBack size={13} />
            </button>
          )}
          <button className="media-ctrl-btn primary" style={{ width: showMiniSkip ? 32 : 28, height: 28 }} onClick={() => onAction('toggle')} aria-label={media.isPlaying ? '一時停止' : '再生'}>
            {media.isPlaying ? <Pause size={14} /> : <Play size={14} />}
          </button>
          {showMiniSkip && (
            <button className="media-ctrl-btn" style={{ width: 28, height: 28 }} onClick={() => onAction('next')} aria-label="次へ">
              <SkipForward size={13} />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="card" style={{ height: '100%' }}>
      <div className="card-header" style={{ marginBottom: 8 }}>
        <div className="card-title">
          <Disc3 size={15} color="var(--text-secondary)" />
          <span>メディア</span>
        </div>
        {media.appName && (
          <span
            style={{
              fontSize: 11,
              color: 'var(--text-muted)',
              fontWeight: 600,
              minWidth: 0,
              maxWidth: '48%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
            title={media.appName}
          >
            {media.appName}
          </span>
        )}
      </div>

      {isTall ? (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: isBigTall ? 18 : 11,
            textAlign: 'center'
          }}
        >
          <div
            className="media-thumb"
            style={{
              width: tallArtSize,
              height: tallArtSize,
              borderRadius: isBigTall ? 22 : 16,
              boxShadow: '0 14px 32px rgba(0,0,0,0.48)'
            }}
          >
            {media.thumbnailUrl ? (
              <img src={media.thumbnailUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Disc3 size={Math.round(tallArtSize * 0.4)} color="var(--text-muted)" />
            )}
          </div>

          <div style={{ width: '100%', maxWidth: Math.max(240, tallArtSize + 140), minWidth: 0 }}>
            <div className="media-title" style={{ fontSize: tallTitleSize }}>
              {media.hasSession ? media.title : '再生中のメディアなし'}
            </div>
            <div className="media-artist" style={{ fontSize: tallArtistSize, marginTop: isBigTall ? 3 : 1 }}>
              {media.hasSession ? media.artist || media.album || '再生中' : 'Spotify / YouTube 等と連動'}
            </div>
            {media.hasSession && media.album && media.artist && effH >= 295 && (
              <div style={{ fontSize: isBigTall ? 12 : 11, color: 'var(--text-muted)', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {media.album}
              </div>
            )}
          </div>

          <div className="media-controls" style={{ width: '100%', maxWidth: Math.max(220, tallArtSize + 80) }}>
            <button className="media-ctrl-btn" style={{ height: tallBtnH }} onClick={() => onAction('previous')} aria-label="前のトラック">
              <SkipBack size={isBigTall ? 20 : 16} />
            </button>
            <button className="media-ctrl-btn primary" style={{ height: tallBtnH }} onClick={() => onAction('toggle')} aria-label={media.isPlaying ? '一時停止' : '再生'}>
              {media.isPlaying ? <Pause size={isBigTall ? 22 : 18} /> : <Play size={isBigTall ? 22 : 18} />}
            </button>
            <button className="media-ctrl-btn" style={{ height: tallBtnH }} onClick={() => onAction('next')} aria-label="次のトラック">
              <SkipForward size={isBigTall ? 20 : 16} />
            </button>
          </div>
        </div>
      ) : isWide ? (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="media-thumb" style={{ width: wideThumbSize, height: wideThumbSize, borderRadius: 11 }}>
            {media.thumbnailUrl ? (
              <img src={media.thumbnailUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Disc3 size={24} color="var(--text-muted)" />
            )}
          </div>
          <div className="media-text">
            <div className="media-title" style={{ fontSize: 14 }}>
              {media.hasSession ? media.title : '再生中のメディアなし'}
            </div>
            <div className="media-artist" style={{ fontSize: 12 }}>
              {media.hasSession ? media.artist || media.album || '再生中' : 'Spotify / YouTube 等と連動'}
            </div>
          </div>
          <div className="media-controls" style={{ width: effW < 410 ? 128 : 162, flexShrink: 0 }}>
            <button className="media-ctrl-btn" style={{ height: 38 }} onClick={() => onAction('previous')} aria-label="前のトラック">
              <SkipBack size={16} />
            </button>
            <button className="media-ctrl-btn primary" style={{ height: 38 }} onClick={() => onAction('toggle')} aria-label={media.isPlaying ? '一時停止' : '再生'}>
              {media.isPlaying ? <Pause size={17} /> : <Play size={17} />}
            </button>
            <button className="media-ctrl-btn" style={{ height: 38 }} onClick={() => onAction('next')} aria-label="次のトラック">
              <SkipForward size={16} />
            </button>
          </div>
        </div>
      ) : (
        <div className="media-body">
          <div className="media-info-row">
            <div className="media-thumb">
              {media.thumbnailUrl ? (
                <img src={media.thumbnailUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <Disc3 size={22} color="#64748b" />
              )}
            </div>
            <div className="media-text">
              <div className="media-title">{media.hasSession ? media.title : '再生中のメディアなし'}</div>
              <div className="media-artist">
                {media.hasSession ? media.artist || media.album || '再生中' : 'Spotify / YouTube 等と連動'}
              </div>
            </div>
          </div>

          <div className="media-controls">
            <button className="media-ctrl-btn" onClick={() => onAction('previous')} aria-label="前のトラック" title="前へ">
              <SkipBack size={16} />
            </button>
            <button className="media-ctrl-btn primary" onClick={() => onAction('toggle')} aria-label={media.isPlaying ? '一時停止' : '再生'} title={media.isPlaying ? '一時停止' : '再生'}>
              {media.isPlaying ? <Pause size={17} /> : <Play size={17} />}
            </button>
            <button className="media-ctrl-btn" onClick={() => onAction('next')} aria-label="次のトラック" title="次へ">
              <SkipForward size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
