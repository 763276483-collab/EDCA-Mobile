import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { clearScopeCache, loadCachedMemorySnapshot, saveCachedMemories } from "./localCache";
import { mobileApi, type MemoryItem } from "./mobileClient";
import {
  FULL_RECHECK_MS, MANIFEST_RECHECK_MS, isMemoryDenied, readableMemories, syncMemoryRows,
} from "./memorySync";

interface Options {
  cacheKey: string;
  revoked: boolean;
  active: boolean;
  connected: boolean;
  revision: number;
  allowed: ReadonlySet<string>;
  onDenied: () => void;
  onCheckSpaces: (allowed: ReadonlySet<string>) => Promise<boolean>;
}

// One instance per desktop profile. In-flight work is invalidated before a
// profile or permission change can be reflected in a subsequent render.
export function useMemorySync({cacheKey, revoked, active, connected, revision, allowed, onDenied, onCheckSpaces}: Options) {
  const [rows, setRows] = useState<MemoryItem[]>([]);
  const current = useRef<MemoryItem[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [incomplete, setIncomplete] = useState(false);
  const [error, setError] = useState("");
  const [syncedAt, setSyncedAt] = useState(0);
  const [epoch, setEpoch] = useState(0);
  const fullAt = useRef(0);
  const lastRead = useRef(0);
  const appliedRevision = useRef(revision);
  const generation = useRef(0);
  const inFlight = useRef(false);
  const alive = useRef(false);
  const transport = useRef<AbortController | null>(null);

  const replace = useCallback((next: MemoryItem[], persist: boolean) => {
    current.current = next;
    setRows(next);
    if (persist && cacheKey) return saveCachedMemories(cacheKey, next, fullAt.current);
  }, [cacheKey]);

  const invalidate = useCallback(() => {
    ++generation.current;
    transport.current?.abort();
    inFlight.current = false;
    setBusy(false);
    setProgress("");
    setEpoch(v => v+1);
  }, []);

  useLayoutEffect(() => {
    alive.current = !revoked;
    if (revoked) {
      invalidate();
      replace([], false);
      fullAt.current = lastRead.current = 0;
      setSyncedAt(0);
      setReady(false);
      setIncomplete(false);
      setError("");
    }
    return () => {
      alive.current = false;
      ++generation.current;
      transport.current?.abort();
      inFlight.current = false;
    };
  }, [cacheKey, revoked, invalidate, replace]);

  const deny = useCallback(() => {
    if (!alive.current) return;
    alive.current = false;
    invalidate();
    replace([], false);
    if (cacheKey) void clearScopeCache(cacheKey, "memory");
    onDenied();
  }, [cacheKey, invalidate, replace, onDenied]);

  useEffect(() => {
    if (!active || revoked || ready) return;
    let cancelled = false;
    void loadCachedMemorySnapshot(cacheKey).then(snapshot => {
      if (cancelled || !alive.current) return;
      if (snapshot && !current.current.length) {
        try {
          const cached = readableMemories(snapshot.data, allowed);
          replace(cached, false);
          setSyncedAt(snapshot.syncedAt || 0);
          fullAt.current = snapshot.fullAt ?? snapshot.syncedAt ?? 0;
        } catch {
          // A legacy or damaged entry must not block a clean read on reconnect.
          setError("本机缓存无法读取，请连接电脑重新同步");
        }
      }
      setReady(true);
    });
    return () => { cancelled = true; };
  }, [cacheKey, ready, active, revoked, replace, allowed]);

  const sync = useCallback(async (manual = false) => {
    if (!active || !connected || !ready || revoked || !alive.current || document.hidden) return;
    if (!manual && !allowed.size) return;
    const dirty = appliedRevision.current !== revision;
    const now = Date.now();
    const elapsed = now - lastRead.current;
    if (!manual && !dirty && (inFlight.current || (elapsed >= 0 && elapsed < MANIFEST_RECHECK_MS))) return;
    const request = ++generation.current;
    transport.current?.abort();
    const controller = transport.current = new AbortController();
    const valid = () => alive.current && !controller.signal.aborted && request === generation.current;
    const before = current.current;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setProgress("");
    try {
      // A scope change remounts this reader. Only its successor may fetch data.
      if (manual && (!await onCheckSpaces(allowed) || !valid() || !allowed.size)) return;
      const result = await syncMemoryRows(mobileApi, before, {
        valid, allowed, signal: controller.signal,
        full: manual || dirty || now < fullAt.current || now - fullAt.current >= FULL_RECHECK_MS,
        onPruned: rows => {
          if (!valid()) return;
          setIncomplete(true);
          setEpoch(n => n+1);
          return replace(rows, true);
        },
        onProgress: (done,total) => { if (valid()) setProgress(done + " / " + total); },
      });
      if (!valid()) return;
      const time = Date.now();
      if (result.full) fullAt.current = time;
      if (result.rows !== before) void replace(result.rows, true);
      setIncomplete(false);
      lastRead.current = time;
      appliedRevision.current = revision;
      setSyncedAt(time);
      if (result.rows !== before) setEpoch(n => n+1);
    } catch (e: any) {
      if (!valid()) return;
      if (isMemoryDenied(e)) { deny(); return; }
      setError(e?.message || "同步未完成，正在显示手机缓存");
    } finally {
      if (valid()) {
        inFlight.current = false;
        setBusy(false);
        setProgress("");
      }
    }
  }, [active, connected, ready, revoked, revision, allowed, deny, replace, onCheckSpaces]);

  useEffect(() => {
    if (!connected || !active) {
      invalidate();
      lastRead.current = 0;
      return;
    }
    if (!active || revoked || !ready) return;
    const refresh = () => { if (!document.hidden) void sync(); };
    refresh();
    const timer = window.setInterval(refresh, 31000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active, connected, ready, revoked, sync, invalidate]);

  const commit = useCallback((edit: (prev: MemoryItem[]) => MemoryItem[], needsRefresh = false) => {
    if (!alive.current) return;
    invalidate();
    void replace(edit(current.current), true);
    if (needsRefresh) { setIncomplete(true); lastRead.current = 0; }
    setError("");
  }, [invalidate, replace]);

  return { rows, ready, busy, progress, syncedAt, error, setError, epoch, sync, commit, deny, alive, incomplete };
}
