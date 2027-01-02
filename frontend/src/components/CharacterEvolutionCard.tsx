"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import { SeasonStatus } from "@/lib/api";
import { SEASONAL_RANKS, SUB_LEVEL_COLORS, getRankImagePath } from "@/lib/constants";

interface CharacterEvolutionCardProps {
  season: SeasonStatus;
  reducedMotion: boolean;
}

export default function CharacterEvolutionCard({
  season,
  reducedMotion,
}: CharacterEvolutionCardProps) {
  const [sliderStep, setSliderStep] = useState<number>(season.season_step);

  const rankIndex = Math.min(5, Math.max(0, Math.floor((sliderStep - 1) / 5)));
  const subLevel = ((sliderStep - 1) % 5) + 1;
  const inspectedRank = SEASONAL_RANKS[rankIndex];
  const levelMeta = SUB_LEVEL_COLORS[subLevel - 1] ?? SUB_LEVEL_COLORS[0];
  const isLocked = sliderStep > season.season_step;

  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm dark:border-slate-800/80 dark:bg-[#0b1120] sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div>
          <p className="text-[11px] font-mono uppercase tracking-wider text-sky-600 dark:text-sky-400">
            {season.season_label}
          </p>
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            Seasonal Character Evolution
          </h3>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
          Current: Rank {season.rank_number} ({season.rank_code}) · Lv {season.sub_level}/5
        </div>
      </div>

      {/* Character frame with background charge aura; protagonist color unchanged */}
      <div className="relative h-[300px] w-full overflow-hidden rounded-xl border border-slate-200 bg-[#090d16] dark:border-white/10 sm:h-[340px]">
        {!isLocked && (
          <div
            className="pointer-events-none absolute inset-0 transition-all duration-700"
            style={{
              opacity: reducedMotion ? 0.16 : 0.14 + subLevel * 0.06,
              background: `radial-gradient(circle at 50% 42%, ${levelMeta.hex} 0%, transparent 72%)`,
            }}
          />
        )}

        <img
          src={getRankImagePath(inspectedRank.code, subLevel, inspectedRank.imagePath)}
          alt={`Rank ${inspectedRank.rankNumber} ${inspectedRank.title}`}
          style={{
            filter: isLocked ? "blur(3px)" : "none",
          }}
          className={`relative z-[1] h-full w-full object-cover object-top transition-transform duration-300 ${
            isLocked ? "scale-[1.03]" : ""
          }`}
        />

        <div className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-t from-[#090b0e]/85 via-transparent to-transparent" />

        {isLocked && (
          <div className="pointer-events-none absolute inset-0 z-[3] flex flex-col items-center justify-center p-4 text-center">
            <div className="mb-1.5 flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-slate-950/70 shadow-lg">
              <Lock className="h-5 w-5 text-white" />
            </div>
            <p className="rounded-full bg-slate-950/65 px-3 py-1 text-xs font-medium text-white shadow">
              Unlocks at Rank {inspectedRank.rankNumber} · Level {subLevel}
            </p>
          </div>
        )}

        <div className="absolute right-3.5 bottom-3 left-3.5 z-[3] space-y-2">
          <div className="flex items-end justify-between gap-2">
            <div>
              <p className="font-mono text-[11px] text-slate-300">
                Rank {inspectedRank.rankNumber} ({inspectedRank.code}) · Level {subLevel}/5
              </p>
              <h4 className="text-lg font-semibold text-white">
                {inspectedRank.title}
              </h4>
            </div>
            <span className="font-mono text-[11px] text-slate-300">
              {levelMeta.label}
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1">
            {[1, 2, 3, 4, 5].map((pip) => {
              const pipColor = SUB_LEVEL_COLORS[pip - 1]?.hex ?? "#38bdf8";
              return (
                <div
                  key={pip}
                  className="h-1 rounded-full transition-colors"
                  style={{
                    backgroundColor:
                      !isLocked && pip <= subLevel
                        ? pipColor
                        : "rgba(255,255,255,0.16)",
                  }}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Single Slider across Ranks 1-6 (30 seasonal steps) */}
      <div className="mt-4 space-y-2">
        <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
          <span>
            Inspect Rank {inspectedRank.rankNumber} · Lv {subLevel}
          </span>
          <span className="font-mono text-[11px]">
            Step {sliderStep} / 30
          </span>
        </div>
        <input
          type="range"
          min={1}
          max={30}
          value={sliderStep}
          onChange={(e) => setSliderStep(Number(e.target.value))}
          className="h-2 w-full cursor-pointer accent-sky-500"
        />
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {inspectedRank.outfitSpec} Seasonal Rank restarts at Rank 1 every 3 months; your Lifetime Level remains permanent.
        </p>
      </div>
    </div>
  );
}
