import React, { useState } from 'react';
import { Code2, Copy, Download, Layers, Plus, Save, Sparkles, Trash2, Upload, X } from 'lucide-react';
import type {
  AudioSnapshot,
  CustomActionKind,
  CustomMetricSource,
  CustomToggleTarget,
  CustomWidgetBlock,
  CustomWidgetConfig,
  DiscordSnapshot,
  MediaSnapshot,
  ObsSnapshot,
  SystemSnapshot,
  ToastItem
} from '../types/protocol';
import { CustomWidget } from './CustomWidget';

interface CustomWidgetBuilderModalProps {
  open: boolean;
  initialConfig?: CustomWidgetConfig | null;
  initialTitle?: string;
  timeText: string;
  dateText: string;
  audio: AudioSnapshot;
  system: SystemSnapshot;
  media: MediaSnapshot;
  obs: ObsSnapshot;
  discord: DiscordSnapshot;
  onSetDeviceVolume: (deviceId: string, volume: number, commit?: boolean) => void;
  onSetMicMute: (muted: boolean) => void;
  onSetSessionVolume: (key: string, volume: number, commit?: boolean) => void;
  onDiscordAction: (variant: 'normal' | 'ptb', action: 'mute' | 'deafen' | 'stream') => void;
  onMediaAction: (action: 'toggle' | 'next' | 'previous') => void;
  onToggleReplay: () => void;
  onSaveClip: () => void;
  onToggleRecord: () => void;
  onClose: () => void;
  onSaveWidget: (config: CustomWidgetConfig) => void;
  onSavedPlugin?: () => void;
  onToast: (kind: ToastItem['kind'], message: string) => void;
}

const DEFAULT_BLOCKS_CONFIG: CustomWidgetConfig = {
  mode: 'blocks',
  title: 'マイ・コックピット',
  showHeader: true,
  columns: 2,
  accentColor: '#3b82f6',
  blocks: [
    { id: 'b1', kind: 'metric', colSpan: 1, label: 'CPU', metricSource: 'cpu', metricStyle: 'bar', color: '#3b82f6' },
    { id: 'b2', kind: 'metric', colSpan: 1, label: 'GPU', metricSource: 'gpu', metricStyle: 'bar', color: '#10b981' },
    { id: 'b3', kind: 'toggle', colSpan: 1, label: 'OBS 録画', toggleTarget: 'obs-record', color: '#ef4444' },
    { id: 'b4', kind: 'action', colSpan: 1, label: 'クリップ保存', actionKind: 'obs-clip', color: '#3b82f6' }
  ]
};

const WEATHER_API_STARTER: CustomWidgetConfig = {
  mode: 'blocks',
  title: '東京の天気（外部API）',
  showHeader: true,
  columns: 2,
  accentColor: '#38bdf8',
  blocks: [
    {
      id: 'w1',
      kind: 'api-value',
      colSpan: 1,
      label: '現在の気温',
      apiUrl: 'https://api.open-meteo.com/v1/forecast?latitude=35.6895&longitude=139.6917&current=temperature_2m,wind_speed_10m',
      apiJsonPath: 'current.temperature_2m',
      apiUnit: '℃',
      apiRefreshSec: 300,
      color: '#38bdf8'
    },
    {
      id: 'w2',
      kind: 'api-value',
      colSpan: 1,
      label: '風速',
      apiUrl: 'https://api.open-meteo.com/v1/forecast?latitude=35.6895&longitude=139.6917&current=temperature_2m,wind_speed_10m',
      apiJsonPath: 'current.wind_speed_10m',
      apiUnit: 'km/h',
      apiRefreshSec: 300,
      color: '#60a5fa'
    }
  ]
};

const CODE_SDK_STARTER: CustomWidgetConfig = {
  mode: 'code',
  title: 'SDK サイバーパネル',
  showHeader: true,
  accentColor: '#3b82f6',
  code: {
    html: `<div class="wrap">
  <div class="row">
    <div class="box"><small>CPU</small><strong id="cpu">--%</strong></div>
    <div class="box"><small>GPU</small><strong id="gpu">--%</strong></div>
    <div class="box"><small>TIME</small><strong id="clk">--:--</strong></div>
  </div>
  <div class="btns">
    <button id="btn-rec">OBS 録画</button>
    <button id="btn-cmd">IP確認コマンド</button>
  </div>
</div>`,
    css: `.wrap { display:flex; flex-direction:column; gap:8px; height:100%; justify-content:center; padding:4px; }
.row { display:grid; grid-template-columns:repeat(3,1fr); gap:6px; }
.box { background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.1); border-radius:10px; padding:8px; text-align:center; }
.box small { display:block; font-size:10px; color:#94a3b8; }
.box strong { font-size:16px; font-family:monospace; color:#60a5fa; }
.btns { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
button { padding:8px; border-radius:8px; border:1px solid rgba(96,165,250,0.4); background:rgba(59,130,246,0.2); color:#fff; font-weight:700; cursor:pointer; }
button:hover { background:rgba(59,130,246,0.38); }`,
    js: `SideCockpit.onState((s) => {
  document.getElementById('cpu').textContent = Math.round(s.system.cpuPercent) + '%';
  document.getElementById('gpu').textContent = (s.system.gpuPercent ?? '--') + '%';
  document.getElementById('clk').textContent = s.clock.time;
  const rec = document.getElementById('btn-rec');
  rec.textContent = s.obs.recording ? '● 録画停止' : 'OBS 録画';
});
document.getElementById('btn-rec').onclick = () => SideCockpit.action('obs-record');
document.getElementById('btn-cmd').onclick = async () => {
  await SideCockpit.action('command', { value: "(Get-NetIPAddress -AddressFamily IPv4 | Where-Object {$_.IPAddress -like '192.168.*'} | Select-Object -First 1).IPAddress" });
};`
  }
};

function makeId(): string {
  return `b-${Math.random().toString(36).slice(2, 8)}`;
}

export const CustomWidgetBuilderModal: React.FC<CustomWidgetBuilderModalProps> = ({
  open,
  initialConfig,
  timeText,
  dateText,
  audio,
  system,
  media,
  obs,
  discord,
  onSetDeviceVolume,
  onSetMicMute,
  onSetSessionVolume,
  onDiscordAction,
  onMediaAction,
  onToggleReplay,
  onSaveClip,
  onToggleRecord,
  onClose,
  onSaveWidget,
  onSavedPlugin,
  onToast
}) => {
  const [draft, setDraft] = useState<CustomWidgetConfig>(() =>
    initialConfig ? JSON.parse(JSON.stringify(initialConfig)) : JSON.parse(JSON.stringify(DEFAULT_BLOCKS_CONFIG))
  );
  const [savingPlugin, setSavingPlugin] = useState(false);

  if (!open) return null;

  const blocks = draft.blocks ?? [];

  const updateBlock = (id: string, patch: Partial<CustomWidgetBlock>) => {
    setDraft((prev) => ({
      ...prev,
      blocks: (prev.blocks ?? []).map((b) => (b.id === id ? { ...b, ...patch } : b))
    }));
  };

  const addBlock = (kind: CustomWidgetBlock['kind']) => {
    const base: CustomWidgetBlock = { id: makeId(), kind, colSpan: 1, color: draft.accentColor || '#3b82f6' };
    if (kind === 'metric') { base.label = 'CPU'; base.metricSource = 'cpu'; base.metricStyle = 'bar'; }
    else if (kind === 'api-value') {
      base.label = '外部API';
      base.apiUrl = 'https://api.open-meteo.com/v1/forecast?latitude=35.6895&longitude=139.6917&current=temperature_2m';
      base.apiJsonPath = 'current.temperature_2m';
      base.apiUnit = '℃';
      base.apiRefreshSec = 120;
    }
    else if (kind === 'action') { base.label = 'コマンド実行'; base.actionKind = 'command'; base.actionValue = 'Write-Output "Hello SideCockpit!"'; }
    else if (kind === 'toggle') { base.label = 'OBS 録画'; base.toggleTarget = 'obs-record'; }
    else if (kind === 'slider') { base.label = 'マスター音量'; base.sliderTarget = 'master'; base.colSpan = 2; }
    else if (kind === 'text') { base.label = 'メモ'; base.textTemplate = 'CPU {{system.cpu}}% / {{clock.time}}'; base.colSpan = 2; }
    else if (kind === 'checklist') {
      base.label = '配信前チェック';
      base.colSpan = 2;
      base.items = [
        { id: makeId(), text: 'マイク音量確認', done: false },
        { id: makeId(), text: 'OBS シーン確認', done: false }
      ];
    }
    setDraft((prev) => ({ ...prev, blocks: [...(prev.blocks ?? []), base] }));
  };

  const removeBlock = (id: string) => {
    setDraft((prev) => ({ ...prev, blocks: (prev.blocks ?? []).filter((b) => b.id !== id) }));
  };

  const handleExportJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(draft, null, 2));
      onToast('success', 'ウィジェット JSON をクリップボードにコピーしました');
    } catch {
      onToast('error', 'クリップボードへのコピーに失敗しました');
    }
  };

  const handleImportJson = () => {
    const raw = window.prompt('インポートするウィジェット JSON を貼り付けてください:');
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as CustomWidgetConfig;
      if (!parsed || (parsed.mode !== 'blocks' && parsed.mode !== 'code')) {
        onToast('error', '無効なウィジェット JSON です');
        return;
      }
      setDraft(parsed);
      onToast('success', 'ウィジェット JSON を読み込みました');
    } catch {
      onToast('error', 'JSON の解析に失敗しました');
    }
  };

  const handleSaveAsPlugin = async () => {
    setSavingPlugin(true);
    try {
      const res = await fetch('/api/plugins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: draft.title || 'My Custom Widget',
          description: draft.mode === 'code' ? 'HTML/CSS/JS カスタムプラグイン' : 'ブロック合成プラグイン',
          mode: draft.mode,
          html: draft.code?.html ?? '',
          css: draft.code?.css ?? '',
          js: draft.code?.js ?? '',
          customConfig: draft,
          defaultW: 4,
          defaultH: 3
        })
      });
      const data = await res.json();
      if (data.ok) {
        onToast('success', `プラグイン「${data.plugin.name}」を data/plugins/ に保存しました`);
        onSavedPlugin?.();
      } else {
        onToast('error', data.message || 'プラグイン保存に失敗しました');
      }
    } catch {
      onToast('error', 'プラグイン保存リクエストに失敗しました');
    } finally {
      setSavingPlugin(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(1060px, 95vw)',
          maxHeight: '90vh',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          padding: 18,
          overflow: 'hidden'
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={18} color="#60a5fa" />
            <strong style={{ fontSize: 16 }}>オリジナル拡張ウィジェット ビルダー</strong>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary" style={{ height: 32, fontSize: 11.5 }} onClick={handleImportJson}>
              <Upload size={13} />
              <span>JSON読込</span>
            </button>
            <button type="button" className="btn btn-secondary" style={{ height: 32, fontSize: 11.5 }} onClick={() => void handleExportJson()}>
              <Copy size={13} />
              <span>JSON書出</span>
            </button>
            <button type="button" className="btn btn-secondary" style={{ height: 32, fontSize: 11.5 }} disabled={savingPlugin} onClick={() => void handleSaveAsPlugin()}>
              <Download size={13} />
              <span>{savingPlugin ? '保存中...' : 'プラグイン保存'}</span>
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="閉じる">
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Mode Switch & Starters */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`btn ${draft.mode === 'blocks' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ height: 34, fontSize: 12 }}
              onClick={() => setDraft((prev) => ({ ...prev, mode: 'blocks', blocks: prev.blocks ?? DEFAULT_BLOCKS_CONFIG.blocks }))}
            >
              <Layers size={14} />
              <span>ブロック合成（ノーコード）</span>
            </button>
            <button
              type="button"
              className={`btn ${draft.mode === 'code' ? 'btn-primary' : 'btn-secondary'}`}
              style={{ height: 34, fontSize: 12 }}
              onClick={() => setDraft((prev) => ({ ...prev, mode: 'code', code: prev.code ?? CODE_SDK_STARTER.code }))}
            >
              <Code2 size={14} />
              <span>HTML / CSS / JS（SDK）</span>
            </button>
          </div>

          <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 11.5, color: 'var(--text-secondary)' }}>
            <span>スターター:</span>
            <button type="button" className="btn btn-secondary" style={{ height: 28, fontSize: 11, padding: '0 8px' }} onClick={() => setDraft(JSON.parse(JSON.stringify(DEFAULT_BLOCKS_CONFIG)))}>
              配信コックピット
            </button>
            <button type="button" className="btn btn-secondary" style={{ height: 28, fontSize: 11, padding: '0 8px' }} onClick={() => setDraft(JSON.parse(JSON.stringify(WEATHER_API_STARTER)))}>
              外部API（天気）
            </button>
            <button type="button" className="btn btn-secondary" style={{ height: 28, fontSize: 11, padding: '0 8px' }} onClick={() => setDraft(JSON.parse(JSON.stringify(CODE_SDK_STARTER)))}>
              SDKコード例
            </button>
          </div>
        </div>

        {/* Main 2-column Workspace */}
        <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(0, 0.95fr)', gap: 14, overflow: 'hidden' }}>
          {/* Left: Editor */}
          <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10, paddingRight: 4 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: 8, alignItems: 'end' }}>
              <div className="field-group">
                <label className="field-label">ウィジェット名</label>
                <input
                  className="text-input"
                  style={{ height: 34, fontSize: 12.5 }}
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
              </div>
              {draft.mode === 'blocks' && (
                <div className="field-group">
                  <label className="field-label">列数</label>
                  <select
                    className="text-input"
                    style={{ height: 34, fontSize: 12 }}
                    value={draft.columns ?? 2}
                    onChange={(e) => setDraft({ ...draft, columns: Number(e.target.value) })}
                  >
                    <option value={1}>1列</option>
                    <option value={2}>2列</option>
                    <option value={3}>3列</option>
                    <option value={4}>4列</option>
                  </select>
                </div>
              )}
              <div className="field-group">
                <label className="field-label">テーマ色</label>
                <input
                  type="color"
                  value={draft.accentColor || '#3b82f6'}
                  onChange={(e) => setDraft({ ...draft, accentColor: e.target.value })}
                  style={{ width: 42, height: 34, borderRadius: 8, border: '1px solid var(--border-subtle)', background: 'transparent' }}
                />
              </div>
            </div>

            {draft.mode === 'blocks' ? (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  <button type="button" className="btn btn-secondary" style={{ height: 30, fontSize: 11.5 }} onClick={() => addBlock('metric')}><Plus size={12} /> ライブ数値</button>
                  <button type="button" className="btn btn-secondary" style={{ height: 30, fontSize: 11.5 }} onClick={() => addBlock('api-value')}><Plus size={12} /> 外部API値</button>
                  <button type="button" className="btn btn-secondary" style={{ height: 30, fontSize: 11.5 }} onClick={() => addBlock('action')}><Plus size={12} /> 実行ボタン</button>
                  <button type="button" className="btn btn-secondary" style={{ height: 30, fontSize: 11.5 }} onClick={() => addBlock('toggle')}><Plus size={12} /> 状態トグル</button>
                  <button type="button" className="btn btn-secondary" style={{ height: 30, fontSize: 11.5 }} onClick={() => addBlock('slider')}><Plus size={12} /> 音量スライダー</button>
                  <button type="button" className="btn btn-secondary" style={{ height: 30, fontSize: 11.5 }} onClick={() => addBlock('text')}><Plus size={12} /> 動的テキスト</button>
                  <button type="button" className="btn btn-secondary" style={{ height: 30, fontSize: 11.5 }} onClick={() => addBlock('checklist')}><Plus size={12} /> チェックリスト</button>
                </div>

                {blocks.map((b) => (
                  <div key={b.id} style={{ padding: 10, borderRadius: 10, background: 'var(--bg-surface-2)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <strong style={{ fontSize: 11.5, color: '#93c5fd', textTransform: 'uppercase' }}>{b.kind}</strong>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <select
                          className="text-input"
                          style={{ height: 26, fontSize: 11, padding: '0 6px' }}
                          value={b.colSpan ?? 1}
                          onChange={(e) => updateBlock(b.id, { colSpan: Number(e.target.value) })}
                        >
                          <option value={1}>幅 1</option>
                          <option value={2}>幅 2</option>
                          <option value={3}>幅 3</option>
                          <option value={4}>幅 4</option>
                        </select>
                        <button type="button" className="btn btn-secondary" style={{ height: 26, width: 26, padding: 0 }} onClick={() => removeBlock(b.id)}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <input
                        className="text-input"
                        style={{ height: 32, fontSize: 12 }}
                        placeholder="ラベル"
                        value={b.label || ''}
                        onChange={(e) => updateBlock(b.id, { label: e.target.value })}
                      />
                      {b.kind === 'metric' && (
                        <select
                          className="text-input"
                          style={{ height: 32, fontSize: 12 }}
                          value={b.metricSource ?? 'cpu'}
                          onChange={(e) => updateBlock(b.id, { metricSource: e.target.value as CustomMetricSource })}
                        >
                          <option value="cpu">CPU 使用率</option>
                          <option value="cpu-temp">CPU 温度</option>
                          <option value="gpu">GPU 使用率</option>
                          <option value="gpu-temp">GPU 温度</option>
                          <option value="ram">メモリ</option>
                          <option value="net-down">ネット下り</option>
                          <option value="net-up">ネット上り</option>
                          <option value="ping">Ping</option>
                          <option value="clock">現在時刻</option>
                          <option value="media">再生中の曲</option>
                          <option value="obs-rec">OBS 録画時間</option>
                          <option value="discord-vc">Discord VC名</option>
                        </select>
                      )}
                      {b.kind === 'toggle' && (
                        <select
                          className="text-input"
                          style={{ height: 32, fontSize: 12 }}
                          value={b.toggleTarget ?? 'obs-record'}
                          onChange={(e) => updateBlock(b.id, { toggleTarget: e.target.value as CustomToggleTarget })}
                        >
                          <option value="obs-record">OBS 録画</option>
                          <option value="obs-replay">OBS リプレイ</option>
                          <option value="discord-mute">Discord ミュート</option>
                          <option value="discord-ptb-mute">Discord PTB ミュート</option>
                          <option value="mic-mute">PC マイクミュート</option>
                        </select>
                      )}
                      {b.kind === 'slider' && (
                        <input
                          className="text-input"
                          style={{ height: 32, fontSize: 12 }}
                          placeholder="master またはアプリ名 (例: chrome)"
                          value={b.sliderTarget || 'master'}
                          onChange={(e) => updateBlock(b.id, { sliderTarget: e.target.value })}
                        />
                      )}
                      {b.kind === 'action' && (
                        <select
                          className="text-input"
                          style={{ height: 32, fontSize: 12 }}
                          value={b.actionKind ?? 'command'}
                          onChange={(e) => updateBlock(b.id, { actionKind: e.target.value as CustomActionKind })}
                        >
                          <option value="command">PowerShell / コマンド実行</option>
                          <option value="hotkey">ホットキー送信</option>
                          <option value="launch">アプリ / URL 起動</option>
                          <option value="webhook">Webhook (HTTP)</option>
                          <option value="obs-record">OBS 録画切替（自動起動対応）</option>
                          <option value="obs-clip">OBS クリップ保存</option>
                          <option value="obs-replay">OBS リプレイ切替</option>
                          <option value="discord-mute">Discord ミュート</option>
                          <option value="media-toggle">メディア再生/一時停止</option>
                        </select>
                      )}
                    </div>

                    {b.kind === 'action' && ['command', 'hotkey', 'launch', 'webhook'].includes(b.actionKind ?? '') && (
                      <input
                        className="text-input"
                        style={{ height: 32, fontSize: 12, fontFamily: 'var(--font-mono)' }}
                        placeholder={
                          b.actionKind === 'command'
                            ? 'PowerShell コマンド (例: Start-Process notepad)'
                            : b.actionKind === 'hotkey'
                              ? '例: Ctrl+Shift+S / F13'
                              : b.actionKind === 'webhook'
                                ? 'https://maker.ifttt.com/...'
                                : '実行ファイルパスまたは URL'
                        }
                        value={b.actionValue || ''}
                        onChange={(e) => updateBlock(b.id, { actionValue: e.target.value })}
                      />
                    )}

                    {b.kind === 'api-value' && (
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 70px', gap: 6 }}>
                        <input
                          className="text-input"
                          style={{ height: 32, fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
                          placeholder="JSON API URL (https://...)"
                          value={b.apiUrl || ''}
                          onChange={(e) => updateBlock(b.id, { apiUrl: e.target.value })}
                        />
                        <input
                          className="text-input"
                          style={{ height: 32, fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
                          placeholder="JSONパス (例: current.temp)"
                          value={b.apiJsonPath || ''}
                          onChange={(e) => updateBlock(b.id, { apiJsonPath: e.target.value })}
                        />
                        <input
                          className="text-input"
                          style={{ height: 32, fontSize: 11.5 }}
                          placeholder="単位"
                          value={b.apiUnit || ''}
                          onChange={(e) => updateBlock(b.id, { apiUnit: e.target.value })}
                        />
                      </div>
                    )}

                    {b.kind === 'text' && (
                      <input
                        className="text-input"
                        style={{ height: 32, fontSize: 12 }}
                        placeholder="例: CPU {{system.cpu}}% / {{clock.time}}"
                        value={b.textTemplate || ''}
                        onChange={(e) => updateBlock(b.id, { textTemplate: e.target.value })}
                      />
                    )}
                  </div>
                ))}
              </>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', padding: '6px 10px', borderRadius: 8, background: 'var(--bg-surface-2)' }}>
                  利用可能 SDK: <code>SideCockpit.onState(cb)</code> / <code>SideCockpit.action(kind, payload)</code> / <code>SideCockpit.fetchProxy(url)</code> / <code>SideCockpit.setVolume(target, vol)</code> / <code>SideCockpit.storage.get/set</code>
                </div>
                <label className="field-label">HTML</label>
                <textarea
                  className="text-input"
                  style={{ height: 96, padding: 8, fontFamily: 'var(--font-mono)', fontSize: 11.5, resize: 'vertical' }}
                  value={draft.code?.html ?? ''}
                  onChange={(e) => setDraft({ ...draft, code: { html: e.target.value, css: draft.code?.css ?? '', js: draft.code?.js ?? '' } })}
                />
                <label className="field-label">CSS</label>
                <textarea
                  className="text-input"
                  style={{ height: 84, padding: 8, fontFamily: 'var(--font-mono)', fontSize: 11.5, resize: 'vertical' }}
                  value={draft.code?.css ?? ''}
                  onChange={(e) => setDraft({ ...draft, code: { html: draft.code?.html ?? '', css: e.target.value, js: draft.code?.js ?? '' } })}
                />
                <label className="field-label">JavaScript (SideCockpit SDK)</label>
                <textarea
                  className="text-input"
                  style={{ height: 110, padding: 8, fontFamily: 'var(--font-mono)', fontSize: 11.5, resize: 'vertical' }}
                  value={draft.code?.js ?? ''}
                  onChange={(e) => setDraft({ ...draft, code: { html: draft.code?.html ?? '', css: draft.code?.css ?? '', js: e.target.value } })}
                />
              </div>
            )}
          </div>

          {/* Right: Live Preview */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)' }}>ライブプレビュー（実際に操作可能）</div>
            <div
              className="card"
              style={{
                flex: 1,
                minHeight: 240,
                padding: 12,
                border: `1px solid ${draft.accentColor || '#3b82f6'}55`,
                overflow: 'hidden'
              }}
            >
              <CustomWidget
                widgetId="builder-preview"
                config={draft}
                timeText={timeText}
                dateText={dateText}
                audio={audio}
                system={system}
                media={media}
                obs={obs}
                discord={discord}
                onSetDeviceVolume={onSetDeviceVolume}
                onSetMicMute={onSetMicMute}
                onSetSessionVolume={onSetSessionVolume}
                onDiscordAction={onDiscordAction}
                onMediaAction={onMediaAction}
                onToggleReplay={onToggleReplay}
                onSaveClip={onSaveClip}
                onToggleRecord={onToggleRecord}
                onUpdateConfig={setDraft}
                onToast={onToast}
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            キャンセル
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onSaveWidget(draft);
              onClose();
            }}
          >
            <Save size={14} />
            <span>ホーム画面に保存</span>
          </button>
        </div>
      </div>
    </div>
  );
};
