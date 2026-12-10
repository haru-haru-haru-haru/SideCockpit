import React, { useState } from 'react';
import { Activity, AlertTriangle, Cpu, HardDrive, MemoryStick, Network, ShieldCheck, Skull } from 'lucide-react';
import type { SystemSnapshot, ToastItem } from '../types/protocol';

interface SystemPageProps {
  system: SystemSnapshot;
  onRelaunchAdmin?: () => Promise<{ ok: boolean; message: string }>;
  onToast?: (kind: ToastItem['kind'], message: string) => void;
}

function formatRate(kbps: number): string {
  if (kbps >= 1024) return `${(kbps / 1024).toFixed(2)} MB/s`;
  return `${kbps.toFixed(0)} KB/s`;
}

const PROTECTED_PROC_SET = new Set([
  'idle',
  'system',
  'registry',
  'smss',
  'csrss',
  'wininit',
  'services',
  'lsass',
  'svchost',
  'winlogon',
  'dwm',
  'fontdrvhost',
  'memory compression',
  'audiodg',
  'spoolsv',
  'explorer',
  'sidecockpit',
  'ipadpcserver'
]);

function loadStatusColor(pct: number, normal = 'var(--accent-primary)'): string {
  if (pct >= 92) return 'var(--danger)';
  if (pct >= 80) return 'var(--warning)';
  return normal;
}

export const SystemPage: React.FC<SystemPageProps> = ({ system, onRelaunchAdmin, onToast }) => {
  const [killingPid, setKillingPid] = useState<number | null>(null);
  const [relaunching, setRelaunching] = useState(false);
  const cpuTone = loadStatusColor(system.cpuPercent, '#3B82F6');
  const gpuTone = loadStatusColor(system.gpuPercent, '#93C5FD');
  const memTone = loadStatusColor(system.memoryPercent, 'rgba(243, 244, 246, 0.72)');

  const handleKillProcess = async (pid: number, name: string) => {
    setKillingPid(pid);
    try {
      const res = await fetch('/api/system/processes/kill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pid })
      });
      const data = (await res.json()) as { ok: boolean; message: string };
      onToast?.(data.ok ? 'info' : 'error', data.message || `${name} を終了しました`);
    } catch {
      onToast?.('error', 'プロセス終了に失敗しました');
    } finally {
      setKillingPid(null);
    }
  };
  const buildPolyline = (values: number[]) => {
    if (values.length < 2) return '';
    return values
      .map((v, i) => {
        const x = (i / Math.max(1, values.length - 1)) * 600;
        const y = 150 - (Math.max(0, Math.min(100, v)) / 100) * 140;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const buildAreaPath = (values: number[]) => {
    if (values.length < 2) return '';
    const linePoints = values.map((v, i) => {
      const x = (i / Math.max(1, values.length - 1)) * 600;
      const y = 150 - (Math.max(0, Math.min(100, v)) / 100) * 140;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return `0,150 ${linePoints.join(' ')} 600,150`;
  };

  const cpuPoints = buildPolyline(system.history.map((h) => h.cpuPercent));
  const gpuPoints = buildPolyline(system.history.map((h) => h.gpuPercent));
  const memPoints = buildPolyline(system.history.map((h) => h.memoryPercent));
  const cpuArea = buildAreaPath(system.history.map((h) => h.cpuPercent));
  const gpuArea = buildAreaPath(system.history.map((h) => h.gpuPercent));
  const memArea = buildAreaPath(system.history.map((h) => h.memoryPercent));

  const primaryDrive = system.drives[0];
  const extraDrives = system.drives.slice(1);
  const processes = system.topProcesses ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 20 }}>
      {!system.hasAdminSensors && (
        <div
          className="card"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            background: 'rgba(245, 158, 11, 0.1)',
            borderColor: 'rgba(245, 158, 11, 0.3)',
            padding: '10px 14px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 260px' }}>
            <AlertTriangle size={18} color="#fbbf24" style={{ flexShrink: 0 }} />
            <span style={{ fontSize: 12, color: '#fde68a' }}>
              CPU温度センサーを取得するには、サーバーを管理者権限（<code>start-pc-deck-admin.bat</code>）で起動してください。通常機能はそのまま利用できます。
            </span>
          </div>
          {onRelaunchAdmin && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={relaunching}
              style={{ height: 34, fontSize: 12, flexShrink: 0 }}
              onClick={async () => {
                setRelaunching(true);
                await onRelaunchAdmin();
                setRelaunching(false);
              }}
            >
              <ShieldCheck size={14} />
              <span>{relaunching ? '確認中...' : '管理者権限で再起動'}</span>
            </button>
          )}
        </div>
      )}

      {/* Top Row: 5-Column Resource Grid (CPU | GPU | RAM | Network | Primary Storage Donut) */}
      <div className="sys-top-grid">
        <div className="card" style={{ justifyContent: 'space-between' }}>
          <div className="card-title" style={{ marginBottom: 6 }}>
            <Cpu size={15} color="var(--text-secondary)" />
            <span>CPU</span>
          </div>
          <div style={{ fontSize: 28, fontWeight: 700, color: system.cpuPercent >= 80 ? cpuTone : 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
            {Math.round(system.cpuPercent)}%
            <span style={{ fontSize: 14, color: 'var(--text-secondary)', marginLeft: 8 }}>
              {system.cpuTempC !== null ? `${Math.round(system.cpuTempC)}℃` : '--℃'}
            </span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {system.cpuName}
          </div>
        </div>

        <div className="card" style={{ justifyContent: 'space-between' }}>
          <div className="card-title" style={{ marginBottom: 6 }}>
            <Activity size={15} color="var(--text-secondary)" />
            <span>GPU</span>
          </div>
          <div style={{ fontSize: 28, fontWeight: 700, color: system.gpuPercent >= 80 ? gpuTone : 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
            {Math.round(system.gpuPercent)}%
            <span style={{ fontSize: 14, color: 'var(--text-secondary)', marginLeft: 8 }}>
              {system.gpuTempC !== null ? `${Math.round(system.gpuTempC)}℃` : '--℃'}
            </span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {system.gpuName}
          </div>
        </div>

        <div className="card" style={{ justifyContent: 'space-between' }}>
          <div className="card-title" style={{ marginBottom: 6 }}>
            <MemoryStick size={15} color="var(--text-secondary)" />
            <span>メモリ</span>
          </div>
          <div style={{ fontSize: 28, fontWeight: 700, color: system.memoryPercent >= 80 ? memTone : 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums' }}>
            {Math.round(system.memoryPercent)}%
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4, fontFamily: 'var(--font-mono)' }}>
            {system.memoryUsedGb.toFixed(1)} / {system.memoryTotalGb.toFixed(1)} GB
          </div>
        </div>

        <div className="card" style={{ justifyContent: 'space-between' }}>
          <div className="card-title" style={{ marginBottom: 6 }}>
            <Network size={15} color="var(--text-secondary)" />
            <span>ネットワーク</span>
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span style={{ color: 'var(--accent-primary)' }}>↓ {formatRate(system.networkDownKbps)}</span>
            <span style={{ color: 'var(--text-secondary)' }}>↑ {formatRate(system.networkUpKbps)}</span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap', fontFamily: 'var(--font-mono)' }}>
            <span>
              Ping{' '}
              <strong style={{ color: 'var(--text-secondary)' }}>
                {system.networkPingMs == null
                  ? '--ms'
                  : system.networkPingMs < 1
                    ? '<1ms'
                    : `${Math.round(system.networkPingMs)}ms`}
              </strong>
            </span>
            {system.networkMediaLabel && (system.networkLinkSpeedMbps ?? 0) > 0 && (
              <span>
                {system.networkMediaLabel}{' '}
                {(system.networkLinkSpeedMbps ?? 0) >= 1000
                  ? `${((system.networkLinkSpeedMbps ?? 0) / 1000).toFixed((system.networkLinkSpeedMbps ?? 0) % 1000 === 0 ? 0 : 1)}Gbps`
                  : `${system.networkLinkSpeedMbps}Mbps`}
              </span>
            )}
          </div>
        </div>

        {/* 5th Card: Primary Storage Donut Card */}
        {primaryDrive ? (() => {
          const pct = Math.max(0, Math.min(100, primaryDrive.usagePercent));
          const dTone = loadStatusColor(pct, 'var(--accent-primary)');
          const ringR = 20;
          const circ = 2 * Math.PI * ringR;
          const offset = circ * (1 - pct / 100);
          return (
            <div className="card" style={{ justifyContent: 'space-between' }}>
              <div className="card-title" style={{ marginBottom: 4 }}>
                <HardDrive size={15} color="var(--text-secondary)" />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {primaryDrive.name}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ position: 'relative', width: 48, height: 48, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg width={48} height={48} style={{ transform: 'rotate(-90deg)' }}>
                    <circle cx={24} cy={24} r={ringR} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={5} />
                    <circle
                      cx={24}
                      cy={24}
                      r={ringR}
                      fill="none"
                      stroke={dTone}
                      strokeWidth={5}
                      strokeLinecap="round"
                      strokeDasharray={circ}
                      strokeDashoffset={offset}
                    />
                  </svg>
                  <span style={{ position: 'absolute', fontSize: 11, fontWeight: 700, fontFamily: 'var(--font-mono)', color: pct >= 80 ? dTone : 'var(--text-primary)' }}>
                    {Math.round(pct)}%
                  </span>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 600, fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>
                    {primaryDrive.usedGb.toFixed(0)}/{primaryDrive.totalGb.toFixed(0)}GB
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    空き {(primaryDrive.totalGb - primaryDrive.usedGb).toFixed(0)}GB
                  </div>
                </div>
              </div>
            </div>
          );
        })() : (
          <div className="card" style={{ justifyContent: 'center' }}>
            <div className="card-title"><HardDrive size={15} color="var(--text-secondary)" /><span>ストレージ</span></div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>情報なし</div>
          </div>
        )}
      </div>

      {extraDrives.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12 }}>
          {extraDrives.map((d) => {
            const pct = Math.max(0, Math.min(100, d.usagePercent));
            const dTone = loadStatusColor(pct, 'var(--accent-primary)');
            const ringR = 18;
            const circ = 2 * Math.PI * ringR;
            const offset = circ * (1 - pct / 100);
            return (
              <div key={d.name} className="card" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: '10px 14px' }}>
                <div style={{ position: 'relative', width: 44, height: 44, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg width={44} height={44} style={{ transform: 'rotate(-90deg)' }}>
                    <circle cx={22} cy={22} r={ringR} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={4.5} />
                    <circle cx={22} cy={22} r={ringR} fill="none" stroke={dTone} strokeWidth={4.5} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={offset} />
                  </svg>
                  <span style={{ position: 'absolute', fontSize: 10.5, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>{Math.round(pct)}%</span>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600 }}>{d.name} ({d.label})</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{d.usedGb.toFixed(0)} / {d.totalGb.toFixed(0)} GB</div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Middle Row: Full-Width Area Chart */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">リアルタイム推移（直近90秒）</div>
          <div style={{ display: 'flex', gap: 14, fontSize: 12, fontFamily: 'var(--font-mono)', alignItems: 'center' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--text-secondary)' }}>
              <span style={{ width: 8, height: 8, borderRadius: 9999, background: cpuTone }} />
              CPU
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--text-secondary)' }}>
              <span style={{ width: 8, height: 8, borderRadius: 9999, background: gpuTone }} />
              GPU
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--text-secondary)' }}>
              <span style={{ width: 8, height: 8, borderRadius: 9999, background: '#E5E7EB' }} />
              メモリ
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'stretch', gap: 8 }}>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              fontSize: 10,
              color: 'var(--text-muted)',
              fontFamily: 'var(--font-mono)',
              fontVariantNumeric: 'tabular-nums',
              padding: '4px 0',
              minWidth: 32,
              textAlign: 'right',
              userSelect: 'none'
            }}
          >
            <span>100%</span>
            <span>50%</span>
            <span>0%</span>
          </div>
          <svg
            viewBox="0 0 600 160"
            preserveAspectRatio="none"
            style={{ flex: 1, width: '100%', height: 175, display: 'block' }}
          >
            <defs>
              <linearGradient id="cpuAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={cpuTone} stopOpacity="0.25" />
                <stop offset="100%" stopColor={cpuTone} stopOpacity="0.0" />
              </linearGradient>
              <linearGradient id="gpuAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={gpuTone} stopOpacity="0.16" />
                <stop offset="100%" stopColor={gpuTone} stopOpacity="0.0" />
              </linearGradient>
              <linearGradient id="memAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#E5E7EB" stopOpacity="0.1" />
                <stop offset="100%" stopColor="#E5E7EB" stopOpacity="0.0" />
              </linearGradient>
            </defs>
            {[0, 25, 50, 75, 100].map((pct) => {
              const y = 150 - (pct / 100) * 140;
              return (
                <line
                  key={pct}
                  x1={0}
                  y1={y}
                  x2={600}
                  y2={y}
                  stroke={pct === 0 || pct === 100 ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.05)'}
                  strokeDasharray={pct === 0 ? undefined : '4 4'}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
            {memArea && <polygon fill="url(#memAreaGrad)" points={memArea} />}
            {gpuArea && <polygon fill="url(#gpuAreaGrad)" points={gpuArea} />}
            {cpuArea && <polygon fill="url(#cpuAreaGrad)" points={cpuArea} />}
            {cpuPoints && (
              <polyline
                fill="none"
                stroke={cpuTone}
                strokeWidth="2.2"
                vectorEffect="non-scaling-stroke"
                points={cpuPoints}
              />
            )}
            {gpuPoints && (
              <polyline
                fill="none"
                stroke={gpuTone}
                strokeWidth="2"
                strokeDasharray="5 3"
                vectorEffect="non-scaling-stroke"
                points={gpuPoints}
              />
            )}
            {memPoints && (
              <polyline
                fill="none"
                stroke={memTone}
                strokeWidth="1.8"
                vectorEffect="non-scaling-stroke"
                points={memPoints}
              />
            )}
          </svg>
        </div>
      </div>

      {/* Bottom Row: Top 5 High-Load Processes (Task Manager) */}
      <div className="card">
        <div className="card-header" style={{ marginBottom: 8 }}>
          <div className="card-title">高負荷プロセス TOP 5</div>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>CPU / メモリ消費上位プロセス</span>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="sys-proc-table">
            <thead>
              <tr>
                <th>プロセス名</th>
                <th style={{ textAlign: 'right' }}>CPU使用率</th>
                <th style={{ textAlign: 'right' }}>メモリ使用量</th>
                <th style={{ textAlign: 'right', width: 92 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {processes.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '16px 8px' }}>
                    プロセス情報を収集中...
                  </td>
                </tr>
              ) : (
                processes.map((proc) => (
                  <tr key={proc.pid}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{proc.name}</span>
                        <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                          PID {proc.pid}
                        </span>
                      </div>
                    </td>
                    <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums', color: proc.cpuPercent >= 50 ? 'var(--warning)' : 'var(--text-primary)' }}>
                      {proc.cpuPercent.toFixed(1)}%
                    </td>
                    <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums', color: 'var(--text-secondary)' }}>
                      {proc.memoryMb >= 1024
                        ? `${(proc.memoryMb / 1024).toFixed(2)} GB`
                        : `${Math.round(proc.memoryMb)} MB`}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {(() => {
                        const isProtected = proc.pid <= 4 || PROTECTED_PROC_SET.has(proc.name.toLowerCase());
                        return (
                          <button
                            type="button"
                            className="ghost-btn danger"
                            style={{ minWidth: 56, height: 32, padding: '0 10px', opacity: isProtected ? 0.35 : 1, cursor: isProtected ? 'not-allowed' : 'pointer' }}
                            disabled={isProtected || killingPid === proc.pid}
                            onClick={() => void handleKillProcess(proc.pid, proc.name)}
                            title={isProtected ? 'システム重要プロセスのため終了不可' : `${proc.name} (PID ${proc.pid}) を終了`}
                          >
                            <Skull size={12} />
                            <span>{killingPid === proc.pid ? '...' : isProtected ? '保護' : '終了'}</span>
                          </button>
                        );
                      })()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
