"use client";

import { Attributes } from "@/lib/api";

interface AttributeRadarChartProps {
  attributes: Attributes;
}

const AXES: { key: keyof Attributes; short: string; label: string }[] = [
  { key: "strength", short: "STR", label: "Strength" },
  { key: "focus", short: "FOC", label: "Focus" },
  { key: "discipline", short: "DIS", label: "Discipline" },
  { key: "wisdom", short: "WIS", label: "Wisdom" },
  { key: "confidence", short: "CON", label: "Confidence" },
];

export default function AttributeRadarChart({
  attributes,
}: AttributeRadarChartProps) {
  const size = 250;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 82;
  const levels = [0.25, 0.5, 0.75, 1];
  const rawMax = Math.max(
    50,
    ...AXES.map((a) => attributes[a.key] || 0)
  );
  const scaleMax = Math.ceil(rawMax / 25) * 25;

  const angleFor = (idx: number) =>
    (-Math.PI / 2) + (idx * 2 * Math.PI) / AXES.length;

  const pointAt = (idx: number, ratio: number) => {
    const a = angleFor(idx);
    return {
      x: cx + Math.cos(a) * maxR * ratio,
      y: cy + Math.sin(a) * maxR * ratio,
    };
  };

  const dataPoints = AXES.map((ax, idx) => {
    const ratio = Math.min(1, Math.max(0.08, (attributes[ax.key] || 0) / scaleMax));
    return pointAt(idx, ratio);
  });

  const dataPolygon = dataPoints
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

  return (
    <div className="flex flex-col items-center">
      <div className="relative w-full max-w-[260px]">
        <svg viewBox={`0 0 ${size} ${size}`} className="h-auto w-full overflow-visible">
          <defs>
            <linearGradient id="ariseRadarFill" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.48" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0.32" />
            </linearGradient>
          </defs>

          {/* Concentric pentagon web rings */}
          {levels.map((lvl) => {
            const pts = AXES.map((_, idx) => pointAt(idx, lvl))
              .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
              .join(" ");
            return (
              <polygon
                key={lvl}
                points={pts}
                fill="none"
                className="stroke-slate-300/80 dark:stroke-sky-400/20"
                strokeWidth="1"
              />
            );
          })}

          {/* Radial spokes */}
          {AXES.map((ax, idx) => {
            const outer = pointAt(idx, 1);
            return (
              <line
                key={ax.key}
                x1={cx}
                y1={cy}
                x2={outer.x}
                y2={outer.y}
                className="stroke-slate-300/75 dark:stroke-sky-400/20"
                strokeWidth="1"
              />
            );
          })}

          {/* Filled attribute spider-web polygon */}
          <polygon
            points={dataPolygon}
            fill="url(#ariseRadarFill)"
            stroke="#38bdf8"
            strokeWidth="2"
            strokeLinejoin="round"
          />

          {/* Vertex nodes + labels */}
          {AXES.map((ax, idx) => {
            const p = dataPoints[idx];
            const labelPos = pointAt(idx, 1.24);
            const val = attributes[ax.key];
            return (
              <g key={ax.key}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r="4"
                  className="fill-sky-400 stroke-white dark:stroke-slate-950"
                  strokeWidth="1.5"
                />
                <text
                  x={labelPos.x}
                  y={labelPos.y - 3}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="fill-slate-700 font-mono text-[10px] font-semibold uppercase tracking-wider dark:fill-sky-200"
                >
                  {ax.short}
                </text>
                <text
                  x={labelPos.x}
                  y={labelPos.y + 9}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="fill-sky-600 font-mono text-[10px] font-bold dark:fill-cyan-400"
                >
                  {val}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
