import React, { useCallback, useEffect, useRef, useState } from "react";
import { BarChart3, Cloud, Moon, Plus, Sparkles, Sun, Users } from "lucide-react";
import { StatusBar, Style } from "@capacitor/status-bar";
import { Capacitor } from "@capacitor/core";
import { loadServerConfig, mobileApi } from "./api/mobileClient";
import { clearScopeCache, loadCachedSpaces, saveCachedSpaces } from "./api/localCache";
import { type LinkPhase, phaseHint } from "./api/linkPhase";
import { EdcaTsnet } from "./api/tsnetPlugin";
import { loadTsnetPrefs } from "./api/tsnetPrefs";
import { MemoriesPage } from "./pages/MemoriesPage";
import { GroupChatMobilePage } from "./pages/GroupChatMobilePage";
import { UsageMobilePage } from "./pages/UsageMobilePage";
import { ServerSettingsPage } from "./pages/ServerSettingsPage";

type NavKey = "memories" | "groups" | "usage" | "connect";

function computeCacheKey(): string {
  const prefs = loadTsnetPrefs();
  if (prefs.mode === "tsnet") {
    return !prefs.mockMode && prefs.selectedPeerId ? `tsnet:${prefs.selectedPeerId}` : "";
  }
  const cfg = loadServerConfig();
  return cfg.baseUrl ? `manual:${cfg.baseUrl}` : "";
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
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try {
      return localStorage.getItem("edca_mobile_theme") === "light" ? "light" : "dark";
    } catch {
      return "dark";
    }
  });
  const [connected, setConnected] = useState(false);
  const [scopes, setScopes] = useState<string[]>([]);
  const [transportMode, setTransportMode] = useState<"tsnet" | "manual">(() => loadTsnetPrefs().mode);
  const [activePeerId, setActivePeerId] = useState<string>(() => loadTsnetPrefs().selectedPeerId);
  const [cacheKey, setCacheKey] = useState<string>(computeCacheKey);
  const [connectionVersion, setConnectionVersion] = useState(0);
  const [waitingForGrant, setWaitingForGrant] = useState(false);
  const [authResolved, setAuthResolved] = useState(false);
  const [connectError, setConnectError] = useState("正在检查电脑连接…");
  const [spaces, setSpaces] = useState<Array<{ space_id: string; name: string }>>([
    { space_id: "personal", name: "个人生活" },
  ]);
  const [memoryRevision, setMemoryRevision] = useState(0);
  const [openAddTrigger, setOpenAddTrigger] = useState(0);
  const connectedRef = useRef(false);
  connectedRef.current = connected && scopes.includes("memory");
  const phaseRef = useRef<LinkPhase>("checking");
  const [phase, setPhase] = useState<LinkPhase>("checking");
  const [checking, setChecking] = useState(false);
  const probing = useRef(false);
  const probeSeqRef = useRef(0);
  const transientMissRef = useRef(0);
  const isOnlineRef = useRef(false);
  isOnlineRef.current = connected;

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("edca_mobile_theme", theme);
    } catch {
      // ignore
    }
    if (Capacitor.isNativePlatform()) {
      void StatusBar.setStyle({ style: theme === "dark" ? Style.Dark : Style.Light });
      void StatusBar.setBackgroundColor({ color: theme === "dark" ? "#070A11" : "#FFFFFF" });
    }
  }, [theme]);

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
        setSpaces([{ space_id: "personal", name: "个人生活" }]);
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
        transientMissRef.current = 0;
        setWaitingForGrant(isWaiting);
        setAuthResolved(true);
        setConnected(ok);
        setScopes(nextScopes);
        setConnectError(ok ? "" : "电脑端尚未授权这台手机访问记忆库或群聊。");
        if (nextCacheKey) {
          if (isWaiting || !nextScopes.includes("memory")) {
            void clearScopeCache(nextCacheKey, "memory");
          }
          if (isWaiting || !nextScopes.includes("chat")) {
            void clearScopeCache(nextCacheKey, "chat");
          }
        }
        if (nextScopes.includes("memory") && (!connectedRef.current || peerChanged || forceReset)) {
          try {
            const sp = await mobileApi.spaces();
            if (seq === probeSeqRef.current && sp.spaces && sp.spaces.length > 0) {
              setSpaces(sp.spaces);
              if (nextCacheKey) void saveCachedSpaces(nextCacheKey, sp.spaces);
            }
          } catch {
            // optional
          }
        }
      } catch (e: any) {
        if (seq !== probeSeqRef.current) return;
        const transient = ["desktop_unreachable", "link_unavailable"].includes(e?.code);
        if (transient && isOnlineRef.current && transientMissRef.current < 1) {
          transientMissRef.current += 1;
          return;
        }
        setConnected(false);
        setScopes([]);
        setWaitingForGrant(false);
        setConnectError(e?.message || "无法通过内嵌私网连接电脑端业务服务。");
      }
      return;
    }

    // Legacy manual / QR mode
    if (forceReset) {
      setConnectionVersion((v) => v + 1);
      setSpaces([{ space_id: "personal", name: "个人生活" }]);
    }
    const cfg = loadServerConfig();
    if (!cfg.baseUrl) {
      setConnected(false);
      setScopes([]);
      setConnectError("");
      return;
    }
    try {
      await mobileApi.health(cfg);
      if (seq !== probeSeqRef.current) return;
      setAuthResolved(true);
      setConnected(true);
      setScopes(["memory", "chat"]);
      setConnectError("");
      try {
        const sp = await mobileApi.spaces();
        if (seq === probeSeqRef.current && sp.spaces && sp.spaces.length > 0) {
          setSpaces(sp.spaces);
          if (nextCacheKey) void saveCachedSpaces(nextCacheKey, sp.spaces);
        }
      } catch {
        // optional
      }
    } catch (e: any) {
      if (seq !== probeSeqRef.current) return;
      setConnected(false);
      setScopes([]);
      setConnectError(e?.message || "无法访问电脑端地址");
    }
    } finally {
      if (seq === probeSeqRef.current) {
        probing.current = false;
        setChecking(false);
      }
    }
  }, [activePeerId, phase]);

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
    if (next !== "ready") {
      setConnected(false);
      setScopes([]);
    }
  }, []);

  useEffect(() => {
    void probeConnection(false);
  }, [probeConnection]);

  useEffect(() => {
    const resume = () => {
      if (!document.hidden && loadTsnetPrefs().mode === "tsnet") void probeConnection();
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
      if (prefs.mode === "tsnet" && !prefs.mockMode && prefs.selectedPeerId) {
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

  useEffect(() => {
    if (!cacheKey) return;
    let cancelled = false;
    void loadCachedSpaces(cacheKey).then((cached) => {
      if (!cancelled && cached && cached.length > 0) {
        setSpaces(cached);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey]);

  const canMemory = connected && scopes.includes("memory");
  const canChat = connected && scopes.includes("chat");
  const isTsnetMode = transportMode === "tsnet";
  const memoryRevoked = isTsnetMode && (waitingForGrant || (authResolved && !scopes.includes("memory")));
  const chatRevoked = isTsnetMode && (waitingForGrant || (authResolved && !scopes.includes("chat")));

  const statusText = connected
    ? isTsnetMode
      ? `已授权`
      : "电脑在线"
    : !isTsnetMode ? "未连接" : waitingForGrant ? "待授权"
    : phase === "starting" || phase === "checking" ? "连接中"
    : phase === "discovering" ? "查找电脑" : phase === "choose" ? "待选电脑"
    : phase === "ready" && checking ? "检查中" : "未连接";

  const navItems: Array<{ key: NavKey; label: string; icon: React.ReactNode }> = [
    { key: "memories", label: "记忆库", icon: <Sparkles size={18} /> },
    { key: "groups", label: "群聊协作", icon: <Users size={18} /> },
    { key: "usage", label: "用量统计", icon: <BarChart3 size={18} /> },
    { key: "connect", label: "设备互联", icon: <Cloud size={18} /> },
  ];

  return (
    <div className="edca-shell">
      {/* Compact Top Bar (Phone / Folded outer screen < 680px) */}
      <header className="edca-topbar">
        <div className="edca-brand">
          <img className="edca-brand-dot" style={{ background: "none" }} src="/edca.png" alt="EDCA" />
          <span>EDCA</span>
        </div>

        <div className="edca-top-actions">
          <button
            className="edca-icon-btn"
            aria-label={theme === "dark" ? "切换浅色模式" : "切换深色模式"}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>
          <button
            className={`edca-status-pill ${connected ? "online" : "offline"}`}
            onClick={() => setNav("connect")}
          >
            <span className="edca-dot" />
            <span>{statusText}</span>
          </button>
          {canMemory && (
            <button
              className="btn-primary"
              style={{ padding: "5px 10px", minHeight: 30, fontSize: 12 }}
              onClick={() => {
                setNav("memories");
                setOpenAddTrigger((n) => n + 1);
              }}
            >
              <Plus size={14} /> 记一条
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="edca-main">
        {/* Retain both views in memory across offline->online transitions so cached UI renders instantly. */}
        <div style={{ display: nav === "memories" ? "contents" : "none" }}>
          <MemoriesPage
            active={nav === "memories"}
            revision={memoryRevision}
            key={`mem-${connectionVersion}`}
            cacheKey={cacheKey}
            revoked={memoryRevoked}
            spaces={spaces}
            connected={canMemory}
            connectError={waitingForGrant ? "" : connectError}
            isTsnetMode={isTsnetMode}
            onOpenConnect={() => setNav("connect")}
            openAddTrigger={openAddTrigger}
          />
        </div>
        <div style={{ display: nav === "groups" ? "contents" : "none" }}>
          <GroupChatMobilePage
            active={nav === "groups"}
            onMemorySaved={() => setMemoryRevision(v => v + 1)}
            key={`grp-${connectionVersion}`}
            cacheKey={cacheKey}
            revoked={chatRevoked}
            spaces={spaces}
            connected={canChat}
            canMemory={canMemory}
            isTsnetMode={isTsnetMode}
            connectError={waitingForGrant ? "" : connectError}
            onOpenConnect={() => setNav("connect")}
          />
        </div>
        <div style={{ display: nav === "usage" ? "contents" : "none" }}>
          <UsageMobilePage
            active={nav === "usage"}
            connected={canChat}
            connectError={waitingForGrant ? "" : connectError}
            onOpenConnect={() => setNav("connect")}
          />
        </div>
        {/* Preserve the status monitor across tab switches. */}
        <div style={{display:nav === "connect" ? "contents" : "none"}}>
          <ServerSettingsPage
            onPhase={onPhase}
            checking={checking}
            onRefresh={probeConnection}
            businessScopes={scopes}
            businessConnected={connected}
            businessError={phase === "ready" && checking && !waitingForGrant ? "" : connectError}
            waitingForGrant={waitingForGrant}
            onConnected={({ ok, scopes: nextScopes, resetData }) => {
              if (resetData) {
                setWaitingForGrant(false);
                setConnectError("正在检查电脑连接…");
                setConnectionVersion((v) => v + 1);
                setSpaces([{ space_id: "personal", name: "个人生活" }]);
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
      </main>

      {/* Right-Edge Vertical Navigation Rail (Foldable unfolded / Tablet >= 680px) */}
      <aside className="edca-right-rail" aria-label="主导航">
        <div className="edca-rail-brand" title="EDCA">
          <img className="edca-brand-dot" style={{ background: "none" }} src="/edca.png" alt="EDCA" />
          <span>EDCA</span>
        </div>

        <nav className="edca-rail-nav">
          {navItems.map((item) => (
            <button
              key={item.key}
              className={`edca-rail-btn ${nav === item.key ? "active" : ""}`}
              onClick={() => setNav(item.key)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="edca-rail-footer">
          {canMemory && (
            <button
              className="edca-rail-add"
              title="记一条"
              onClick={() => {
                setNav("memories");
                setOpenAddTrigger((n) => n + 1);
              }}
            >
              <Plus size={18} />
              <span>记一条</span>
            </button>
          )}
          <button
            className="edca-rail-icon-btn"
            title={theme === "dark" ? "切换浅色" : "切换深色"}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button
            className={`edca-rail-status ${connected ? "online" : "offline"}`}
            onClick={() => setNav("connect")}
            title={statusText}
          >
            <span className="edca-dot" />
            <span>{statusText}</span>
          </button>
        </div>
      </aside>

      {/* Bottom Tab Bar (Phone / Folded outer screen < 680px) */}
      <nav className="edca-bottom-nav">
        {navItems.map((item) => (
          <button
            key={item.key}
            className={`edca-bottom-btn ${nav === item.key ? "active" : ""}`}
            onClick={() => setNav(item.key)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
};
