import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid, BarChart3, Cloud, Moon, Sparkles, Sun, Users } from "lucide-react";
import { App as CapApp } from "@capacitor/app";
import { StatusBar, Style } from "@capacitor/status-bar";
import { Capacitor } from "@capacitor/core";
import { AppearanceContext, initialAppearance } from "./appearance";
import { loadServerConfig, manualCacheKey, mobileApi } from "./api/mobileClient";
import { clearScopeCache, clearSignedOutMemory, loadCachedSpaces, saveCachedSpaces } from "./api/localCache";
import { isMemoryDenied } from "./api/memorySync";
import { sameSpaces, type MemorySpace } from "./api/memorySpaces";
import { type LinkPhase, phaseHint } from "./api/linkPhase";
import type { RailAction } from "./api/railActions";
import { EdcaTsnet, type TsnetPeerInfo } from "./api/tsnetPlugin";
import { getPeerAddress, getSelectableDesktopPeers, loadTsnetPrefs, saveTsnetPrefs } from "./api/tsnetPrefs";
import type {Draft} from "./components/SmartChat";
import { GroupChatMobilePage } from "./pages/GroupChatMobilePage";
import { ServerSettingsPage } from "./pages/ServerSettingsPage";

const MobileTools=React.lazy(()=>import("./study/MobileTools"));
const MemoriesPage = React.lazy(() => import("./pages/MemoriesPage").then(m => ({default:m.MemoriesPage})));
const UsageMobilePage = React.lazy(() => import("./pages/UsageMobilePage").then(m => ({default:m.UsageMobilePage})));
type NavKey = "tools" | "memories" | "groups" | "usage" | "connect";

function computeCacheKey(): string {
  const prefs = loadTsnetPrefs();
  if (prefs.mode === "tsnet") {
    return !prefs.mockMode && prefs.selectedPeerId ? `tsnet:${prefs.selectedPeerId}` : "";
  }
  return manualCacheKey();
}

function getInitialNav(): NavKey {
  const prefs = loadTsnetPrefs();
  if (prefs.mode === "tsnet") {
    return prefs.selectedPeerId && prefs.autoConnectEnabled ? "groups" : "connect";
  }
  return loadServerConfig().baseUrl ? "groups" : "connect";
}

export const App: React.FC = () => {
  const [nav, setNav] = useState<NavKey>(getInitialNav);
  const [seenMemories, setSeenMemories] = useState(false);
  const [seenUsage, setSeenUsage] = useState(false);
  useEffect(() => {
    if (nav === "memories") setSeenMemories(true);
    if (nav === "usage") setSeenUsage(true);
  }, [nav]);
  const [preference, setTheme] = useState(initialAppearance);
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const theme = preference || (systemDark ? "dark" : "light");
  useEffect(() => {
    if (preference) return;
    const system = matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemDark(system.matches);
    system.addEventListener("change", sync);
    return () => system.removeEventListener("change", sync);
  }, [preference]);
  const [connected, setConnected] = useState(false);
  const [scopes, setScopes] = useState<string[]>([]);
  const [transportMode, setTransportMode] = useState<"tsnet" | "manual">(() => loadTsnetPrefs().mode);
  const [activePeerId, setActivePeerId] = useState<string>(() => loadTsnetPrefs().selectedPeerId);
  const [activeDeviceRole, setActiveDeviceRole] = useState<"host" | "client" | "">("");
  const [activeFailover, setActiveFailover] = useState(false);
  const [autoFailedOverFrom, setAutoFailedOverFrom] = useState<string>("");
  const [peers, setPeers] = useState<TsnetPeerInfo[]>([]);
  const [pendingOpenGroup, setPendingOpenGroup] = useState<{ peerId: string; groupId: string } | null>(null);
  const [cacheKey, setCacheKey] = useState<string>(computeCacheKey);
  const peersRef = useRef<TsnetPeerInfo[]>([]);
  peersRef.current = peers;
  const failoverInProgressRef = useRef(false);
  const [connectionVersion, setConnectionVersion] = useState(0);
  const [waitingForGrant, setWaitingForGrant] = useState(false);
  const [authResolved, setAuthResolved] = useState(false);
  // A rejected computer must not suspend another computer's offline reader.
  const [deniedProfiles, setDeniedProfiles] = useState<ReadonlySet<string>>(() => new Set());
  const memoryDenied = deniedProfiles.has(cacheKey);
  const markMemoryDenied = useCallback((key: string, denied: boolean) => {
    if (!key) return;
    setDeniedProfiles(previous => {
      if (previous.has(key) === denied) return previous;
      const next = new Set(previous);
      if (denied) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const [manualDenied, setManualDenied] = useState(false);
  const spacesVersion = useRef(0);
  const [connectError, setConnectError] = useState("正在检查电脑连接…");
  const [spaces, setSpaces] = useState<MemorySpace[] | null>(null);
  const draftsByPeer=useRef(new Map<string,Map<string,Draft>>());
  const chatDrafts=useMemo(()=>{
    const all=draftsByPeer.current;
    const peerDrafts=all.get(cacheKey)||new Map<string,Draft>();
    all.set(cacheKey,peerDrafts);
    if(all.size>8)all.delete(all.keys().next().value!);
    return peerDrafts;
  },[cacheKey]);
  const [memoryRevision, setMemoryRevision] = useState(0);
  useEffect(()=>{
    const changed=()=>setMemoryRevision(n=>n+1);
    window.addEventListener("edca-memory-changed",changed);
    return ()=>window.removeEventListener("edca-memory-changed",changed);
  },[]);
  const [openAddTrigger, setOpenAddTrigger] = useState(0);
  const consumeQuickAdd = useCallback(() => setOpenAddTrigger(0), []);
  useEffect(() => { setOpenAddTrigger(0); }, [cacheKey]);
  const [backToast, setBackToast] = useState("");
  const [railActionsMap, setRailActionsMap] = useState<Record<NavKey, RailAction[]>>({
    memories: [],
    groups: [],
    usage: [],
    tools: [],
    connect: [],
  });
  const navRef = useRef<NavKey>(nav);
  navRef.current = nav;
  const navHistoryRef = useRef<NavKey[]>([]);
  const pageBackHandlersRef = useRef<Partial<Record<NavKey, () => boolean>>>({});
  const lastExitAttemptRef = useRef(0);
  const backToastTimerRef = useRef<number | undefined>(undefined);

  const switchNav = useCallback((next: NavKey) => {
    setNav((prev) => {
      if (prev !== next) {
        const hist = navHistoryRef.current.filter((k) => k !== next);
        hist.push(prev);
        navHistoryRef.current = hist.slice(-6);
      }
      return next;
    });
  }, []);

  const registerMemoriesBack = useCallback((fn: (() => boolean) | null) => {
    if (fn) pageBackHandlersRef.current.memories = fn;
    else delete pageBackHandlersRef.current.memories;
  }, []);
  const registerGroupsBack = useCallback((fn: (() => boolean) | null) => {
    if (fn) pageBackHandlersRef.current.groups = fn;
    else delete pageBackHandlersRef.current.groups;
  }, []);
  const registerToolsBack=useCallback((fn:(()=>boolean)|null)=>{if(fn)pageBackHandlersRef.current.tools=fn;else delete pageBackHandlersRef.current.tools},[]);
  const registerUsageBack = useCallback((fn: (() => boolean) | null) => {
    if (fn) pageBackHandlersRef.current.usage = fn;
    else delete pageBackHandlersRef.current.usage;
  }, []);
  const registerConnectBack = useCallback((fn: (() => boolean) | null) => {
    if (fn) pageBackHandlersRef.current.connect = fn;
    else delete pageBackHandlersRef.current.connect;
  }, []);

  const setMemoriesRailActions = useCallback(
    (actions: RailAction[]) => setRailActionsMap((prev) => ({ ...prev, memories: actions })),
    []
  );
  const setGroupsRailActions = useCallback(
    (actions: RailAction[]) => setRailActionsMap((prev) => ({ ...prev, groups: actions })),
    []
  );
  const setUsageRailActions = useCallback(
    (actions: RailAction[]) => setRailActionsMap((prev) => ({ ...prev, usage: actions })),
    []
  );
  const setConnectRailActions = useCallback(
    (actions: RailAction[]) => setRailActionsMap((prev) => ({ ...prev, connect: actions })),
    []
  );
  const handleQuickAddMemory = useCallback(() => {
    switchNav("memories");
    setOpenAddTrigger((n) => n + 1);
  }, [switchNav]);
  const phaseRef = useRef<LinkPhase>("checking");
  const [phase, setPhase] = useState<LinkPhase>("checking");
  const [checking, setChecking] = useState(false);
  const probing = useRef(false);
  const probeSeqRef = useRef(0);
  const transientMissRef = useRef(0);
  const isOnlineRef = useRef(false);
  isOnlineRef.current = connected;

  React.useLayoutEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    const color = theme === "dark" ? "#070A11" : "#F2F8FC";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
    try {
      if (preference) localStorage.setItem("edca_mobile_theme", preference);
    } catch {
      // ignore
    }
    if (Capacitor.isNativePlatform()) {
      void StatusBar.setStyle({ style: theme === "dark" ? Style.Dark : Style.Light });
      void StatusBar.setBackgroundColor({ color });
    }
  }, [theme, preference]);

  const denyMemoryProfile = useCallback((key: string) => {
    if (!key || key !== computeCacheKey()) return;
    // A denial supersedes a previously started health probe.
    ++probeSeqRef.current;
    probing.current = false;
    setChecking(false);
    ++spacesVersion.current;
    markMemoryDenied(key, true);
    setSpaces([]);
    setConnectError("记忆访问已暂停，请在电脑端核对授权");
  }, [markMemoryDenied]);
  const onMemoryDenied = useCallback(() => denyMemoryProfile(cacheKey), [cacheKey, denyMemoryProfile]);

  const spaceRequest = useRef(0);
  const refreshSpaces = useCallback(async (key: string, seq: number, memory: boolean) => {
    const request = ++spaceRequest.current;
    const valid = () => seq === probeSeqRef.current && request === spaceRequest.current && key === computeCacheKey();
    try {
      const result = await mobileApi.spaces();
      if (!valid()) return null;
      ++spacesVersion.current;
      setSpaces(result.spaces); // An empty response revokes every previous grant.
      if (key && memory) {
        await saveCachedSpaces(key, result.spaces);
        if (valid()) markMemoryDenied(key, false);
      }
      return valid() ? result.spaces : null;
    } catch (error) {
      if (!valid()) return null;
      if (memory && isMemoryDenied(error)) {
        denyMemoryProfile(key);
        if (key) await clearScopeCache(key, "memory");
        return null;
      }
      // Keep explicit empty grants, even across a desktop downgrade.
      if ((error as { status?: number })?.status === 404) {
        const cached = await loadCachedSpaces(key);
        if (!valid()) return null;
        const fallback = cached ?? [{ space_id: "personal", name: "个人生活" }];
        ++spacesVersion.current;
        setSpaces(fallback);
        if (key && memory && !cached) await saveCachedSpaces(key, fallback);
        if (memory && valid()) markMemoryDenied(key, false);
        return valid() ? fallback : null;
      }
      // A transient link failure must not expand the previous grant.
      return undefined;
    }
  }, [denyMemoryProfile, markMemoryDenied]);

  const checkMemorySpaces = useCallback(async (allowed: ReadonlySet<string>) => {
    if (!cacheKey || cacheKey !== computeCacheKey()) return false;
    const next = await refreshSpaces(cacheKey, probeSeqRef.current, true);
    return next === undefined || (next !== null && sameSpaces(next, allowed));
  }, [cacheKey, refreshSpaces]);

  const probeConnection = useCallback(async (forceReset = false) => {
    if (probing.current && !forceReset) return;
    probing.current = true;
    setChecking(false);
    const seq = ++probeSeqRef.current;
    try {
    const prefs = loadTsnetPrefs();
    setTransportMode(prefs.mode);
    const nextCacheKey = computeCacheKey();
    setCacheKey(nextCacheKey);

    if (prefs.mode === "tsnet") {
      const peerChanged = prefs.selectedPeerId !== activePeerId;
      if (peerChanged || forceReset) {
        setScopes([]);
        setConnected(false);
        setAuthResolved(false);
        setActivePeerId(prefs.selectedPeerId);
        setConnectionVersion((v) => v + 1);
        setSpaces(null);
      }
      if (prefs.mockMode) {
        setConnected(false);
        setScopes([]);
        setConnectError("模拟模式不支持访问电脑端记忆库或群聊。");
        return;
      }
      if (!prefs.selectedPeerId) {
        setConnected(false);
        setScopes([]);
        setConnectError("请先在「设备互联」中选择已发现的电脑节点。");
        return;
      }
      if (phase !== "ready") {
        setConnected(false);
        setScopes([]);
        setWaitingForGrant(false);
        setConnectError(phaseHint[phase]);
        return;
      }
      try {
        setChecking(true);
        // tsnet mode MUST call health() without cfg override so native transport is used
        const res = await mobileApi.health().catch(async error => {
          // Only retry a read-only check. Never replay writes or override a denial.
          if (!["desktop_unreachable", "link_unavailable"].includes(error?.code)) throw error;
          await new Promise(resolve => window.setTimeout(resolve, 800));
          if (seq !== probeSeqRef.current) throw error;
          return mobileApi.health();
        });
        if (seq !== probeSeqRef.current) return;
        const nextScopes = Array.isArray(res?.scopes) ? res.scopes.filter((s: unknown) => typeof s === "string") : [];
        const ok = Boolean(res?.ok) && nextScopes.length > 0;
        const isWaiting = res?.waitingForGrant === true;
        if (isWaiting || !nextScopes.includes("memory")) markMemoryDenied(nextCacheKey, true);
        setManualDenied(false);
        const devRole = res?.device_role === "client" ? "client" : res?.device_role === "host" ? "host" : "";
        transientMissRef.current = 0;
        setWaitingForGrant(isWaiting);
        setAuthResolved(true);
        setConnected(ok);
        setScopes(nextScopes);
        setActiveDeviceRole(devRole);
        setActiveFailover(Boolean(res?.failover_active));
        if (ok && devRole === "host") {
          setAutoFailedOverFrom("");
          const curPrefs = loadTsnetPrefs();
          if (curPrefs.primaryPeerId !== curPrefs.selectedPeerId) {
            saveTsnetPrefs({ ...curPrefs, primaryPeerId: curPrefs.selectedPeerId });
          }
        }
        setConnectError(ok ? "" : "电脑端尚未授权这台手机访问记忆库或群聊。");
        if (nextCacheKey) {
          if (isWaiting || !nextScopes.includes("memory")) {
            ++spacesVersion.current;
            setSpaces(null);
            void clearScopeCache(nextCacheKey, "memory");
          }
          if (isWaiting || !nextScopes.includes("chat")) {
            draftsByPeer.current.get(nextCacheKey)?.clear();
            void clearScopeCache(nextCacheKey, "chat");
          }
        }
        if (!isWaiting && (nextScopes.includes("memory") || nextScopes.includes("chat"))) {
          await refreshSpaces(nextCacheKey, seq, nextScopes.includes("memory"));
        }
      } catch (e: any) {
        if (seq !== probeSeqRef.current) return;
        if (e?.status === 401 || e?.status === 403) {
          ++spacesVersion.current;
          markMemoryDenied(nextCacheKey, true);
          setAuthResolved(true);
          setSpaces(null);
          draftsByPeer.current.get(nextCacheKey)?.clear();
          if (nextCacheKey) void clearScopeCache(nextCacheKey, "all");
        }
        const transient = ["desktop_unreachable", "link_unavailable", "peer_unavailable"].includes(e?.code);
        if (transient && isOnlineRef.current && transientMissRef.current < 1) {
          transientMissRef.current += 1;
          return;
        }
        setConnected(false);
        setScopes([]);
        setWaitingForGrant(false);
        setActiveDeviceRole("");
        setActiveFailover(false);
        setConnectError(e?.message || "无法通过内嵌私网连接电脑端业务服务。");

        // Automatic Failover: when primary PC is offline/unreachable, automatically fail over to an online authorized secondary PC!
        if (transient && navRef.current==="memories" && !failoverInProgressRef.current) {
          const candidates = getSelectableDesktopPeers(peersRef.current, prefs.selectedPeerId).filter(
            (p) => p.id !== prefs.selectedPeerId && p.online
          );
          if (candidates.length > 0) {
            failoverInProgressRef.current = true;
            void (async () => {
              try {
                for (const alt of candidates) {
                  try {
                    const altRes = await mobileApi.health(undefined, alt.id);
                    const altScopes = Array.isArray(altRes?.scopes) ? altRes.scopes : [];
                    if (altRes?.ok && altScopes.includes("memory")) {
                      const cur = loadTsnetPrefs();
                      if (navRef.current!=="memories" || seq!==probeSeqRef.current || cur.mode !== "tsnet" || cur.selectedPeerId !== prefs.selectedPeerId) return;
                      const addr = getPeerAddress(alt);
                      saveTsnetPrefs({
                        ...cur,
                        primaryPeerId: cur.primaryPeerId || cur.selectedPeerId,
                        selectedPeerId: alt.id,
                        selectedPeerKey: addr,
                        selectedPeerName: alt.hostname || addr,
                      });
                      setAutoFailedOverFrom(cur.primaryPeerId || cur.selectedPeerId);
                      ++spacesVersion.current;
                      setSpaces(null);
                      setAuthResolved(true);
                      setScopes(altScopes);
                      setActivePeerId(alt.id);
                      setCacheKey(`tsnet:${alt.id}`);
                      setConnectionVersion((v) => v + 1);
                      setBackToast("主设备暂不在线，已自动切换至副设备接管服务");
                      window.clearTimeout(backToastTimerRef.current);
                      backToastTimerRef.current = window.setTimeout(() => setBackToast(""), 3600);
                      return;
                    }
                  } catch {
                    // try next candidate
                  }
                }
              } finally {
                failoverInProgressRef.current = false;
              }
            })();
          }
        }
      }
      return;
    }

    // Legacy manual / QR mode
    if (forceReset) {
      setConnectionVersion((v) => v + 1);
      setSpaces(null);
    }
    const cfg = loadServerConfig();
    if (!cfg.baseUrl) {
      setConnected(false);
      setScopes([]);
      setConnectError("");
      return;
    }
    try {
      const manualHealth=await mobileApi.health(cfg);
      if (seq !== probeSeqRef.current) return;
      if (manualHealth?.ok !== true) throw Error("电脑端未返回有效的连接状态");
      const manualScopes: string[] = Array.isArray(manualHealth?.scopes)
        ? manualHealth.scopes
        : (manualHealth?.mobile_control_version>=2?["memory","chat","control"]:["memory","chat"]);
      setManualDenied(false);
      if (!manualScopes.includes("memory")) markMemoryDenied(nextCacheKey, true);
      if (!manualScopes.includes("memory")) {
        ++spacesVersion.current;
        setSpaces(null);
        if (nextCacheKey) void clearScopeCache(nextCacheKey, "memory");
      }
      if (!manualScopes.includes("chat") && nextCacheKey) void clearScopeCache(nextCacheKey, "chat");
      setAuthResolved(true);
      setConnected(true);
      setScopes(manualScopes);
      setConnectError("");
      if (manualScopes.includes("memory") || manualScopes.includes("chat")) {
        await refreshSpaces(nextCacheKey, seq, manualScopes.includes("memory"));
      }
    } catch (e: any) {
      if (seq !== probeSeqRef.current) return;
      setConnected(false);
      setScopes([]);
      if (e?.status === 401 || e?.status === 403) {
        ++spacesVersion.current;
        setSpaces(null);
        setManualDenied(true);
        markMemoryDenied(nextCacheKey, true);
        draftsByPeer.current.get(nextCacheKey)?.clear();
        if (nextCacheKey) void clearScopeCache(nextCacheKey, "all");
      }
      setConnectError(e?.message || "无法访问电脑端地址");
    }
    } finally {
      if (seq === probeSeqRef.current) {
        probing.current = false;
        setChecking(false);
      }
    }
  }, [activePeerId, phase, refreshSpaces, markMemoryDenied]);

  const onPhase = useCallback((next: LinkPhase) => {
    if (phaseRef.current === next) return;
    phaseRef.current = next;
    // Invalidate the last health check before accepting a different native state.
    ++probeSeqRef.current;
    probing.current = false;
    setChecking(false);
    setWaitingForGrant(false);
    setConnectError(phaseHint[next]);
    setPhase(next);
    if (next === "needs_login") {
      // Sign-out is distinct from stopping the private network or losing
      // connectivity. A different account may later select the same peer ID.
      ++spacesVersion.current;
      setSpaces(null);
      markMemoryDenied(computeCacheKey(), true);
      void clearSignedOutMemory();
    }
    if (next !== "ready") {
      setConnected(false);
      setScopes([]);
    }
  }, [markMemoryDenied]);

  useEffect(() => {
    void probeConnection(false);
  }, [probeConnection]);

  // Invalidate old screen state immediately on saving a different manual
  // endpoint or credential, before the new health check finishes.
  useEffect(() => {
    const changed = () => {
      if (loadTsnetPrefs().mode !== "manual") return;
      ++probeSeqRef.current;
      ++spacesVersion.current;
      probing.current = false;
      setConnected(false);
      setScopes([]);
      setAuthResolved(false);
      setWaitingForGrant(false);
      setManualDenied(false);
      setCacheKey(computeCacheKey());
      setSpaces(null);
      setConnectionVersion(v => v+1);
    };
    window.addEventListener("edca-profile-changed", changed);
    return () => window.removeEventListener("edca-profile-changed", changed);
  }, []);

  useEffect(() => {
    const resume = () => {
      if (!document.hidden) void probeConnection();
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, [probeConnection]);

  // Periodically refresh business scopes: fast (6s) while waiting/disconnected, relaxed (25s) once connected
  useEffect(() => {
    const interval = connected ? 25000 : 6000;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const prefs = loadTsnetPrefs();
      if ((prefs.mode === "tsnet" && !prefs.mockMode && prefs.selectedPeerId) ||
          (prefs.mode === "manual" && navRef.current === "memories" && loadServerConfig().baseUrl)) {
        void probeConnection(false);
      }
    }, interval);
    return () => window.clearInterval(timer);
  }, [connected, probeConnection]);

  // 仅在用户主动开启自动连接后，于应用启动时自动恢复内嵌 Tailscale 网络
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const prefs = loadTsnetPrefs();
    if (prefs.mode !== "tsnet" || !prefs.autoConnectEnabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const info = await EdcaTsnet.getEngineInfo();
        if (!cancelled && info.available) {
          await EdcaTsnet.start();
        }
      } catch {
        // 静默忽略启动期自动恢复失败，用户可在「设备互联」页手动重试
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Android edge-swipe / hardware back gesture integration
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let listenerHandle: { remove: () => Promise<void> } | null = null;
    let cancelled = false;

    void CapApp.addListener("backButton", () => {
      const dialogs=document.querySelectorAll<HTMLDialogElement>("dialog.mc-sheet[open]");
      const dialog=dialogs[dialogs.length-1];
      if(dialog){dialog.querySelector<HTMLButtonElement>("header button")?.click();return}
      // 1. Let active page close top-most modal / drawer / detail / subpage
      const handled = pageBackHandlersRef.current[navRef.current]?.();
      if (handled) return;

      // 2. Pop previous tab history if user switched tabs
      if (navHistoryRef.current.length > 0) {
        const prevTab = navHistoryRef.current.pop()!;
        setNav(prevTab);
        return;
      }

      // 3. Double-swipe within 2s minimizes app (keeps background tsnet & task notifications alive)
      const now = Date.now();
      if (now - lastExitAttemptRef.current < 2000) {
        setBackToast("");
        void CapApp.minimizeApp();
        return;
      }
      lastExitAttemptRef.current = now;
      setBackToast("再滑一次返回桌面（保持后台互联）");
      window.clearTimeout(backToastTimerRef.current);
      backToastTimerRef.current = window.setTimeout(() => setBackToast(""), 2000);
    }).then((handle) => {
      if (cancelled) void handle.remove();
      else listenerHandle = handle;
    });

    return () => {
      cancelled = true;
      window.clearTimeout(backToastTimerRef.current);
      if (listenerHandle) void listenerHandle.remove();
    };
  }, []);

  useEffect(() => {
    if (!cacheKey) return;
    let cancelled = false;
    const version = spacesVersion.current;
    void loadCachedSpaces(cacheKey).then((cached) => {
      if (!cancelled && version === spacesVersion.current && cached) {
        setSpaces(cached);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, connectionVersion]);

  const desktopPeers = useMemo(
    () => getSelectableDesktopPeers(peers, activePeerId),
    [peers, activePeerId]
  );

  const handleSelectPeer = useCallback(
    (peer: TsnetPeerInfo, openGroupId?: string) => {
      const addr = getPeerAddress(peer);
      if (!peer.id || !addr) return;
      const cur = loadTsnetPrefs();
      if (peer.id === cur.selectedPeerId) {
        if (openGroupId) setPendingOpenGroup({ peerId: peer.id, groupId: openGroupId });
        return;
      }
      saveTsnetPrefs({
        ...cur,
        selectedPeerId: peer.id,
        selectedPeerKey: addr,
        selectedPeerName: peer.hostname || addr,
      });
      setAutoFailedOverFrom("");
      if (openGroupId) {
        setPendingOpenGroup({ peerId: peer.id, groupId: openGroupId });
      } else {
        setPendingOpenGroup(null);
      }
      setWaitingForGrant(false);
      setScopes([]);
      setConnected(false);
      setActiveDeviceRole("");
      setActiveFailover(false);
      setAuthResolved(false);
      setConnectError("正在切换电脑连接…");
      setActivePeerId(peer.id);
      setCacheKey(`tsnet:${peer.id}`);
      setConnectionVersion((v) => v + 1);
      setSpaces(null);
      void probeConnection(true);
    },
    [probeConnection]
  );

  const onlinePrimaryToRestore = useMemo(() => {
    if (!autoFailedOverFrom || autoFailedOverFrom === activePeerId) return null;
    const p = desktopPeers.find((x) => x.id === autoFailedOverFrom && x.online);
    return p || null;
  }, [autoFailedOverFrom, activePeerId, desktopPeers]);

  const isTsnetMode = transportMode === "tsnet";
  const signedOut = isTsnetMode && phase === "needs_login";
  const memoryRevoked = memoryDenied || signedOut || (isTsnetMode && waitingForGrant);
  const canMemory = connected && scopes.includes("memory") && !memoryRevoked;
  const canChat = connected && scopes.includes("chat") && !signedOut;
  const chatRevoked = isTsnetMode ? (signedOut || waitingForGrant || (authResolved && !scopes.includes("chat")))
    : manualDenied || (connected && !scopes.includes("chat"));
  const statusText = connected
    ? isTsnetMode
      ? activeDeviceRole === "client"
        ? activeFailover
          ? "副机代主"
          : "副电脑"
        : activeDeviceRole === "host"
        ? "主电脑"
        : "已授权"
      : "电脑在线"
    : !isTsnetMode ? "未连接" : waitingForGrant ? "待授权"
    : phase === "starting" || phase === "checking" ? "连接中"
    : phase === "discovering" ? "查找中" : phase === "choose" ? "待选机"
    : phase === "ready" && checking ? "检查中" : "未连接";

  const statusShort = connected
    ? activeDeviceRole === "client"
      ? activeFailover
        ? "代主"
        : "副机"
      : activeDeviceRole === "host"
      ? "主机"
      : "在线"
    : !isTsnetMode ? "离线" : waitingForGrant ? "待授"
    : phase === "starting" || phase === "checking" || phase === "discovering" ? "连接"
    : phase === "choose" ? "选机" : "离线";

  const navItems: Array<{ key: NavKey; label: string; shortLabel: string; icon: React.ReactNode }> = useMemo(
    () => [
      { key: "memories", label: "记忆库", shortLabel: "记忆", icon: <Sparkles size={18} /> },
      { key: "groups", label: "群聊协作", shortLabel: "群聊", icon: <Users size={18} /> },
      { key: "tools", label:"工具库",shortLabel:"工具",icon:<LayoutGrid size={18}/> },
      { key: "usage", label: "用量统计", shortLabel: "用量", icon: <BarChart3 size={18} /> },
      { key: "connect", label: "设备互联", shortLabel: "互联", icon: <Cloud size={18} /> },
    ],
    []
  );

  const activeRailActions = railActionsMap[nav] || [];
  useEffect(()=>{
    function escape(e:KeyboardEvent){
      if(e.key!=="Escape"||document.querySelector("dialog[open]"))return;
      const closer=Array.from(document.querySelectorAll<HTMLButtonElement>(".modal-header button,.mc-drawer-title button")).filter(b=>b.getClientRects().length>0).pop();
      if(closer){e.preventDefault();closer.click()}
    }
    document.addEventListener("keydown",escape);
    const view=window.visualViewport;
    const resize=()=>document.documentElement.style.setProperty("--visible-height", (view?.height||window.innerHeight)+"px");
    resize();
    view?.addEventListener("resize",resize);
    return ()=>{view?.removeEventListener("resize",resize);document.removeEventListener("keydown",escape)};
  },[]);

  return (
    <AppearanceContext.Provider value={theme}>
    <div className="edca-shell">
      {/* Main Content — full height edge-to-edge on Xiaomi 18 Fold outer & inner screens */}
      <main className="edca-main">
        {nav==="tools"&&<React.Suspense fallback={<p>加载工具库…</p>}><MobileTools peer={cacheKey} connected={canChat} register={registerToolsBack}/></React.Suspense>}
        {/* Retain views in memory across offline->online transitions so cached UI renders instantly. */}
        <div style={{ display: nav === "memories" ? "contents" : "none" }}>
          {(seenMemories || nav === "memories") && <React.Suspense fallback={<div className="empty" role="status">加载记忆库…</div>}>
          <MemoriesPage
            active={nav === "memories"}
            revision={memoryRevision}
            key={`mem-${cacheKey}-${connectionVersion}-${Number(memoryRevoked)}`}
            cacheKey={cacheKey}
            revoked={memoryRevoked}
            onDenied={onMemoryDenied}
            onCheckSpaces={checkMemorySpaces}
            spaces={isTsnetMode && phase === "checking" ? [] : spaces ?? []}
            checkingSpaces={spaces === null && checking}
            connected={canMemory}
            connectError={waitingForGrant ? "" : connectError}
            isTsnetMode={isTsnetMode}
            onOpenConnect={() => switchNav("connect")}
            openAddTrigger={openAddTrigger}
            consumeQuickAdd={consumeQuickAdd}
            onRailActions={setMemoriesRailActions}
            onRegisterBackHandler={registerMemoriesBack}
          />
          </React.Suspense>}
        </div>
        <div style={{ display: nav === "groups" ? "contents" : "none" }}>
          <GroupChatMobilePage peerDrafts={chatDrafts}
            active={nav === "groups"}
            onMemorySaved={() => setMemoryRevision(v => v + 1)}
            key={cacheKey+"-"+connectionVersion}
            cacheKey={cacheKey}
            revoked={chatRevoked}
            spaces={spaces ?? [{ space_id: "personal", name: "个人生活" }]}
            connected={canChat}
            canMemory={canMemory}
            canControl={connected && scopes.includes("control")}
            deviceRole={activeDeviceRole}
            isTsnetMode={isTsnetMode}
            connectError={waitingForGrant ? "" : connectError}
            onOpenConnect={() => switchNav("connect")}
            peers={desktopPeers}
            activePeerId={activePeerId}
            onSelectPeer={handleSelectPeer}
            initialGroupId={pendingOpenGroup?.peerId === activePeerId ? pendingOpenGroup.groupId : ""}
            onConsumedInitialGroup={() => setPendingOpenGroup(null)}
            onRailActions={setGroupsRailActions}
            onRegisterBackHandler={registerGroupsBack}
          />
        </div>
        <div style={{ display: nav === "usage" ? "contents" : "none" }}>
          {(seenUsage || nav === "usage") && <React.Suspense fallback={<div className="empty" role="status">加载用量统计…</div>}>
          <UsageMobilePage key={cacheKey}
            active={nav === "usage"}
            connected={canChat}
            connectError={waitingForGrant ? "" : connectError}
            onOpenConnect={() => switchNav("connect")}
            onRailActions={setUsageRailActions}
            onRegisterBackHandler={registerUsageBack}
          />
          </React.Suspense>}
        </div>
        {/* Preserve the status monitor across tab switches. */}
        <div style={{ display: nav === "connect" ? "contents" : "none" }}>
          <ServerSettingsPage
            onPhase={onPhase}
            checking={checking}
            onRefresh={probeConnection}
            businessScopes={scopes}
            businessConnected={connected}
            businessError={phase === "ready" && checking && !waitingForGrant ? "" : connectError}
            waitingForGrant={waitingForGrant}
            canMemory={canMemory}
            activePeerId={activePeerId}
            onPeersChange={setPeers}
            onQuickAddMemory={handleQuickAddMemory}
            onRailActions={setConnectRailActions}
            onRegisterBackHandler={registerConnectBack}
            onConnected={({ ok, scopes: nextScopes, resetData }) => {
              if (resetData) {
                setWaitingForGrant(false);
                setConnectError("正在检查电脑连接…");
                setConnectionVersion((v) => v + 1);
                setSpaces(null);
              }
              setConnected(ok);
              if (Array.isArray(nextScopes)) {
                setScopes(nextScopes);
              } else if (!ok) {
                setScopes([]);
              }
              void probeConnection(Boolean(resetData));
            }}
          />
        </div>
        {onlinePrimaryToRestore && (
          <button
            type="button"
            className="edca-failover-restore"
            onClick={() => handleSelectPeer(onlinePrimaryToRestore)}
          >
            主设备已上线 · 点击切回主设备
          </button>
        )}
        {backToast && (
          <div className="edca-back-toast" role="status" aria-live="polite">
            {backToast}
          </div>
        )}
      </main>

      {/* Unified Right-Edge Vertical Control Column (iPhone Duo / Xiaomi 18 Fold Outer & Inner Screen) */}
      <aside className="edca-right-rail" data-page={nav} aria-label="右侧控制栏">
        {/* Zone 1: System status + Theme (top-right cluster) */}
        <div className="edca-rail-sys">
          <button
            type="button"
            className={`edca-rail-status-card ${connected ? "online" : "offline"}`}
            onClick={() => switchNav("connect")}
            title={`EDCA · ${statusText}`}
            aria-label={`连接状态：${statusText}`}
          >
            <span className="edca-rail-logo-wrap">
              <img className="edca-rail-logo" src="/edca.png" alt="EDCA" />
              <span className="edca-rail-status-dot" />
            </span>
            <span className="edca-rail-status-short">{statusShort}</span>
            <span className="edca-rail-status-full">{statusText}</span>
          </button>

          <button
            type="button"
            className="edca-rail-mini-btn"
            title={theme === "dark" ? "切换浅色模式" : "切换深色模式"}
            aria-label={theme === "dark" ? "切换浅色模式" : "切换深色模式"}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>

        {/* Zone 2: Dynamic Context Controls for the active screen (middle thumb arc) */}
        {activeRailActions.length > 0 && (
          <div className="edca-rail-context" role="toolbar" aria-label="当前页面控制">
            {activeRailActions.map((act) => (
              <button
                key={act.id}
                type="button"
                className={[
                  "edca-rail-act",
                  act.tone ? `tone-${act.tone}` : "",
                  act.active ? "active" : "",
                  act.spinning ? "is-spinning" : "",
                  act.outerOnly ? "rail-outer-only" : "",
                  act.hideWide ? "rail-hide-wide" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                disabled={act.disabled}
                title={act.title || act.label}
                aria-label={act.title || act.label}
                aria-pressed={act.active !== undefined ? act.active : undefined}
                onClick={act.onClick}
              >
                <span className="edca-rail-act-icon">
                  {act.icon}
                  {act.badge !== undefined && act.badge !== "" && (
                    <span className="edca-rail-badge">{act.badge}</span>
                  )}
                </span>
                <span className="edca-rail-act-label">{act.label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Zone 3: Global Navigation Dock (lower-right thumb sweet spot) */}
        <nav className="edca-rail-nav" aria-label="主导航">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`edca-rail-btn ${nav === item.key ? "active" : ""}`}
              onClick={() => switchNav(item.key)}
              aria-current={nav === item.key ? "page" : undefined}
              title={item.label}
            >
              {item.icon}
              <span className="rail-label-short">{item.shortLabel}</span>
              <span className="rail-label-full">{item.label}</span>
            </button>
          ))}
        </nav>
      </aside>
    </div>
    </AppearanceContext.Provider>
  );
};
