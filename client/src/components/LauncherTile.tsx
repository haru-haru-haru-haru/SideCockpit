import React from 'react';
import { Gamepad2, Globe, Play, ShoppingBag } from 'lucide-react';
import type { LauncherItem } from '../types/protocol';

interface LauncherTileProps {
  item: LauncherItem;
  compact?: boolean;
  size?: 'compact' | 'md' | 'lg';
  asDiv?: boolean;
  onLaunch: (id: string) => void;
}

export const LauncherTile: React.FC<LauncherTileProps> = ({
  item,
  compact = false,
  size,
  asDiv = false,
  onLaunch
}) => {
  const lower = item.title.toLowerCase();
  const resolvedSize = size ?? (compact ? 'compact' : 'md');
  const iconSize = resolvedSize === 'compact' ? 20 : resolvedSize === 'lg' ? 26 : 22;

  const renderBadge = () => {
    if (lower.includes('youtube')) {
      return (
        <div className="launcher-square-fill">
          <Play size={iconSize} fill="#EF4444" color="#EF4444" />
        </div>
      );
    }
    if (lower.includes('amazon')) {
      return (
        <div className="launcher-square-fill">
          <ShoppingBag size={iconSize} color="#F59E0B" />
        </div>
      );
    }
    if (lower === 'x' || lower.includes('twitter')) {
      return (
        <div
          className="launcher-square-fill"
          style={{
            fontSize: iconSize,
            fontWeight: 700,
            color: 'var(--text-primary)'
          }}
        >
          𝕏
        </div>
      );
    }
    if (item.type === 'steam') {
      return (
        <div className="launcher-square-fill">
          <Gamepad2 size={iconSize} color="#60A5FA" />
        </div>
      );
    }
    if (item.type === 'url') {
      return (
        <div className="launcher-square-fill">
          <Globe size={iconSize} color="#3B82F6" />
        </div>
      );
    }
    return (
      <div
        className="launcher-square-fill"
        style={{
          fontSize: resolvedSize === 'compact' ? 14 : 17,
          fontWeight: 700,
          color: 'var(--text-primary)'
        }}
      >
        {item.title.slice(0, 2).toUpperCase()}
      </div>
    );
  };

  const resolvedImgSrc =
    item.imageUrl && item.imageUrl.startsWith('/api/icons/file') && !item.imageUrl.includes('hq=2')
      ? `${item.imageUrl}${item.imageUrl.includes('?') ? '&' : '?'}hq=2`
      : item.imageUrl;

  const isBannerImg = Boolean(
    resolvedImgSrc &&
      /header\.jpg|capsule|library_hero|steamstatic\.com/i.test(resolvedImgSrc)
  );

  const sizeClass = `${resolvedSize === 'compact' ? 'is-compact' : resolvedSize === 'lg' ? 'is-lg' : ''}${isBannerImg ? ' is-banner' : ''}`;

  if (asDiv) {
    return (
      <div className={`launcher-square-tile ${sizeClass}`}>
        {resolvedImgSrc ? (
          <img src={resolvedImgSrc} alt={item.title} className={`launcher-square-img ${isBannerImg ? 'is-banner' : ''}`} />
        ) : (
          renderBadge()
        )}
      </div>
    );
  }

  return (
    <button
      className={`launcher-square-tile ${sizeClass}`}
      onClick={() => onLaunch(item.id)}
      title={item.title}
      aria-label={item.title}
    >
      {resolvedImgSrc ? (
        <img
          src={resolvedImgSrc}
          alt={item.title}
          className={`launcher-square-img ${isBannerImg ? 'is-banner' : ''}`}
        />
      ) : (
        renderBadge()
      )}
    </button>
  );
};
