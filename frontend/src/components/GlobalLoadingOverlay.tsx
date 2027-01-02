"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { AlertCircle, X } from "lucide-react";
import {
  clearGlobalError,
  getLoadingSnapshot,
  subscribeLoading,
} from "@/lib/loadingBus";

export default function GlobalLoadingOverlay() {
  const { activeCount, label, errorMessage } = useSyncExternalStore(
    subscribeLoading,
    getLoadingSnapshot,
    getLoadingSnapshot
  );
  const [slowNotice, setSlowNotice] = useState(false);

  useEffect(() => {
    if (activeCount <= 0) {
      setSlowNotice(false);
      return;
    }
    const timer = setTimeout(() => setSlowNotice(true), 4000);
    return () => clearTimeout(timer);
  }, [activeCount]);

  return (
    <>
      {activeCount > 0 && (
        <div
          className="fixed inset-0 z-[120] flex flex-col items-center justify-center bg-[#050811]/80 px-4 backdrop-blur-md"
          role="status"
          aria-live="polite"
          aria-busy="true"
        >
          <div className="flex w-full max-w-xs flex-col items-center gap-4 rounded-3xl border border-sky-400/25 bg-[#0b1120]/95 px-6 py-7 text-center shadow-2xl shadow-sky-500/15">
            <div className="relative flex h-16 w-16 items-center justify-center">
              <div className="absolute inset-0 animate-spin rounded-full border-2 border-sky-500/25 border-t-sky-400 border-r-cyan-400" />
              <img
                src="/logo.png"
                alt="ARISE"
                className="h-10 w-10 rounded-xl border border-sky-400/30 object-cover"
              />
            </div>

            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">{label}</p>
              <p className="font-mono text-[11px] text-sky-300/80">
                {slowNotice
                  ? "Waking up ARISE server, please wait..."
                  : "Please wait — syncing your data"}
              </p>
            </div>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="fixed top-4 right-4 left-4 z-[130] mx-auto flex max-w-md items-start justify-between gap-2.5 rounded-2xl border border-rose-500/40 bg-[#1a0b12]/95 px-4 py-3 text-xs text-rose-200 shadow-2xl backdrop-blur-md sm:left-auto">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={clearGlobalError}
            className="cursor-pointer rounded p-0.5 text-rose-300 hover:text-white"
            aria-label="Dismiss error"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </>
  );
}
