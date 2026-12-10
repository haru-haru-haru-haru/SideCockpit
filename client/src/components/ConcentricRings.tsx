import React from 'react';

interface ConcentricRingsProps {
  cpu: number;
  gpu: number;
  memory: number;
  size?: number;
}

function ringStrokeColor(value: number, normalColor: string): string {
  if (value >= 92) return '#EF4444';
  if (value >= 80) return '#F59E0B';
  return normalColor;
}

export const ConcentricRings: React.FC<ConcentricRingsProps> = ({ cpu, gpu, memory, size = 94 }) => {
  const vb = 94;
  const center = vb / 2;
  const stroke = 6.5;

  const rings = [
    { value: cpu, r: 38, color: ringStrokeColor(cpu, '#3B82F6') },
    { value: gpu, r: 28.5, color: ringStrokeColor(gpu, '#93C5FD') },
    { value: memory, r: 19, color: ringStrokeColor(memory, 'rgba(243, 244, 246, 0.72)') }
  ];

  return (
    <svg width={size} height={size} viewBox={`0 0 ${vb} ${vb}`} style={{ flexShrink: 0 }}>
      {rings.map((ring, idx) => {
        const c = 2 * Math.PI * ring.r;
        const clamped = Math.max(0, Math.min(100, ring.value));
        const offset = c * (1 - Math.max(0.02, clamped / 100));
        return (
          <g key={idx} transform={`rotate(-90 ${center} ${center})`}>
            <circle
              cx={center}
              cy={center}
              r={ring.r}
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth={stroke}
            />
            <circle
              cx={center}
              cy={center}
              r={ring.r}
              fill="none"
              stroke={ring.color}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={c}
              strokeDashoffset={offset}
              style={{ transition: 'stroke-dashoffset 0.5s ease' }}
            />
          </g>
        );
      })}
    </svg>
  );
};
