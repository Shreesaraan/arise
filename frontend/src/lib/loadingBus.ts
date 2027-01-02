export interface LoadingSnapshot {
  activeCount: number;
  label: string;
  errorMessage: string | null;
}

type Listener = () => void;

const listeners = new Set<Listener>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const activeOverlayLabels: string[] = [];

let snapshot: LoadingSnapshot = {
  activeCount: 0,
  label: "Syncing with ARISE...",
  errorMessage: null,
};

let errorTimer: ReturnType<typeof setTimeout> | null = null;

function emit() {
  snapshot = {
    activeCount: activeOverlayLabels.length,
    label:
      activeOverlayLabels[activeOverlayLabels.length - 1] ?? "Syncing with ARISE...",
    errorMessage: snapshot.errorMessage,
  };
  listeners.forEach((l) => l());
}

export function subscribeLoading(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLoadingSnapshot(): LoadingSnapshot {
  return snapshot;
}

export function clearGlobalError() {
  if (errorTimer) {
    clearTimeout(errorTimer);
    errorTimer = null;
  }
  if (snapshot.errorMessage !== null) {
    snapshot = { ...snapshot, errorMessage: null };
    listeners.forEach((l) => l());
  }
}

export function notifyGlobalError(message: string) {
  if (errorTimer) clearTimeout(errorTimer);
  snapshot = { ...snapshot, errorMessage: message };
  listeners.forEach((l) => l());
  errorTimer = setTimeout(() => {
    clearGlobalError();
  }, 6000);
}

export function inferActionLabel(method: string, path: string): string {
  const m = method.toUpperCase();
  if (m === "DELETE") {
    return path.includes("/users/me") ? "Scheduling account deletion..." : "Deleting...";
  }
  if (path.includes("/auth/login")) return "Signing in...";
  if (path.includes("/auth/signup")) return "Creating account...";
  if (path.includes("/auth/")) return "Authenticating...";
  if (path.includes("/onboarding")) return "Setting up your profile...";
  if (path.includes("/recover")) return "Restoring your account...";
  if (path.includes("/refresh-prices")) return "Refreshing market prices...";
  if (path.includes("/strava/sync")) return "Syncing Strava activities...";
  if (path.includes("/import")) return "Importing transactions...";
  if (m === "PATCH" || m === "PUT") return "Updating...";
  if (path.includes("/toggle")) return "Updating progress...";
  return "Saving changes...";
}

export function runTrackedRequest<T>(
  options: {
    key?: string;
    label?: string;
    showOverlay?: boolean;
    deduplicate?: boolean;
    reportError?: boolean;
  },
  fn: () => Promise<T>
): Promise<T> {
  const {
    key,
    label = "Syncing with ARISE...",
    showOverlay = true,
    deduplicate = true,
    reportError = true,
  } = options;

  if (deduplicate && key && inFlightRequests.has(key)) {
    return inFlightRequests.get(key) as Promise<T>;
  }

  if (showOverlay) {
    activeOverlayLabels.push(label);
    emit();
  }

  const runPromise = (async () => {
    try {
      return await fn();
    } catch (err) {
      if (reportError) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : "Something went wrong. Please try again.";
        notifyGlobalError(msg);
      }
      throw err;
    } finally {
      if (deduplicate && key) {
        inFlightRequests.delete(key);
      }
      if (showOverlay) {
        const idx = activeOverlayLabels.lastIndexOf(label);
        if (idx >= 0) activeOverlayLabels.splice(idx, 1);
        else if (activeOverlayLabels.length > 0) activeOverlayLabels.pop();
        emit();
      }
    }
  })();

  if (deduplicate && key) {
    inFlightRequests.set(key, runPromise);
  }

  return runPromise;
}

export function runWithOverlay<T>(
  label: string,
  fn: () => Promise<T>,
  dedupKey?: string
): Promise<T> {
  return runTrackedRequest(
    {
      key: dedupKey,
      label,
      showOverlay: true,
      deduplicate: Boolean(dedupKey),
      reportError: false,
    },
    fn
  );
}
