const MODULE_CACHE = new Map<string, unknown>();
const SS_PREFIX = "arise_mc_v1:";

function tokenKey(token: string, slot: string): string {
  const prefix = token.slice(-16);
  return `${prefix}:${slot}`;
}

export function getCachedData<T>(token: string, slot: string): T | null {
  const k = tokenKey(token, slot);
  const mem = MODULE_CACHE.get(k);
  if (mem !== undefined) return mem as T;
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(`${SS_PREFIX}${k}`);
      if (raw) {
        const parsed = JSON.parse(raw) as T;
        MODULE_CACHE.set(k, parsed);
        return parsed;
      }
    } catch {
      // Ignore storage quota or JSON parse failures
    }
  }
  return null;
}

export function setCachedData<T>(token: string, slot: string, value: T): T {
  const k = tokenKey(token, slot);
  MODULE_CACHE.set(k, value);
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(`${SS_PREFIX}${k}`, JSON.stringify(value));
    } catch {
      // Ignore sessionStorage quota limits
    }
  }
  return value;
}

export function clearCachedData(): void {
  MODULE_CACHE.clear();
  if (typeof window !== "undefined") {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const k = window.sessionStorage.key(i);
        if (k && k.startsWith(SS_PREFIX)) keysToRemove.push(k);
      }
      for (const k of keysToRemove) {
        window.sessionStorage.removeItem(k);
      }
    } catch {
      // Ignore storage errors
    }
  }
}

export function isCooldownFresh(token: string, slot: string, ttlMs: number): boolean {
  const ts = MODULE_CACHE.get(tokenKey(token, `__cd:${slot}`));
  return typeof ts === "number" && Date.now() - ts < ttlMs;
}

export function markCooldown(token: string, slot: string): void {
  MODULE_CACHE.set(tokenKey(token, `__cd:${slot}`), Date.now());
}
