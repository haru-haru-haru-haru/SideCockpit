import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  MicOff,
  Power,
  QrCode,
  Radio,
  Shield,
  Sparkles,
  Wifi,
  X
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type {
  AppConfig,
  DiscordSettings,
  DiscordSnapshot,
  ObsSettings,
  ObsSnapshot,
  ServerInfo,
  ToastItem
} from '../types/protocol';

interface StartupStatusBrief {
  isAdmin: boolean;
  adminAutoStartEnabled: boolean;
  registryAutoStartEnabled: boolean;
  firewallAllowed?: boolean;
}

interface SetupWizardModalProps {
  open: boolean;
  onClose: () => void;
  config: AppConfig;
  obs: ObsSnapshot;
  discord: DiscordSnapshot;
  serverInfo: ServerInfo;
  onAuthorizeDiscord: (
    variant: 'normal' | 'ptb',
    credentials?: { clientId?: string; clientSecret?: string; redirectUri?: string }
  ) => Promise<{ ok: boolean; message: string }>;
  onToggleDiscordPtbMode?: (enablePtb: boolean) => Promise<void>;
  onToast: (kind: ToastItem['kind'], message: string) => void;
  onOpenCalendarSettings?: () => void;
}

const WIZARD_STEPS = [
  { id: 'ipad', label: '1. iPad接続', title: 'ステップ 1: PC通信許可 ＆ iPad で接続' },
  { id: 'obs', label: '2. OBS', title: 'ステップ 2: OBS Studio 連携（WebSocket）' },
  { id: 'discord', label: '3. Discord', title: 'ステップ 3: Discord 通常版 & PTB 設定' },
  { id: 'system', label: '4. 自動起動', title: 'ステップ 4: Windows 自動起動・カレンダー' },
  { id: 'done', label: '5. 完了', title: 'セットアップ完了！' }
] as const;

export const SetupWizardModal: React.FC<SetupWizardModalProps> = ({
  open,
  onClose,
  config,
  obs,
  discord,
  serverInfo,
  onAuthorizeDiscord,
  onToggleDiscordPtbMode,
  onToast,
  onOpenCalendarSettings
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [startupStatus, setStartupStatus] = useState<StartupStatusBrief | null>(null);
  const [busyFw, setBusyFw] = useState(false);
  const [busyAutoStart, setBusyAutoStart] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedRedirect, setCopiedRedirect] = useState(false);

  const [obsForm, setObsForm] = useState<ObsSettings>(config.obs);
  const [testingObs, setTestingObs] = useState(false);
  const [savingObs, setSavingObs] = useState(false);

  const [discordForm, setDiscordForm] = useState<DiscordSettings>(() => ({
    enablePtb: config.discord?.enablePtb ?? true,
    muteShortcut: config.discord?.muteShortcut ?? 'Ctrl+Shift+M',
    deafenShortcut: config.discord?.deafenShortcut ?? 'Ctrl+Shift+D',
    clientId: config.discord?.clientId ?? '',
    clientSecret: config.discord?.clientSecret ?? '',
    redirectUri: config.discord?.redirectUri || `http://localhost:${serverInfo.port || 5123}`,
    normal: {
      muteShortcut: config.discord?.normal?.muteShortcut ?? 'F13',
      deafenShortcut: config.discord?.normal?.deafenShortcut ?? 'F14',
      streamShortcut: config.discord?.normal?.streamShortcut ?? 'F17'
    },
    ptb: {
      muteShortcut: config.discord?.ptb?.muteShortcut ?? 'F15',
      deafenShortcut: config.discord?.ptb?.deafenShortcut ?? 'F16',
      streamShortcut: config.discord?.ptb?.streamShortcut ?? 'F18'
    },
    favoriteChannels: config.discord?.favoriteChannels ?? [],
    sharePriority: config.discord?.sharePriority ?? [],
    vcAlertVisual: config.discord?.vcAlertVisual ?? true,
    vcAlertSound: config.discord?.vcAlertSound ?? true
  }));
  const [savingDiscord, setSavingDiscord] = useState(false);
  const [authorizingVariant, setAuthorizingVariant] = useState<'normal' | 'ptb' | null>(null);

  const loadStartupStatus = async () => {
    try {
      const res = await fetch('/api/system/startup-status');
      if (res.ok) {
        setStartupStatus(await res.json());
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        try {
          window.localStorage.setItem('sidecockpit.setupWizardCompleted.v1', '1');
        } catch {
          // ignore
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    setStepIndex(0);
    void loadStartupStatus();
  }, [open]);

  useEffect(() => {
    setObsForm(config.obs);
  }, [config.obs]);

  useEffect(() => {
    if (config.discord) {
      setDiscordForm({
        enablePtb: config.discord.enablePtb ?? true,
        muteShortcut: config.discord.muteShortcut ?? 'Ctrl+Shift+M',
        deafenShortcut: config.discord.deafenShortcut ?? 'Ctrl+Shift+D',
        clientId: config.discord.clientId ?? '',
        clientSecret: config.discord.clientSecret ?? '',
        redirectUri: config.discord.redirectUri || `http://localhost:${serverInfo.port || 5123}`,
        normal: {
          muteShortcut: config.discord.normal?.muteShortcut ?? 'F13',
          deafenShortcut: config.discord.normal?.deafenShortcut ?? 'F14',
          streamShortcut: config.discord.normal?.streamShortcut ?? 'F17'
        },
        ptb: {
          muteShortcut: config.discord.ptb?.muteShortcut ?? 'F15',
          deafenShortcut: config.discord.ptb?.deafenShortcut ?? 'F16',
          streamShortcut: config.discord.ptb?.streamShortcut ?? 'F18'
        },
        favoriteChannels: config.discord.favoriteChannels ?? [],
        sharePriority: config.discord.sharePriority ?? [],
        vcAlertVisual: config.discord.vcAlertVisual ?? true,
        vcAlertSound: config.discord.vcAlertSound ?? true
      });
    }
  }, [config.discord, serverInfo.port]);

  if (!open) return null;

  const currentStep = WIZARD_STEPS[stepIndex];
  const redirectUriDefault = `http://localhost:${serverInfo.port || 5123}`;

  const finishWizard = () => {
    try {
      localStorage.setItem('pcdeck_wizard_completed', '1');
    } catch {
      // ignore
    }
    onClose();
  };

  const handleEnableFirewall = async () => {
    setBusyFw(true);
    try {
      const res = await fetch('/api/system/enable-firewall', { method: 'POST' });
      const data = await res.json();
      if (data.status) setStartupStatus(data.status);
      onToast(data.ok ? 'success' : 'warning', data.message || 'ファイアウォールを設定しました');
    } catch {
      onToast('error', 'ファイアウォール設定に失敗しました');
    } finally {
      setBusyFw(false);
    }
  };

  const handleTestObs = async () => {
    setTestingObs(true);
    try {
      const res = await fetch('/api/obs/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(obsForm)
      });
      const data = (await res.json()) as { ok: boolean; message: string };
      onToast(data.ok ? 'success' : 'error', data.message);
    } finally {
      setTestingObs(false);
    }
  };

  const handleSaveObs = async (advance = false) => {
    setSavingObs(true);
    try {
      const res = await fetch('/api/settings/obs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(obsForm)
      });
      if (res.ok) {
        onToast('success', 'OBS設定を保存して接続を試行しました');
        if (advance) setStepIndex(2);
      } else {
        onToast('error', 'OBS設定の保存に失敗しました');
      }
    } finally {
      setSavingObs(false);
    }
  };

  const handleSaveDiscord = async (advance = false) => {
    setSavingDiscord(true);
    try {
      const res = await fetch('/api/settings/discord', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(discordForm)
      });
      if (res.ok) {
        onToast('success', 'Discord 設定を保存しました');
        if (advance) setStepIndex(3);
      } else {
        onToast('error', 'Discord 設定の保存に失敗しました');
      }
    } finally {
      setSavingDiscord(false);
    }
  };

  const handleEnableAdminAutoStart = async () => {
    setBusyAutoStart(true);
    try {
      const res = await fetch('/api/system/autostart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'admin' })
      });
      const data = await res.json();
      if (data.status) setStartupStatus(data.status);
      onToast(data.ok ? 'success' : 'warning', data.message || '自動起動を更新しました');
    } catch {
      onToast('error', '自動起動の設定に失敗しました');
    } finally {
      setBusyAutoStart(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) finishWizard();
      }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-wizard-title"
        style={{
          width: 'min(760px, 95vw)',
          maxHeight: '90vh',
          padding: 0,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '16px 20px 12px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={18} color="var(--accent-primary)" />
              <h2 id="setup-wizard-title" style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                {currentStep.title}
              </h2>
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={finishWizard}
              aria-label="セットアップウィザードを閉じる"
              style={{ width: 34, height: 34 }}
            >
              <X size={16} />
            </button>
          </div>

          {/* Stepper Pills */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
            {WIZARD_STEPS.map((st, idx) => {
              const active = idx === stepIndex;
              const passed = idx < stepIndex;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStepIndex(idx)}
                  style={{
                    height: 32,
                    borderRadius: 8,
                    fontSize: 11.5,
                    fontWeight: active ? 700 : 600,
                    padding: '0 6px',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    background: active
                      ? 'var(--accent-primary)'
                      : passed
                        ? 'rgba(16, 185, 129, 0.14)'
                        : 'var(--bg-surface-2)',
                    color: active ? '#fff' : passed ? '#6ee7b7' : 'var(--text-secondary)',
                    border: active
                      ? '1px solid transparent'
                      : passed
                        ? '1px solid rgba(16, 185, 129, 0.35)'
                        : '1px solid var(--border-subtle)',
                    cursor: 'pointer'
                  }}
                >
                  {st.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div style={{ padding: '18px 20px', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {currentStep.id === 'ipad' && (
            <>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                まずは Windows PC と iPad を接続します。同じ Wi-Fi に繋いだ iPad のカメラで下の QR コードを読み取ってください。
              </p>

              {/* Firewall Check Row */}
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: 12,
                  background: startupStatus?.firewallAllowed ? 'rgba(16, 185, 129, 0.08)' : 'rgba(245, 158, 11, 0.1)',
                  border: startupStatus?.firewallAllowed
                    ? '1px solid rgba(16, 185, 129, 0.3)'
                    : '1px solid rgba(245, 158, 11, 0.35)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 10
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  <Shield size={16} color={startupStatus?.firewallAllowed ? '#34d399' : '#fbbf24'} />
                  <span>
                    Windows ファイアウォール (TCP {serverInfo.port}):{' '}
                    <strong style={{ color: startupStatus?.firewallAllowed ? '#6ee7b7' : '#fde68a' }}>
                      {startupStatus?.firewallAllowed ? '通信許可済み ✓' : '未許可（要許可）'}
                    </strong>
                  </span>
                </div>
                {!startupStatus?.firewallAllowed && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 34, fontSize: 12 }}
                    disabled={busyFw}
                    onClick={() => void handleEnableFirewall()}
                  >
                    <Shield size={14} />
                    <span>{busyFw ? '許可中...' : '今すぐ通信を許可'}</span>
                  </button>
                )}
              </div>

              {/* QR & Instructions */}
              <div
                style={{
                  display: 'flex',
                  gap: 20,
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  padding: 14,
                  borderRadius: 14,
                  background: 'var(--bg-surface-1)',
                  border: '1px solid var(--border-subtle)'
                }}
              >
                <div style={{ background: '#ffffff', padding: 12, borderRadius: 14, flexShrink: 0 }}>
                  <QRCodeSVG
                    value={
                      config.security?.pinEnabled && serverInfo.qrToken
                        ? `${serverInfo.primaryLanUrl}?token=${encodeURIComponent(serverInfo.qrToken)}`
                        : serverInfo.primaryLanUrl
                    }
                    size={136}
                  />
                </div>
                <div style={{ flex: 1, minWidth: 230, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <QrCode size={15} color="#38bdf8" />
                    <code style={{ fontSize: 14, fontWeight: 700, color: '#38bdf8' }}>{serverInfo.primaryLanUrl}</code>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ height: 30, padding: '0 10px', fontSize: 11.5 }}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(serverInfo.primaryLanUrl);
                          setCopiedUrl(true);
                          setTimeout(() => setCopiedUrl(false), 1800);
                        } catch {
                          // ignore
                        }
                      }}
                    >
                      {copiedUrl ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copiedUrl ? 'コピー済' : 'コピー'}</span>
                    </button>
                  </div>
                  <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
                    <li>iPad のカメラで QR コードを読み取り、Safari で開きます。</li>
                    <li>Safari 右上 <strong>共有ボタン（□↑）→「ホーム画面に追加」</strong> で全画面リモコン化できます。</li>
                    <li>接続はいつでも設定画面から再確認できます。</li>
                  </ol>
                </div>
              </div>
            </>
          )}

          {currentStep.id === 'obs' && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 700 }}>
                  <Radio size={16} color="#ef4444" />
                  <span>OBS Studio（WebSocket v5）</span>
                </div>
                <span
                  className="chip"
                  style={{
                    background: obs.connected ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.12)',
                    color: obs.connected ? '#6ee7b7' : '#fca5a5'
                  }}
                >
                  <Wifi size={12} style={{ marginRight: 5 }} />
                  {obs.connected ? 'OBS 接続中 ✓' : 'OBS 未接続'}
                </span>
              </div>

              <div style={{ padding: 12, borderRadius: 12, background: 'var(--bg-surface-1)', border: '1px solid var(--border-subtle)', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
                <strong style={{ color: 'var(--text-primary)' }}>OBS 側での準備（30秒）:</strong>
                <ol style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  <li>OBS Studio (v28以降) を開き、上メニュー <strong>「ツール → WebSocket サーバー設定」</strong> を開く。</li>
                  <li><strong>「WebSocket サーバーを有効にする」</strong> にチェックを入れる（ポート既定: <code>4455</code>）。</li>
                  <li>クリップ保存を使う場合は <strong>「設定 → 出力 → リプレイバッファを有効にする」</strong> も ON にします。</li>
                </ol>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                <div className="field-group">
                  <label className="field-label" htmlFor="wiz-obs-host">ホスト</label>
                  <input
                    id="wiz-obs-host"
                    className="text-input"
                    value={obsForm.host}
                    onChange={(e) => setObsForm({ ...obsForm, host: e.target.value })}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="wiz-obs-port">ポート</label>
                  <input
                    id="wiz-obs-port"
                    type="number"
                    className="text-input"
                    value={obsForm.port}
                    onChange={(e) => setObsForm({ ...obsForm, port: Number(e.target.value) || 4455 })}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="wiz-obs-pass">WebSocket パスワード</label>
                  <input
                    id="wiz-obs-pass"
                    type="password"
                    autoComplete="off"
                    className="text-input"
                    value={obsForm.password}
                    onChange={(e) => setObsForm({ ...obsForm, password: e.target.value })}
                    placeholder="OBS側で未設定なら空欄"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={obsForm.enabled}
                    onChange={(e) => setObsForm({ ...obsForm, enabled: e.target.checked })}
                  />
                  <span>OBS 連携を有効にする</span>
                </label>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={testingObs}
                    onClick={() => void handleTestObs()}
                  >
                    {testingObs ? 'テスト中...' : '接続テスト'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={savingObs}
                    onClick={() => void handleSaveObs(false)}
                  >
                    {savingObs ? '保存中...' : '設定を保存して接続'}
                  </button>
                </div>
              </div>
            </>
          )}

          {currentStep.id === 'discord' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                  使用する Discord クライアント
                </span>
                <div className="segmented">
                  <button
                    type="button"
                    className={discordForm.enablePtb === false ? 'active' : ''}
                    onClick={() => {
                      setDiscordForm((prev) => ({ ...prev, enablePtb: false }));
                      void onToggleDiscordPtbMode?.(false);
                    }}
                  >
                    通常版のみ
                  </button>
                  <button
                    type="button"
                    className={discordForm.enablePtb !== false ? 'active' : ''}
                    onClick={() => {
                      setDiscordForm((prev) => ({ ...prev, enablePtb: true }));
                      void onToggleDiscordPtbMode?.(true);
                    }}
                  >
                    通常版 + PTB
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: discordForm.enablePtb !== false ? 'repeat(auto-fit, minmax(250px, 1fr))' : '1fr', gap: 10 }}>
                {[discord.normal, ...(discordForm.enablePtb !== false ? [discord.ptb] : [])].map((inst) => (
                  <div
                    key={inst.variant}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      background: 'var(--bg-surface-1)',
                      border: inst.rpcAuthorized
                        ? '1px solid rgba(16, 185, 129, 0.4)'
                        : '1px solid var(--border-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13.5 }}>{inst.label}</strong>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          color: inst.rpcAuthorized ? '#34d399' : inst.running ? '#60a5fa' : 'var(--text-muted)'
                        }}
                      >
                        {inst.rpcAuthorized ? `RPC 連携済 (${inst.username ?? 'OK'})` : inst.running ? '起動中（未認証）' : '未起動'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ height: 34, fontSize: 12 }}
                      disabled={authorizingVariant !== null}
                      onClick={async () => {
                        setAuthorizingVariant(inst.variant);
                        try {
                          await onAuthorizeDiscord(inst.variant, {
                            clientId: discordForm.clientId,
                            clientSecret: discordForm.clientSecret,
                            redirectUri: discordForm.redirectUri
                          });
                        } finally {
                          setAuthorizingVariant(null);
                        }
                      }}
                    >
                      {authorizingVariant === inst.variant
                        ? 'Discord 承認待ち...'
                        : inst.rpcAuthorized
                          ? 'Discord を再連携する'
                          : 'Discord を連携する（承認画面を開く）'}
                    </button>
                  </div>
                ))}
              </div>

              <div
                style={{
                  padding: 12,
                  borderRadius: 12,
                  background: 'rgba(88, 101, 242, 0.08)',
                  border: '1px solid rgba(129, 140, 248, 0.25)',
                  fontSize: 12,
                  color: 'var(--text-secondary)',
                  lineHeight: 1.65
                }}
              >
                <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <MicOff size={14} color="#818cf8" />
                  <span>かんたん 1 ステップ連携</span>
                </div>
                <div>
                  Discord を起動した状態で上の <strong>「Discord を連携する」</strong> を押し、Discord に表示される <strong>「承認（Authorize）」</strong> を押すだけで VC 操作・ミュート同期が使えます。
                </div>

                <details style={{ marginTop: 8 }}>
                  <summary style={{ cursor: 'pointer', fontSize: 11.5, color: '#93c5fd', fontWeight: 600 }}>
                    高度な設定（自前の Discord アプリを使う場合）
                  </summary>
                  <ol style={{ margin: '8px 0 8px', paddingLeft: 18 }}>
                    <li>
                      <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer" style={{ color: '#93c5fd', textDecoration: 'underline' }}>
                        Discord Developer Portal
                      </a>{' '}
                      で <strong>New Application</strong> を作成します。
                    </li>
                    <li>
                      左メニュー <strong>OAuth2 → Redirects</strong> に次の URL を追加して保存：
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 6 }}>
                        <code style={{ color: '#93c5fd' }}>{redirectUriDefault}</code>
                        <button
                          type="button"
                          className="ghost-btn"
                          style={{ padding: '2px 7px', fontSize: 11 }}
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(redirectUriDefault);
                              setCopiedRedirect(true);
                              setTimeout(() => setCopiedRedirect(false), 1800);
                            } catch {
                              // ignore
                            }
                          }}
                        >
                          {copiedRedirect ? 'コピー済' : 'コピー'}
                        </button>
                      </span>
                    </li>
                    <li>Client ID / Client Secret を入力して保存後、上の連携ボタンを押します。</li>
                  </ol>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
                    <div className="field-group">
                      <label className="field-label" htmlFor="wiz-dc-id">Client ID</label>
                      <input
                        id="wiz-dc-id"
                        className="text-input"
                        value={discordForm.clientId}
                        onChange={(e) => setDiscordForm({ ...discordForm, clientId: e.target.value })}
                        placeholder="例: 1234567890123456789"
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor="wiz-dc-secret">Client Secret</label>
                      <input
                        id="wiz-dc-secret"
                        type="password"
                        autoComplete="off"
                        className="text-input"
                        value={discordForm.clientSecret}
                        onChange={(e) => setDiscordForm({ ...discordForm, clientSecret: e.target.value })}
                        placeholder="OAuth2 Client Secret"
                      />
                    </div>
                  </div>
                </details>
              </div>

              <div style={{ padding: 12, borderRadius: 12, background: 'var(--bg-surface-1)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-primary)' }}>
                  ショートカットキー設定（任意：上の Discord 連携が済んでいれば設定不要）
                </div>
                <ol style={{ margin: 0, paddingLeft: 18, fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  <li>Discord アプリ左下の <strong>ユーザー設定（⚙）→ キー割り当て</strong> を開きます。</li>
                  <li><strong>「キー割り当てを追加」</strong> → アクションで <strong>「ミュート切替」「スピーカーミュート切替」</strong> を選択します。</li>
                  <li>下と同じキー（例: <code>F13</code> や <code>Ctrl+Shift+M</code>）を登録すると、未連携時でもショートカットで操作できます（設定画面からは「キー録音」ボタンで簡単に入力できます）。</li>
                </ol>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
                  <div className="field-group">
                    <label className="field-label" htmlFor="wiz-dc-n-mute">通常版 ミュート</label>
                    <input
                      id="wiz-dc-n-mute"
                      className="text-input"
                      value={discordForm.normal.muteShortcut}
                      onChange={(e) => setDiscordForm({ ...discordForm, normal: { ...discordForm.normal, muteShortcut: e.target.value } })}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="wiz-dc-n-deaf">通常版 スピーカーミュート</label>
                    <input
                      id="wiz-dc-n-deaf"
                      className="text-input"
                      value={discordForm.normal.deafenShortcut}
                      onChange={(e) => setDiscordForm({ ...discordForm, normal: { ...discordForm.normal, deafenShortcut: e.target.value } })}
                    />
                  </div>
                  {discordForm.enablePtb !== false && (
                    <div className="field-group">
                      <label className="field-label" htmlFor="wiz-dc-p-mute">PTB ミュート</label>
                      <input
                        id="wiz-dc-p-mute"
                        className="text-input"
                        value={discordForm.ptb.muteShortcut}
                        onChange={(e) => setDiscordForm({ ...discordForm, ptb: { ...discordForm.ptb, muteShortcut: e.target.value } })}
                      />
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={savingDiscord}
                    onClick={() => void handleSaveDiscord(false)}
                  >
                    {savingDiscord ? '保存中...' : 'Discord 設定を保存'}
                  </button>
                </div>
              </div>
            </>
          )}

          {currentStep.id === 'system' && (
            <>
              <div style={{ padding: 14, borderRadius: 12, background: 'var(--bg-surface-1)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13.5 }}>
                    <Power size={16} color="var(--accent-primary)" />
                    <span>Windows 起動時の自動起動（おすすめ）</span>
                  </div>
                  <span
                    className="chip"
                    style={{
                      background: startupStatus?.adminAutoStartEnabled ? 'rgba(16, 185, 129, 0.14)' : 'var(--bg-surface-2)',
                      color: startupStatus?.adminAutoStartEnabled ? '#6ee7b7' : 'var(--text-secondary)'
                    }}
                  >
                    {startupStatus?.adminAutoStartEnabled
                      ? '管理者自動起動 ON ✓'
                      : startupStatus?.registryAutoStartEnabled
                        ? '通常権限 ON'
                        : '自動起動 OFF'}
                  </span>
                </div>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  有効にすると PC を起動するたびに裏で自動常駐し、CPU温度センサーの取得も毎回 UAC 確認なしで自動有効になります。
                </p>
                {!startupStatus?.adminAutoStartEnabled && (
                  <div>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busyAutoStart}
                      onClick={() => void handleEnableAdminAutoStart()}
                    >
                      <Shield size={14} />
                      <span>{busyAutoStart ? '登録中...' : '管理者自動起動（UACなし）を ON にする'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div style={{ padding: 14, borderRadius: 12, background: 'var(--bg-surface-1)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13.5 }}>
                  <Calendar size={16} color="#38bdf8" />
                  <span>Google カレンダー連携・Wake-on-LAN（任意）</span>
                </div>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  Google カレンダーの予定表示・リマインダーや、電源オフ状態の PC を iPad から起こす Wake-on-LAN は、いつでも「設定」画面から設定できます。
                </p>
                {onOpenCalendarSettings && (
                  <div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        finishWizard();
                        onOpenCalendarSettings();
                      }}
                    >
                      <Calendar size={14} />
                      <span>完了後にカレンダー設定を開く</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {currentStep.id === 'done' && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 0' }}>
                <CheckCircle2 size={24} color="#34d399" />
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>SideCockpit の準備が整いました！</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>スキップした項目はいつでも左メニュー「設定」から変更できます。</div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
                {[
                  {
                    label: 'iPad 接続 / ファイアウォール',
                    ok: Boolean(startupStatus?.firewallAllowed),
                    statusText: startupStatus?.firewallAllowed ? '許可済み' : '未許可（設定可能）',
                    step: 0
                  },
                  {
                    label: 'OBS Studio 連携',
                    ok: obs.connected,
                    statusText: obs.connected ? '接続中' : obsForm.enabled ? '未接続（あとで自動接続）' : 'スキップ',
                    step: 1
                  },
                  {
                    label: 'Discord デュアル VC',
                    ok: discord.normal.rpcAuthorized || discord.ptb.rpcAuthorized,
                    statusText:
                      discord.normal.rpcAuthorized || discord.ptb.rpcAuthorized
                        ? 'RPC 連携済み'
                        : 'キーバインドのみ / 未認証',
                    step: 2
                  },
                  {
                    label: 'Windows 自動起動',
                    ok: Boolean(startupStatus?.adminAutoStartEnabled || startupStatus?.registryAutoStartEnabled),
                    statusText: startupStatus?.adminAutoStartEnabled
                      ? '管理者自動起動 ON'
                      : startupStatus?.registryAutoStartEnabled
                        ? '通常自動起動 ON'
                        : '未設定',
                    step: 3
                  }
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => setStepIndex(item.step)}
                    style={{
                      textAlign: 'left',
                      padding: 12,
                      borderRadius: 12,
                      background: 'var(--bg-surface-1)',
                      border: item.ok ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid var(--border-subtle)',
                      cursor: 'pointer'
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>{item.label}</div>
                    <div style={{ fontSize: 11.5, color: item.ok ? '#34d399' : 'var(--text-muted)' }}>{item.statusText}</div>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Footer Nav */}
        <div
          style={{
            padding: '12px 20px 16px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <div>
            {stepIndex > 0 ? (
              <button type="button" className="btn btn-secondary" onClick={() => setStepIndex((i) => Math.max(0, i - 1))}>
                <ChevronLeft size={15} />
                <span>戻る</span>
              </button>
            ) : (
              <button type="button" className="ghost-btn" onClick={finishWizard}>
                あとで設定する
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {stepIndex < WIZARD_STEPS.length - 1 ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setStepIndex((i) => Math.min(WIZARD_STEPS.length - 1, i + 1))}
              >
                <span>
                  {stepIndex === 0
                    ? '次へ：OBS Studio 設定'
                    : stepIndex === 1
                      ? '次へ：Discord 設定'
                      : stepIndex === 2
                        ? '次へ：自動起動・カレンダー'
                        : '確認へ'}
                </span>
                <ChevronRight size={15} />
              </button>
            ) : (
              <button type="button" className="btn btn-primary" onClick={finishWizard}>
                <Check size={15} />
                <span>セットアップ完了！ダッシュボードへ</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
