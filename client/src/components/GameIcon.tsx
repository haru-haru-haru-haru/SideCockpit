import React, { useState } from 'react';

export type SupportedGameIconKey = 'rust' | 'valorant' | 'apex' | 'minecraft';

interface GameIconProps {
  game: SupportedGameIconKey;
  size?: number;
}

/**
 * Displays the user's locally installed game executable icon (extracted locally by the server,
 * zero redistribution of third-party assets). Falls back to an original geometric SVG emblem
 * when the game is not installed on the PC.
 */
export const GameIcon: React.FC<GameIconProps> = ({ game, size = 18 }) => {
  const [failed, setFailed] = useState(false);

  if (!failed) {
    return (
      <img
        src={`/api/gamehub/game-icons/${game}`}
        alt=""
        width={size}
        height={size}
        onError={() => setFailed(true)}
        style={{
          width: size,
          height: size,
          borderRadius: Math.max(4, Math.round(size * 0.22)),
          objectFit: 'contain',
          flexShrink: 0,
          display: 'inline-block'
        }}
      />
    );
  }

  // Original safe SVG emblems (fallback when game exe is not locally installed)
  if (game === 'rust') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
        <rect width="24" height="24" rx="6" fill="#7c2d12" />
        <circle cx="12" cy="12" r="5" fill="none" stroke="#fb923c" strokeWidth="2.4" strokeDasharray="3.2 2" />
        <circle cx="12" cy="12" r="2" fill="#fed7aa" />
      </svg>
    );
  }
  if (game === 'valorant') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
        <rect width="24" height="24" rx="6" fill="#881337" />
        <path d="M5 7l5.5 10h2.8L7.8 7H5zm14 0h-2.8l-3.2 5.8h2.8L19 7z" fill="#fda4af" />
      </svg>
    );
  }
  if (game === 'apex') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
        <rect width="24" height="24" rx="6" fill="#7f1d1d" />
        <path d="M12 4.5L5.5 18.5h3.2l3.3-7.2 3.3 7.2h3.2L12 4.5z" fill="#fca5a5" />
      </svg>
    );
  }
  // minecraft
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
      <rect width="24" height="24" rx="6" fill="#14532d" />
      <rect x="4" y="4" width="16" height="6" rx="1.5" fill="#4ade80" />
      <rect x="4" y="10" width="16" height="10" rx="1.5" fill="#92400e" />
      <rect x="7" y="10" width="3" height="3" fill="#4ade80" />
      <rect x="14" y="10" width="3" height="2" fill="#4ade80" />
    </svg>
  );
};
