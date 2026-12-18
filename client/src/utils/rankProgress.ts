export interface ApexDivisionProgress {
  tierLabel: string;
  divStart: number;
  divEnd: number;
  inDivRp: number;
  divSpan: number;
  remainingToNext: number;
  pct: number;
  fallbackIconUrl: string;
}

const APEX_TIERS: Array<{ name: string; slug: string; start: number; step: number }> = [
  { name: 'Rookie', slug: 'rookie', start: 0, step: 250 },
  { name: 'Bronze', slug: 'bronze', start: 1000, step: 500 },
  { name: 'Silver', slug: 'silver', start: 3000, step: 600 },
  { name: 'Gold', slug: 'gold', start: 5400, step: 700 },
  { name: 'Platinum', slug: 'platinum', start: 8200, step: 800 },
  { name: 'Diamond', slug: 'diamond', start: 11400, step: 900 }
];

export function computeApexDivisionProgress(rpRaw: number, apiRankLabel?: string): ApexDivisionProgress {
  const rp = Math.max(0, Math.floor(rpRaw || 0));

  // Master / Predator (15,000+ RP)
  if (rp >= 15000 || (apiRankLabel && /master|predator/i.test(apiRankLabel))) {
    const isPred = Boolean(apiRankLabel && /predator/i.test(apiRankLabel));
    return {
      tierLabel: apiRankLabel || (isPred ? 'Apex Predator' : 'Master'),
      divStart: 15000,
      divEnd: 15000,
      inDivRp: rp - 15000,
      divSpan: 1000,
      remainingToNext: 0,
      pct: 100,
      fallbackIconUrl: isPred
        ? 'https://api.mozambiquehe.re/assets/ranks/apexpredator.png'
        : 'https://api.mozambiquehe.re/assets/ranks/master.png'
    };
  }

  for (let i = APEX_TIERS.length - 1; i >= 0; i--) {
    const t = APEX_TIERS[i];
    if (rp >= t.start) {
      const divIdx = Math.min(3, Math.floor((rp - t.start) / t.step)); // 0=IV, 1=III, 2=II, 3=I
      const divNum = 4 - divIdx; // 4, 3, 2, 1
      const divStart = t.start + divIdx * t.step;
      const divEnd = divStart + t.step;
      const inDivRp = Math.max(0, rp - divStart);
      const pct = Math.max(0, Math.min(100, Math.round((inDivRp / t.step) * 100)));
      return {
        tierLabel: apiRankLabel || `${t.name} ${divNum}`,
        divStart,
        divEnd,
        inDivRp,
        divSpan: t.step,
        remainingToNext: Math.max(0, divEnd - rp),
        pct,
        fallbackIconUrl: `https://api.mozambiquehe.re/assets/ranks/${t.slug}${divNum}.png`
      };
    }
  }

  return {
    tierLabel: apiRankLabel || 'Rookie 4',
    divStart: 0,
    divEnd: 250,
    inDivRp: rp,
    divSpan: 250,
    remainingToNext: Math.max(0, 250 - rp),
    pct: Math.max(0, Math.min(100, Math.round((rp / 250) * 100))),
    fallbackIconUrl: 'https://api.mozambiquehe.re/assets/ranks/rookie4.png'
  };
}

export function computeValorantRrPercent(rrRaw: number, tier?: string): number {
  const rr = Math.max(0, Math.floor(rrRaw || 0));
  if (tier && /immortal|radiant/i.test(tier)) {
    return Math.min(100, rr >= 100 ? 100 : rr);
  }
  return Math.max(0, Math.min(100, rr));
}
