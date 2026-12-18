import React, { useState } from 'react';
import { Layers, Play, Plus, Trash2 } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import type { AudioPreset, AudioSnapshot, ToastItem } from '../types/protocol';

interface PresetsPageProps {
  presets: AudioPreset[];
  audio: AudioSnapshot;
  onApplyPreset: (id: string) => void;
  onToast: (kind: ToastItem['kind'], message: string) => void;
}

export const PresetsPage: React.FC<PresetsPageProps> = ({ presets, audio, onApplyPreset, onToast }) => {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  const handleCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onToast('warning', 'プリセット名を入力してください');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/presets/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() })
      });
      if (res.ok) {
        setName('');
        onToast('success', '現在のオーディオ状態をプリセットに保存しました');
      } else {
        onToast('error', 'プリセット保存に失敗しました');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (res.ok) onToast('info', 'プリセットを削除しました');
  };

  const resolveDeviceName = (id: string | null) => {
    if (!id) return '変更なし';
    return audio.outputDevices.find((d) => d.id === id)?.displayName ?? '出力デバイス';
  };

  return (
    <div style={{ width: '100%', maxWidth: 1120, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16, paddingBottom: 20 }}>
      <form className="card" onSubmit={handleCapture}>
        <div className="card-header">
          <div className="card-title">
            <Plus size={16} color="var(--text-secondary)" />
            <span>現在の音量バランスをプリセットとして保存</span>
          </div>
        </div>
        <p style={{ margin: '0 0 12px', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          既定のスピーカー、各デバイスの音量・ミュート、マイク音量・ミュート、各アプリの音量・出力先ルーティングをまとめて記憶します。
        </p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            id="preset-name-input"
            name="preset-name"
            className="text-input"
            style={{ flex: 1, minWidth: 180, height: 44 }}
            placeholder="例: ゲーム用 / 配信・通話 / 作業BGM"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" style={{ height: 44, padding: '0 18px', flexShrink: 0 }} disabled={saving}>
            <Layers size={15} />
            <span>保存</span>
          </button>
        </div>
      </form>

      <div className="card" style={{ gap: 12 }}>
        <div className="card-header">
          <div className="card-title">
            <Layers size={16} color="var(--text-secondary)" />
            <span>保存済みプリセット</span>
            <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{presets.length}</span>
          </div>
        </div>

        {presets.length === 0 ? (
          <div style={{ padding: '24px 0' }}>
            <EmptyState
              icon={<Layers size={34} />}
              text="現在の音量バランスをプリセットとして保存すると、オーディオ画面からワンタップで呼び出せます。"
            />
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
            {presets.map((p) => (
              <div
                key={p.id}
                style={{
                  padding: 14,
                  borderRadius: 14,
                  background: 'var(--bg-card-inner)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 15, fontWeight: 700 }}>{p.name}</span>
                  <button
                    className="ghost-btn ghost-btn-icon danger"
                    style={{ height: 28, width: 28, padding: 0 }}
                    onClick={() => void handleDelete(p.id)}
                    title="削除"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <span>既定出力: {resolveDeviceName(p.defaultOutputDeviceId)}</span>
                  <span style={{ fontFamily: 'var(--font-mono)' }}>
                    マイク: {p.micVolume !== null ? `${p.micVolume}% (${p.micMuted ? 'ミュート' : 'オン'})` : '変更なし'}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)' }}>記憶アプリ数: {p.appRules.length} 件</span>
                </div>

                <button className="btn btn-primary" style={{ height: 42, fontSize: 13 }} onClick={() => onApplyPreset(p.id)}>
                  <Play size={13} />
                  <span>このプリセットを適用</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
