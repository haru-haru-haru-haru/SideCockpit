export const PARTY_COLOR_PRESETS = [
  { id: '#ef4444', label: 'レッド' },
  { id: '#f97316', label: 'オレンジ' },
  { id: '#eab308', label: 'イエロー' },
  { id: '#10b981', label: 'エメラルド' },
  { id: '#06b6d4', label: 'シアン' },
  { id: '#3b82f6', label: 'ブルー' },
  { id: '#8b5cf6', label: 'パープル' },
  { id: '#ec4899', label: 'ピンク' }
] as const;

export function resolvePartyColor(partyName?: string, explicitColor?: string): string {
  if (explicitColor && /^#[0-9a-fA-F]{6}$/.test(explicitColor.trim())) {
    return explicitColor.trim();
  }
  const name = (partyName ?? '').trim();
  if (!name || name === 'ソロ') return '#64748b';
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return PARTY_COLOR_PRESETS[hash % PARTY_COLOR_PRESETS.length].id;
}
