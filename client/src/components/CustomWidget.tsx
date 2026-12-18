import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckSquare, Play, RefreshCw, Square, Terminal, Zap } from 'lucide-react';
import type {
  AudioSnapshot,
  CustomActionKind,
  CustomMetricSource,
  CustomWidgetBlock,
  CustomWidgetConfig,
  DiscordSnapshot,
  MediaSnapshot,
  ObsSnapshot,
  SystemSnapshot,
  ToastItem
} from '../types/protocol';

interface CustomWidgetProps {
  widgetId: string;
  pluginId?: string | null;
  config: CustomWidgetConfig;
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
  onUpdateConfig?: (next: CustomWidgetConfig) => void;
  onToast: (kind: ToastItem['kind'], message: string) => void;
}

function extractJsonPath(data: unknown, path?: string): string {
  if (data === null || data === undefined) return '--';
  if (!path || !path.trim()) {
    return typeof data === 'object' ? JSON.stringify(data).slice(0, 60) : String(data);
  }
  const parts = path.trim().split('.').filter(Boolean);
  let cur: unknown = data;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return '--';
    const matchArr = part.match(/^(.+)\[(\d+)\]$/);
    if (matchArr) {
      const key = matchArr[1];
      const idx = Number(matchArr[2]);
      const arr = (cur as Record<string, unknown>)[key];
      cur = Array.isArray(arr) ? arr[idx] : undefined;
    } else {
      cur = (cur as Record<string, unknown>)[part];
    }
  }
  if (cur === null || cur === undefined) return '--';
  if (typeof cur === 'number') return Number.isInteger(cur) ? String(cur) : cur.toFixed(1);
  return String(cur);
}

function formatMetric(
  src: CustomMetricSource,
  system: SystemSnapshot,
  media: MediaSnapshot,
  obs: ObsSnapshot,
  discord: DiscordSnapshot,
  timeText: string,
  dateText: string
): { value: string; percent?: number; unit?: string } {
  switch (src) {
    case 'cpu':
      return { value: String(Math.round(system.cpuPercent)), unit: '%', percent: system.cpuPercent };
    case 'cpu-temp':
      return { value: system.cpuTempC != null ? String(Math.round(system.cpuTempC)) : '--', unit: '℃', percent: system.cpuTempC ?? 0 };
    case 'gpu':
      return { value: system.gpuPercent != null ? String(Math.round(system.gpuPercent)) : '--', unit: '%', percent: system.gpuPercent ?? 0 };
    case 'gpu-temp':
      return { value: system.gpuTempC != null ? String(Math.round(system.gpuTempC)) : '--', unit: '℃', percent: system.gpuTempC ?? 0 };
    case 'ram':
      return { value: `${system.memoryUsedGb.toFixed(1)}`, unit: `/${Math.round(system.memoryTotalGb)}G`, percent: system.memoryPercent };
    case 'net-down':
      return { value: ((system.networkDownKbps ?? 0) / 1000).toFixed(1), unit: 'Mbps' };
    case 'net-up':
      return { value: ((system.networkUpKbps ?? 0) / 1000).toFixed(1), unit: 'Mbps' };
    case 'ping':
      return { value: system.networkPingMs != null ? String(Math.round(system.networkPingMs)) : '--', unit: 'ms' };
    case 'clock':
      return { value: timeText };
    case 'date':
      return { value: dateText };
    case 'media':
      return { value: media.title || '停止中' };
    case 'obs-rec':
      if (!obs.recording) return { value: obs.connected ? '待機中' : '未接続' };
      {
        const s = Math.floor(obs.recordDurationMs / 1000);
        const m = Math.floor(s / 60);
        return { value: `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` };
      }
    case 'discord-vc':
      return { value: discord.normal.channelName || discord.ptb.channelName || '未参加' };
    default:
      return { value: '--' };
  }
}

function interpolateTemplate(
  tpl: string,
  system: SystemSnapshot,
  media: MediaSnapshot,
  obs: ObsSnapshot,
  discord: DiscordSnapshot,
  timeText: string,
  dateText: string
): string {
  const vars: Record<string, string> = {
    'system.cpu': String(Math.round(system.cpuPercent)),
    'system.cpuTemp': system.cpuTempC != null ? String(Math.round(system.cpuTempC)) : '--',
    'system.gpu': system.gpuPercent != null ? String(Math.round(system.gpuPercent)) : '--',
    'system.gpuTemp': system.gpuTempC != null ? String(Math.round(system.gpuTempC)) : '--',
    'system.ram': `${system.memoryUsedGb.toFixed(1)}/${Math.round(system.memoryTotalGb)}GB`,
    'system.netDown': `${((system.networkDownKbps ?? 0) / 1000).toFixed(1)}Mbps`,
    'system.netUp': `${((system.networkUpKbps ?? 0) / 1000).toFixed(1)}Mbps`,
    'system.ping': system.networkPingMs != null ? `${Math.round(system.networkPingMs)}ms` : '--',
    'clock.time': timeText,
    'clock.date': dateText,
    'media.title': media.title || '停止中',
    'obs.status': obs.recording ? 'REC' : obs.connected ? 'READY' : 'OFF',
    'discord.vc': discord.normal.channelName || discord.ptb.channelName || '未参加'
  };
  return tpl.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_, k: string) => vars[k] ?? `--`);
}

function buildCodeSrcDoc(html: string, css: string, js: string, instanceId: string): string {
  const sdkBootstrap = `
<script>
(function(){
  const INSTANCE_ID = ${JSON.stringify(instanceId)};
  const listeners = new Set();
  const pending = new Map();
  let lastState = null;
  let seq = 1;

  function callHost(type, payload) {
    return new Promise((resolve, reject) => {
      const reqId = INSTANCE_ID + ':' + (seq++);
      pending.set(reqId, { resolve, reject });
      window.parent.postMessage({ source: 'sidecockpit-widget', instanceId: INSTANCE_ID, reqId, type, payload }, '*');
      setTimeout(() => {
        if (pending.has(reqId)) {
          pending.delete(reqId);
          reject(new Error('timeout'));
        }
      }, 15000);
    });
  }

  window.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!msg || msg.source !== 'sidecockpit-host' || msg.instanceId !== INSTANCE_ID) return;
    if (msg.type === 'state') {
      lastState = msg.payload;
      listeners.forEach((cb) => { try { cb(lastState); } catch (e) { console.error(e); } });
    } else if (msg.type === 'response' && pending.has(msg.reqId)) {
      const p = pending.get(msg.reqId);
      pending.delete(msg.reqId);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error || 'action_failed'));
    }
  });

  window.SideCockpit = {
    onState(cb) {
      listeners.add(cb);
      if (lastState) { try { cb(lastState); } catch {} }
      return () => listeners.delete(cb);
    },
    getState() { return lastState; },
    action(kind, payload) { return callHost('action', { kind, ...(payload || {}) }); },
    fetchProxy(url, options) { return callHost('fetch', { url, ...(options || {}) }); },
    setVolume(target, volume) { return callHost('setVolume', { target, volume }); },
    toast(message, kind) { return callHost('toast', { message, kind: kind || 'info' }); },
    storage: {
      get() { return callHost('storage-get', {}); },
      set(data) { return callHost('storage-set', { data }); }
    }
  };

  window.parent.postMessage({ source: 'sidecockpit-widget', instanceId: INSTANCE_ID, type: 'ready' }, '*');
})();
</script>`;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: transparent; color: #f8fafc;
    font-family: 'Inter', -apple-system, 'Yu Gothic UI', sans-serif;
    overflow: auto; user-select: none;
  }
  ${css || ''}
</style>
${sdkBootstrap}
</head>
<body>
${html || ''}
<script>
try {
${js || ''}
} catch (err) {
  document.body.innerHTML += '<pre style="color:#f87171;font-size:11px;padding:8px;white-space:pre-wrap;">' + String(err) + '</pre>';
}
</script>
</body>
</html>`;
}

export const CustomWidget: React.FC<CustomWidgetProps> = ({
  widgetId,
  pluginId,
  config,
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
  onUpdateConfig,
  onToast
}) => {
  const [apiValues, setApiValues] = useState<Record<string, { value: string; loading: boolean; error?: string }>>({});
  const [runningId, setRunningId] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const storageKey = pluginId || `custom-${widgetId}`;

  const executeAction = useCallback(
    async (kind: CustomActionKind, value?: string, method?: 'GET' | 'POST', body?: string) => {
      switch (kind) {
        case 'obs-record':
          onToggleRecord();
          return { ok: true, message: 'OBS録画切替を送信しました' };
        case 'obs-clip':
          onSaveClip();
          return { ok: true, message: 'OBSクリップ保存を送信しました' };
        case 'obs-replay':
          onToggleReplay();
          return { ok: true, message: 'OBSリプレイ切替を送信しました' };
        case 'discord-mute':
          onDiscordAction('normal', 'mute');
          return { ok: true, message: 'Discord ミュートを切り替えました' };
        case 'discord-deafen':
          onDiscordAction('normal', 'deafen');
          return { ok: true, message: 'Discord スピーカーミュートを切り替えました' };
        case 'discord-ptb-mute':
          onDiscordAction('ptb', 'mute');
          return { ok: true, message: 'Discord PTB ミュートを切り替えました' };
        case 'media-toggle':
          onMediaAction('toggle');
          return { ok: true, message: 'メディア再生/一時停止' };
        case 'media-next':
          onMediaAction('next');
          return { ok: true, message: '次の曲へ' };
        case 'media-prev':
          onMediaAction('previous');
          return { ok: true, message: '前の曲へ' };
        default: {
          const res = await fetch('/api/custom-widget/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind, value, method, body })
          });
          const data = await res.json();
          onToast(data.ok ? 'success' : 'error', data.message || (data.ok ? '実行しました' : '実行に失敗しました'));
          return data;
        }
      }
    },
    [onDiscordAction, onMediaAction, onSaveClip, onToast, onToggleRecord, onToggleReplay]
  );

  // Poll external API blocks
  const apiBlocks = useMemo(
    () => (config.mode === 'blocks' ? (config.blocks ?? []).filter((b) => b.kind === 'api-value' && b.apiUrl) : []),
    [config]
  );

  const fetchApiBlock = useCallback(async (block: CustomWidgetBlock) => {
    if (!block.apiUrl) return;
    setApiValues((prev) => ({ ...prev, [block.id]: { value: prev[block.id]?.value ?? '...', loading: true } }));
    try {
      const res = await fetch('/api/custom-widget/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: block.apiUrl, method: 'GET' })
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.message || `HTTP ${data.status}`);
      const val = extractJsonPath(data.json ?? data.text, block.apiJsonPath);
      setApiValues((prev) => ({ ...prev, [block.id]: { value: val, loading: false } }));
    } catch (err) {
      setApiValues((prev) => ({
        ...prev,
        [block.id]: { value: 'ERR', loading: false, error: err instanceof Error ? err.message : '取得失敗' }
      }));
    }
  }, []);

  useEffect(() => {
    if (apiBlocks.length === 0) return;
    const timers: number[] = [];
    apiBlocks.forEach((b) => {
      void fetchApiBlock(b);
      const sec = Math.max(10, Math.min(3600, b.apiRefreshSec ?? 60));
      timers.push(window.setInterval(() => void fetchApiBlock(b), sec * 1000));
    });
    return () => timers.forEach((t) => window.clearInterval(t));
  }, [apiBlocks, fetchApiBlock]);

  // Code mode: live state payload & postMessage bridge
  const liveStatePayload = useMemo(
    () => ({
      clock: { time: timeText, date: dateText },
      system: {
        cpuPercent: system.cpuPercent,
        cpuTempC: system.cpuTempC,
        gpuPercent: system.gpuPercent,
        gpuTempC: system.gpuTempC,
        memoryUsedGb: system.memoryUsedGb,
        memoryTotalGb: system.memoryTotalGb,
        memoryPercent: system.memoryPercent,
        netDownloadMbps: (system.networkDownKbps ?? 0) / 1000,
        netUploadMbps: (system.networkUpKbps ?? 0) / 1000,
        pingMs: system.networkPingMs ?? null
      },
      obs: {
        connected: obs.connected,
        recording: obs.recording,
        recordDurationMs: obs.recordDurationMs,
        replayBufferActive: obs.replayBufferActive
      },
      discord: {
        normal: {
          connected: discord.normal.rpcConnected,
          channelName: discord.normal.channelName,
          muted: discord.normal.muted,
          deafened: discord.normal.deafened
        },
        ptb: {
          connected: discord.ptb.rpcConnected,
          channelName: discord.ptb.channelName,
          muted: discord.ptb.muted,
          deafened: discord.ptb.deafened
        }
      },
      media: {
        title: media.title,
        artist: media.artist,
        isPlaying: media.isPlaying
      },
      audio: {
        micMuted: audio.microphone.muted,
        masterVolume: audio.outputDevices.find((d) => d.isDefault)?.volume ?? 0
      },
      theme: document.documentElement.dataset.theme || 'dark'
    }),
    [audio, dateText, discord, media, obs, system, timeText]
  );

  const pushStateToIframe = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(
      { source: 'sidecockpit-host', instanceId: widgetId, type: 'state', payload: liveStatePayload },
      '*'
    );
  }, [liveStatePayload, widgetId]);

  useEffect(() => {
    if (config.mode !== 'code') return;
    pushStateToIframe();
  }, [config.mode, pushStateToIframe]);

  useEffect(() => {
    if (config.mode !== 'code') return;
    const onMessage = async (ev: MessageEvent) => {
      const msg = ev.data;
      if (!msg || msg.source !== 'sidecockpit-widget' || msg.instanceId !== widgetId) return;
      const win = iframeRef.current?.contentWindow;
      if (msg.type === 'ready') {
        pushStateToIframe();
        return;
      }
      const reply = (ok: boolean, result?: unknown, error?: string) => {
        win?.postMessage(
          { source: 'sidecockpit-host', instanceId: widgetId, reqId: msg.reqId, type: 'response', ok, result, error },
          '*'
        );
      };
      try {
        if (msg.type === 'action') {
          const r = await executeAction(msg.payload?.kind, msg.payload?.value, msg.payload?.method, msg.payload?.body);
          reply(true, r);
        } else if (msg.type === 'fetch') {
          const res = await fetch('/api/custom-widget/fetch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: msg.payload?.url,
              method: msg.payload?.method || 'GET',
              body: msg.payload?.body,
              headers: msg.payload?.headers
            })
          });
          reply(true, await res.json());
        } else if (msg.type === 'setVolume') {
          const target = String(msg.payload?.target || 'master');
          const vol = Math.max(0, Math.min(100, Number(msg.payload?.volume ?? 50)));
          if (target === 'master') {
            const def = audio.outputDevices.find((d) => d.isDefault);
            if (def) onSetDeviceVolume(def.id, vol, true);
          } else {
            onSetSessionVolume(target, vol, true);
          }
          reply(true, { ok: true });
        } else if (msg.type === 'toast') {
          onToast(msg.payload?.kind || 'info', String(msg.payload?.message || ''));
          reply(true, { ok: true });
        } else if (msg.type === 'storage-get') {
          const res = await fetch(`/api/plugins/${encodeURIComponent(storageKey)}/storage`);
          const data = await res.json();
          reply(true, data.data ?? {});
        } else if (msg.type === 'storage-set') {
          const res = await fetch(`/api/plugins/${encodeURIComponent(storageKey)}/storage`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(msg.payload?.data ?? {})
          });
          reply(res.ok, await res.json());
        }
      } catch (err) {
        reply(false, undefined, err instanceof Error ? err.message : 'error');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [audio.outputDevices, config.mode, executeAction, onSetDeviceVolume, onSetSessionVolume, onToast, pushStateToIframe, storageKey, widgetId]);

  const codeSrcDoc = useMemo(() => {
    if (config.mode !== 'code') return '';
    return buildCodeSrcDoc(config.code?.html ?? '', config.code?.css ?? '', config.code?.js ?? '', widgetId);
  }, [config.code?.css, config.code?.html, config.code?.js, config.mode, widgetId]);

  const accent = config.accentColor || '#3b82f6';

  if (config.mode === 'code') {
    return (
      <div
        style={{
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          background: config.background || 'transparent',
          borderRadius: 12,
          overflow: 'hidden'
        }}
      >
        {config.showHeader !== false && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 2px 6px', fontSize: 11.5, fontWeight: 700, color: 'var(--text-secondary)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Terminal size={13} color={accent} />
              <span>{config.title || 'カスタムコードウィジェット'}</span>
            </span>
          </div>
        )}
        <iframe
          ref={iframeRef}
          title={config.title || 'Custom Widget'}
          sandbox="allow-scripts"
          srcDoc={codeSrcDoc}
          style={{ width: '100%', flex: 1, border: 'none', background: 'transparent' }}
        />
      </div>
    );
  }

  const cols = Math.max(1, Math.min(4, config.columns ?? 2));
  const blocks = config.blocks ?? [];

  const defaultDev = audio.outputDevices.find((d) => d.isDefault);

  const toggleChecklistItem = (blockId: string, itemId: string) => {
    if (!onUpdateConfig) return;
    const nextBlocks = blocks.map((b) => {
      if (b.id !== blockId) return b;
      return {
        ...b,
        items: (b.items ?? []).map((it) => (it.id === itemId ? { ...it, done: !it.done } : it))
      };
    });
    onUpdateConfig({ ...config, blocks: nextBlocks });
  };

  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        background: config.background || 'transparent',
        borderRadius: 12,
        overflow: 'hidden'
      }}
    >
      {config.showHeader !== false && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Zap size={13} color={accent} />
            <span>{config.title || 'オリジナルウィジェット'}</span>
          </span>
        </div>
      )}

      {blocks.length === 0 ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
          編集モードの「編集」ボタンからパーツを追加してください
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gap: 8,
            alignContent: 'start',
            overflowY: 'auto'
          }}
        >
          {blocks.map((block) => {
            const span = Math.max(1, Math.min(cols, block.colSpan ?? 1));
            const bColor = block.color || accent;

            if (block.kind === 'metric') {
              const m = formatMetric(block.metricSource ?? 'cpu', system, media, obs, discord, timeText, dateText);
              return (
                <div
                  key={block.id}
                  style={{
                    gridColumn: `span ${span}`,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'var(--bg-card-inner)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4
                  }}
                >
                  <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontWeight: 600 }}>{block.label || block.metricSource}</span>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 18, fontWeight: 800, color: 'var(--text-primary)', lineHeight: 1.2 }}>
                    {m.value}
                    {m.unit && <span style={{ fontSize: 11, color: 'var(--text-secondary)', marginLeft: 2 }}>{m.unit}</span>}
                  </div>
                  {block.metricStyle === 'bar' && typeof m.percent === 'number' && (
                    <div style={{ height: 5, borderRadius: 999, background: 'var(--bg-surface-2)', overflow: 'hidden' }}>
                      <div style={{ width: `${Math.max(0, Math.min(100, m.percent))}%`, height: '100%', background: bColor, transition: 'width 0.25s ease' }} />
                    </div>
                  )}
                </div>
              );
            }

            if (block.kind === 'api-value') {
              const st = apiValues[block.id];
              return (
                <div
                  key={block.id}
                  style={{
                    gridColumn: `span ${span}`,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'var(--bg-card-inner)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                    <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontWeight: 600 }}>{block.label || '外部 API'}</span>
                    <button
                      type="button"
                      onClick={() => void fetchApiBlock(block)}
                      title="今すぐ更新"
                      style={{ color: 'var(--text-muted)', display: 'inline-flex' }}
                    >
                      <RefreshCw size={11} />
                    </button>
                  </div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 18, fontWeight: 800, color: st?.error ? '#ef4444' : 'var(--text-primary)' }} title={st?.error}>
                    {st?.value ?? '...'}
                    {block.apiUnit && !st?.error && <span style={{ fontSize: 11, color: 'var(--text-secondary)', marginLeft: 3 }}>{block.apiUnit}</span>}
                  </div>
                </div>
              );
            }

            if (block.kind === 'action') {
              const busy = runningId === block.id;
              return (
                <button
                  key={block.id}
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setRunningId(block.id);
                    try {
                      await executeAction(block.actionKind ?? 'hotkey', block.actionValue, block.actionMethod, block.actionBody);
                    } finally {
                      setRunningId(null);
                    }
                  }}
                  style={{
                    gridColumn: `span ${span}`,
                    minHeight: 42,
                    padding: '8px 12px',
                    borderRadius: 10,
                    background: `${bColor}22`,
                    border: `1px solid ${bColor}55`,
                    color: 'var(--text-primary)',
                    fontSize: 12.5,
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6
                  }}
                >
                  <Play size={13} color={bColor} />
                  <span>{busy ? '実行中...' : block.label || 'アクション'}</span>
                </button>
              );
            }

            if (block.kind === 'toggle') {
              const target = block.toggleTarget ?? 'obs-record';
              const isOn =
                target === 'obs-record'
                  ? obs.recording
                  : target === 'obs-replay'
                    ? obs.replayBufferActive
                    : target === 'discord-mute'
                      ? discord.normal.muted
                      : target === 'discord-ptb-mute'
                        ? discord.ptb.muted
                        : audio.microphone.muted;
              const onClick = () => {
                if (target === 'obs-record') onToggleRecord();
                else if (target === 'obs-replay') onToggleReplay();
                else if (target === 'discord-mute') onDiscordAction('normal', 'mute');
                else if (target === 'discord-ptb-mute') onDiscordAction('ptb', 'mute');
                else onSetMicMute(!audio.microphone.muted);
              };
              return (
                <button
                  key={block.id}
                  type="button"
                  onClick={onClick}
                  style={{
                    gridColumn: `span ${span}`,
                    minHeight: 42,
                    padding: '8px 12px',
                    borderRadius: 10,
                    background: isOn ? `${bColor}33` : 'var(--bg-card-inner)',
                    border: `1px solid ${isOn ? bColor : 'var(--border-subtle)'}`,
                    color: 'var(--text-primary)',
                    fontSize: 12,
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8
                  }}
                >
                  <span>{block.label || target}</span>
                  <span
                    style={{
                      fontSize: 10,
                      fontFamily: 'var(--font-mono)',
                      padding: '2px 7px',
                      borderRadius: 999,
                      background: isOn ? bColor : 'var(--bg-surface-2)',
                      color: isOn ? '#fff' : 'var(--text-muted)'
                    }}
                  >
                    {isOn ? 'ON' : 'OFF'}
                  </span>
                </button>
              );
            }

            if (block.kind === 'slider') {
              const target = block.sliderTarget || 'master';
              const session =
                target === 'master'
                  ? null
                  : audio.sessions.find(
                      (s) => s.key.toLowerCase().includes(target.toLowerCase()) || s.displayName.toLowerCase().includes(target.toLowerCase())
                    );
              const val = target === 'master' ? (defaultDev?.volume ?? 0) : (session?.volume ?? 0);
              return (
                <div
                  key={block.id}
                  style={{
                    gridColumn: `span ${span}`,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'var(--bg-card-inner)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 600 }}>
                    <span style={{ color: 'var(--text-secondary)' }}>{block.label || (target === 'master' ? 'マスター音量' : target)}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>{Math.round(val)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(val)}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      if (target === 'master' && defaultDev) onSetDeviceVolume(defaultDev.id, next, true);
                      else if (session) onSetSessionVolume(session.key, next, true);
                    }}
                    style={{ width: '100%', accentColor: bColor }}
                  />
                </div>
              );
            }

            if (block.kind === 'text') {
              const text = interpolateTemplate(block.textTemplate || '', system, media, obs, discord, timeText, dateText);
              return (
                <div
                  key={block.id}
                  style={{
                    gridColumn: `span ${span}`,
                    padding: '6px 10px',
                    borderRadius: 10,
                    background: 'var(--bg-card-inner)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: block.fontSize ?? 13,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                    whiteSpace: 'pre-wrap'
                  }}
                >
                  {text}
                </div>
              );
            }

            if (block.kind === 'checklist') {
              const items = block.items ?? [];
              return (
                <div
                  key={block.id}
                  style={{
                    gridColumn: `span ${span}`,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: 'var(--bg-card-inner)',
                    border: '1px solid var(--border-subtle)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6
                  }}
                >
                  {block.label && <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)' }}>{block.label}</div>}
                  {items.map((it) => (
                    <button
                      key={it.id}
                      type="button"
                      onClick={() => toggleChecklistItem(block.id, it.id)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 12,
                        textAlign: 'left',
                        color: it.done ? 'var(--text-muted)' : 'var(--text-primary)',
                        textDecoration: it.done ? 'line-through' : 'none'
                      }}
                    >
                      {it.done ? <CheckSquare size={14} color={bColor} /> : <Square size={14} color="var(--text-muted)" />}
                      <span>{it.text}</span>
                    </button>
                  ))}
                </div>
              );
            }

            return null;
          })}
        </div>
      )}
    </div>
  );
};
