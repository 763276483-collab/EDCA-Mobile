import {DesktopPanel} from "../components/DesktopPanel";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  ExternalLink,
  Laptop,
  Play,
  Plus,
  RefreshCw,
  Shield,
  Square,
  Wifi,
  WifiOff,
} from "lucide-react";
import { loadServerConfig, mobileApi, saveServerConfig, ServerConfig } from "../api/mobileClient";
import { useRefreshPulse, type RailAction } from "../api/railActions";
import {
  EdcaTsnet,
  type TsnetEngineInfo,
  type TsnetPeerInfo,
  type TsnetStatus,
} from "../api/tsnetPlugin";
import {
  getPeerAddress,
  getPeerRoleHint,
  isEdcaDesktopPeer,
  isTrustedAuthUrl,
  loadTsnetPrefs,
  saveTsnetPrefs,
  type TsnetUserPrefs,
} from "../api/tsnetPrefs";

import { linkPhase, type LinkPhase } from "../api/linkPhase";
import "../styles/pages-connect.css";

interface ServerSettingsPageProps {
  onPhase: (phase: LinkPhase) => void;
  checking: boolean;
  businessScopes?: string[];
  businessConnected?: boolean;
  businessError?: string;
  waitingForGrant?: boolean;
  canMemory?: boolean;
  activePeerId?: string;
  onPeersChange?: (peers: TsnetPeerInfo[]) => void;
  onQuickAddMemory?: () => void;
  onRailActions?: (actions: RailAction[]) => void;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
  onRefresh: () => Promise<void>;
  onConnected: (info: {
    ok: boolean;
    scopes?: string[];
    resetData?: boolean;
    latencyMs?: number;
    agentsReady?: number;
  }) => void;
}

export const ServerSettingsPage: React.FC<ServerSettingsPageProps> = ({
  onPhase, checking,
  businessScopes = [],
  businessConnected = false,
  businessError = "",
  waitingForGrant: waiting = false,
  canMemory = false,
  activePeerId = "",
  onPeersChange,
  onQuickAddMemory,
  onRailActions,
  onRegisterBackHandler,
  onConnected,
  onRefresh,
}) => {
  const refreshPulse = useRefreshPulse(680);
  // === Embedded Tailscale state ===
  const isNative = Capacitor.isNativePlatform();
  const [prefs, setPrefs] = useState<TsnetUserPrefs>(() => loadTsnetPrefs());
  const [engineInfo, setEngineInfo] = useState<TsnetEngineInfo | null>(null);
  const [tsStatus, setTsStatus] = useState<TsnetStatus | null>(null);
  const [tsBusy, setTsBusy] = useState(false);
  const [tsError, setTsError] = useState<string | null>(null);
  const [authorizing, setAuthorizing] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [cfg, setCfg] = useState<ServerConfig>(() => loadServerConfig());
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
  } | null>(null);

  const updatePrefs = useCallback((patch: Partial<TsnetUserPrefs>) => {
    setPrefs(saveTsnetPrefs({ ...loadTsnetPrefs(), ...patch }));
  }, []);

  useEffect(() => {
    if (activePeerId && activePeerId !== prefs.selectedPeerId) {
      setPrefs(loadTsnetPrefs());
    }
  }, [activePeerId, prefs.selectedPeerId]);

  useEffect(() => {
    if (onPeersChange && Array.isArray(tsStatus?.peers)) {
      onPeersChange(tsStatus.peers);
    }
  }, [onPeersChange, tsStatus?.peers]);

  const refreshTsStatus = useCallback(async (silent = false) => {
    if (!isNative) return;
    try {
      const st = await EdcaTsnet.getStatus();
      setTsStatus(st);
      if (st.state === "error") {
        setAuthorizing(false);
        updatePrefs({autoConnectEnabled:false});
      }
      if (st.state === "running") {
        setAuthorizing(false);
      }
      if (!silent) setTsError(null);
    } catch (e: any) {
      if (!silent) {
        setTsError(e?.message || "读取内嵌网络状态失败");
      }
    }
  }, [isNative]);

  // Load engine availability once on mount
  useEffect(() => {
    if (!isNative) {
      setEngineInfo(null);
      setTsStatus(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const info = await EdcaTsnet.getEngineInfo();
        if (cancelled) return;
        setEngineInfo(info);
        if (info.available) {
          const st = await EdcaTsnet.getStatus();
          if (!cancelled) setTsStatus(st);
        }
      } catch (e: any) {
        if (!cancelled) {
          setTsError(e?.message || "检测原生网络引擎失败");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isNative]);

  // Status polling: fast (2.5s) while starting/authorizing, relaxed (10s) once running
  const tsStateRef = React.useRef<string>("stopped");
  tsStateRef.current = tsStatus?.state || "stopped";
  useEffect(() => {
    if (!isNative || !engineInfo?.available) return;
    if (prefs.mode !== "tsnet") return;
    let cancelled = false;
    let timer: number;
    const poll = async () => {
      if (!document.hidden) await refreshTsStatus(true);
      const nextDelay = tsStateRef.current === "running" ? 10000 : 2500;
      if (!cancelled) timer = window.setTimeout(poll, nextDelay);
    };
    timer = window.setTimeout(poll, 2500);
    return () => {cancelled = true; window.clearTimeout(timer);};
  }, [isNative, engineInfo?.available, prefs.mode, refreshTsStatus]);

  const phase = linkPhase(tsStatus, prefs.selectedPeerId);
  useEffect(() => {
    if (prefs.mode === "tsnet") onPhase(phase);
  }, [phase, prefs.mode, onPhase]);

  const handleApplyTsConfig = useCallback(async (nextPrefs: TsnetUserPrefs) => {
    if (!isNative) return;
    try {
      await EdcaTsnet.configure({
        hostname: "edca-mobile-proto",
        controlUrl: nextPrefs.controlUrl,
        protoPort: nextPrefs.protoPort,
        mockMode: nextPrefs.mockMode,
      });
      const info = await EdcaTsnet.getEngineInfo();
      setEngineInfo(info);
    } catch (e: any) {
      setTsError(e?.message || "保存网络配置失败");
    }
  }, [isNative]);

  const handleTsStart = useCallback(async () => {
    if (!isNative || !engineInfo?.available) return;
    setTsBusy(true);
    setTsError(null);
    try {
      await EdcaTsnet.configure({
        hostname: "edca-mobile-proto",
        controlUrl: prefs.controlUrl,
        protoPort: prefs.protoPort,
        mockMode: prefs.mockMode,
      });
      const st = await EdcaTsnet.start();
      setTsStatus(st);
      if (st.state === "running") {
        setAuthorizing(false);
      }
    } catch (e: any) {
      updatePrefs({autoConnectEnabled:false});
      setTsError(e?.message || "启动内嵌 Tailscale 失败");
    } finally {
      setTsBusy(false);
    }
  }, [isNative, engineInfo?.available, prefs.controlUrl, prefs.protoPort, prefs.mockMode]);

  const handleTsStop = useCallback(async () => {
    if (!isNative || !engineInfo?.available) return;
    setTsBusy(true);
    setTsError(null);
    setAuthorizing(false);
    try {
      const st = await EdcaTsnet.stop();
      onConnected({ok:false, scopes:[], resetData:true});
      setTsStatus(st);
    } catch (e: any) {
      setTsError(e?.message || "停止内嵌 Tailscale 失败");
    } finally {
      setTsBusy(false);
    }
  }, [isNative, engineInfo?.available, onConnected]);

  const handleOpenAuth = useCallback(() => {
    const authUrl = tsStatus?.auth_url || "";
    if (!isTrustedAuthUrl(authUrl, prefs.controlUrl)) {
      setTsError("已拦截非可信或非 HTTPS 授权地址，仅允许官方 Tailscale 或已配置的自建 HTTPS 协调服务。");
      return;
    }
    setTsError(null);
    setAuthorizing(true);
    // Open via system browser without logging, displaying, or persisting the auth URL/token.
    window.open(authUrl, "_system", "noopener,noreferrer");
  }, [tsStatus?.auth_url, prefs.controlUrl]);

  const handleSelectPeer = useCallback(
    (peer: TsnetPeerInfo) => {
      const addr = getPeerAddress(peer);
      if (!addr || !peer.id) return;
      if (peer.id === prefs.selectedPeerId) { void onRefresh(); return; }
      updatePrefs({
        selectedPeerId: peer.id,
        selectedPeerKey: addr,
        selectedPeerName: peer.hostname || addr,
      });
      onConnected({ ok: false, scopes: [], resetData: true });
    },
    [updatePrefs, onConnected, onRefresh]
  );

  const toggleAutoConnect = useCallback(
    (checked: boolean) => {
      updatePrefs({ autoConnectEnabled: checked });
    },
    [updatePrefs]
  );

  const toggleMockMode = useCallback(
    async (checked: boolean) => {
      const next = saveTsnetPrefs({ ...prefs, mockMode: checked });
      setPrefs(next);
      onConnected({ok:false, scopes:[], resetData:true});
      await handleApplyTsConfig(next);
    },
    [prefs, handleApplyTsConfig, onConnected]
  );

  const isMock = tsStatus?.mode === "mock" || prefs.mockMode;
  const isNeedsLogin = tsStatus?.state === "needs_login";
  const isNetOnline = tsStatus?.state === "running";
  const authUrlTrusted = isTrustedAuthUrl(tsStatus?.auth_url || "", prefs.controlUrl);
  const peers = tsStatus?.peers || [];

  const [showOthers, setShowOthers] = useState(false);
  const selected = peers.find(p => p.id && p.id === prefs.selectedPeerId);
  const desktops = peers.filter(isEdcaDesktopPeer);
  const visible = (showOthers || !desktops.length ? [...peers] :
    peers.filter(p => isEdcaDesktopPeer(p) || p === selected)).sort((a,b) =>
    Number(isEdcaDesktopPeer(b))-Number(isEdcaDesktopPeer(a)) || a.hostname.localeCompare(b.hostname));
  const ip = tsStatus?.tailscale_ips?.[0];
  const ready = !waiting && businessConnected && isNetOnline && !isMock && !!selected;

  const title = isMock ? "模拟模式" : !isNative || !engineInfo?.available ? "设备互联暂不可用"
    : isNeedsLogin ? "登录 Tailscale" : tsStatus?.state === "starting" || tsBusy ? "正在连接私网…"
    : tsStatus?.state === "error" ? "互联引擎异常" : !isNetOnline ? "连接这台手机" : phase === "choose" ? "选择电脑"
    : phase === "discovering" ? "正在查找电脑"
    : ready ? "已连接 " + selected.hostname : waiting ? "电脑已收到请求，等待授权"
    : checking ? "正在检查电脑授权…" : businessError ? "未能连接电脑" : "正在检查权限…";
  const runConnectTest = useCallback(
    async (inputCfg: ServerConfig) => {
      const saved = saveServerConfig(inputCfg);
      setCfg(saved);
      if (!saved.baseUrl) {
        setTestResult({ ok: false, message: "请先填写电脑连接地址" });
        onConnected({ ok: false });
        return false;
      }
      setTesting(true);
      setTestResult(null);
      const t0 = performance.now();
      try {
        await mobileApi.health(saved);
        let agentsReady = 0;
        try {
          const ag = await mobileApi.groupAgents(false);
          agentsReady = (ag.agents || []).filter((a) => a.installed).length;
        } catch {
          // optional
        }
        const latencyMs = Math.round(performance.now() - t0);
        setTestResult({
          ok: true,
          latencyMs,
          message: `已连接电脑端 EDCA（延迟 ${latencyMs}ms，检测到 ${agentsReady}/3 款 Agent 就绪）`,
        });
        onConnected({ ok: true, latencyMs, agentsReady });
        return true;
      } catch (e: any) {
        setTestResult({
          ok: false,
          message: `连接失败：${e?.message || "无法访问电脑端地址"}`,
        });
        onConnected({ ok: false });
        return false;
      } finally {
        setTesting(false);
      }
    },
    [onConnected]
  );

  const manualConnected = prefs.mode === "manual" && businessConnected && !waiting;
  const railHandlersRef = useRef({
    refresh: () => {
      refreshPulse.trigger();
      void refreshTsStatus(false);
      void onRefresh();
    },
    start: () => void handleTsStart(),
    stop: () => void handleTsStop(),
    addMemory: () => onQuickAddMemory?.(),
  });
  railHandlersRef.current = {
    refresh: () => {
      refreshPulse.trigger();
      void refreshTsStatus(false);
      void onRefresh();
    },
    start: () => void handleTsStart(),
    stop: () => void handleTsStop(),
    addMemory: () => onQuickAddMemory?.(),
  };

  const showAdvancedRef = useRef(showAdvanced);
  showAdvancedRef.current = showAdvanced;
  useEffect(() => {
    if (!onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (showAdvancedRef.current) {
        setShowAdvanced(false);
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [onRegisterBackHandler]);

  const tsEngineAvail = isNative && Boolean(engineInfo?.available);
  const tsStateVal = tsStatus?.state || "stopped";
  const isRefreshSpinning = checking || tsBusy || refreshPulse.pulsing;

  useEffect(() => {
    if (!onRailActions) return;
    const acts: RailAction[] = [];
    if (prefs.mode === "tsnet" && tsEngineAvail) {
      if (!isNetOnline && tsStateVal !== "starting" && !isNeedsLogin) {
        acts.push({
          id: "conn-start",
          label: "连接",
          title: "启动内嵌私网连接",
          icon: <Play size={15} />,
          tone: "primary",
          disabled: tsBusy,
          onClick: () => railHandlersRef.current.start(),
        });
      } else {
        acts.push({
          id: "conn-stop",
          label: "断开",
          title: "断开内嵌私网连接",
          icon: <Square size={14} />,
          tone: "warn",
          disabled: tsBusy,
          onClick: () => railHandlersRef.current.stop(),
        });
      }
    }
    acts.push({
      id: "conn-refresh",
      label: "刷新",
      title: "刷新连接与授权状态",
      icon: <RefreshCw size={15} />,
      spinning: isRefreshSpinning,
      disabled: tsBusy,
      onClick: () => railHandlersRef.current.refresh(),
    });
    if (canMemory && onQuickAddMemory) {
      acts.push({
        id: "conn-add-mem",
        label: "记一条",
        title: "快速记录新记忆",
        icon: <Plus size={16} />,
        tone: "accent",
        onClick: () => railHandlersRef.current.addMemory(),
      });
    }
    onRailActions(acts);
  }, [onRailActions, prefs.mode, tsEngineAvail, isNetOnline, tsStateVal, isNeedsLogin, tsBusy, isRefreshSpinning, canMemory, onQuickAddMemory]);
  const heroState: "ok" | "warn" | "idle" = ready || manualConnected ? "ok" : waiting || isNeedsLogin || phase === "choose" ? "warn" : "idle";
  const heroTitle = prefs.mode === "manual" ? (manualConnected ? "电脑在线" : waiting ? "等待电脑授权" : "未连接电脑") : title;
  const heroSub = prefs.mode === "manual"
    ? (cfg.baseUrl ? `当前电脑：${cfg.baseUrl}` : "填写电脑端地址与访问令牌后连接")
    : isMock ? "模拟模式无法访问真实数据"
    : isNetOnline && ip ? `本机私网 IP ${ip}` : isNetOnline ? "私网已连接，等待分配 IP"
    : isNeedsLogin ? "登录 Tailscale 后加入私网" : "启动连接后加入私网";
  const heroChip = prefs.mode === "manual" ? (manualConnected ? "已连接" : "未连接") : ready ? "已连接" : waiting ? "待授权" : isNetOnline ? "私网在线" : "未连接";
  const heroChipClass = heroState === "ok" ? "chip-ok" : heroState === "warn" ? "chip-warn" : "";

  return (
    <div className="scroll-y">
      <div className="m-connect-page">
        {/* Status hero */}
        <div className="m-connect-hero" data-state={heroState}>
          <div className="m-connect-hero-icon">
            {heroState === "ok" ? <CheckCircle2 size={22} /> : heroState === "warn" ? <AlertTriangle size={22} /> : <WifiOff size={22} />}
          </div>
          <div className="m-connect-hero-body">
            <div className="m-connect-hero-title">{heroTitle}</div>
            <div className="m-connect-hero-sub">{heroSub}</div>
          </div>
          <span className={`chip ${heroChipClass}`}>{heroChip}</span>
        </div>
        {manualConnected && businessScopes.length > 0 && (
          <div className="link-scopes">
            {["memory", "chat"].map((scope) => (
              <span className={businessScopes.includes(scope) ? "allowed" : ""} key={scope}>
                {scope === "memory" ? "记忆库" : scope==="control"?"电脑管理":"群聊协作"} · {businessScopes.includes(scope) ? "已授权" : "未授权"}
              </span>
            ))}
          </div>
        )}

        <DesktopPanel key={activePeerId+prefs.mode} connected={businessConnected} scopes={businessScopes} device={prefs.mode==="tsnet"?prefs.selectedPeerName:"当前电脑"}/>
        {/* Mode Switcher */}
        <div className="tsnet-tabs" role="tablist" aria-label="设备互联模式">
          <button
            role="tab"
            aria-selected={prefs.mode === "tsnet"}
            className={`tsnet-tab ${prefs.mode === "tsnet" ? "active" : ""}`}
            onClick={() => {
              updatePrefs({ mode: "tsnet" });
              onConnected({ ok: false, scopes: [], resetData: true });
            }}
          >
            <Wifi size={15} />
            <span>Tailscale</span>
          </button>
          <button
            role="tab"
            aria-selected={prefs.mode === "manual"}
            className={`tsnet-tab ${prefs.mode === "manual" ? "active" : ""}`}
            onClick={() => {
              updatePrefs({ mode: "manual" });
              onConnected({ ok: false, scopes: [], resetData: true });
            }}
          >
            <Cloud size={15} />
            <span>手动连接</span>
          </button>
        </div>

        {/* === Embedded Tailscale Mode === */}

        {prefs.mode === "tsnet" && <>
          <section className="tsnet-card">
            {isNetOnline && !isMock && <>
              <div className="link-id">
                <span>本机 EDCA · {tsStatus?.hostname}</span>
                <strong>{ip || "等待分配 IP"}</strong>
              </div>
              {ready ? <div className="link-scopes">
                {["memory","chat","control"].map(scope => <span className={businessScopes.includes(scope) ? "allowed" : ""} key={scope}>
                  {scope === "memory" ? "记忆库" : scope==="control"?"电脑管理":"群聊协作"} · {businessScopes.includes(scope) ? "已授权" : "未授权"}
                </span>)}
              </div> : <div className="link-tip">
                {phase === "choose" ? "请点选下方的 EDCA 电脑。加入私网后，还需选定电脑才能读取记忆和群聊。"
                  : waiting ? "在电脑「设备互联」中找到与上方 IP 一致的设备，勾选所需权限。授权后会自动刷新。"
                  : businessError || "正在向电脑请求访问…"}
              </div>}
            </>}
            {isMock && <div className="link-tip">模拟模式无法访问真实数据，请在高级设置中关闭。</div>}
              <div className="m-connect-actions">
                {!isNetOnline && tsStatus?.state !== "starting" && !isNeedsLogin ? (
                  <button
                    className="btn btn-primary btn-lg"
                    disabled={!isNative || !engineInfo?.available || tsBusy}
                    onClick={() => void handleTsStart()}
                  >
                    <Play size={16} />
                    {tsBusy ? "正在启动…" : "启动连接"}
                  </button>
                ) : (
                  <button
                    className="btn btn-ghost btn-lg"
                    disabled={!isNative || !engineInfo?.available || tsBusy}
                    onClick={() => void handleTsStop()}
                  >
                    <Square size={15} />
                    {tsBusy ? "正在停止…" : "断开连接"}
                  </button>
                )}

                {isNeedsLogin && (
                  <button
                    className="btn btn-primary btn-lg"
                    disabled={!authUrlTrusted}
                    onClick={handleOpenAuth}
                  >
                    <ExternalLink size={16} />
                    {authorizing ? "重新打开授权页" : "登录 Tailscale"}
                  </button>
                )}

                <button
                  className="btn btn-ghost btn-lg"
                  disabled={!isNative || !engineInfo?.available || tsBusy}
                  onClick={() => railHandlersRef.current.refresh()}
                >
                  <RefreshCw size={15} className={isRefreshSpinning ? "spin" : ""} />
                  刷新状态
                </button>
              </div>

              {isNeedsLogin && !authUrlTrusted && (
                <div className="tsnet-notice err">
                  <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                  <span>正在等待可信官方 HTTPS 授权地址（出于安全考虑，不展示或记录原始授权链接）。</span>
                </div>
              )}

              {tsStatus?.last_error && (
                <div className="tsnet-notice err">
                  <WifiOff size={16} style={{ flexShrink: 0 }} />
                  <span>引擎提示：{tsStatus.last_error}</span>
                </div>
              )}

              {tsError && (
                <div className="tsnet-notice err">
                  <WifiOff size={16} style={{ flexShrink: 0 }} />
                  <span>{tsError}</span>
                </div>
              )}

          </section>
          {isNetOnline && !isMock && <section className="tsnet-card">
            <div className="link-title"><Laptop size={18}/>选择电脑</div>
            <div className="link-tip">核对电脑「设备互联」里显示的私网 IP。私网在线只表示节点在线。</div>
            {!peers.length && <div className="link-tip">尚未发现电脑，请在电脑端启动设备互联并登录同一账号。</div>}
            {visible.map(peer => (
              <button className={"tsnet-peer-item" + (selected === peer ? " selected" : "")}
                key={peer.id} disabled={!peer.id || !getPeerAddress(peer)}
                aria-pressed={selected === peer} onClick={() => handleSelectPeer(peer)}>
                <span className="m-peer-main">
                  <span className="avatar avatar-sm"><Laptop size={15} /></span>
                  <span className="m-peer-text">
                    <strong style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span>{peer.hostname || peer.dns_name}</span>
                      {getPeerRoleHint(peer) !== "other" && (
                        <span className="chip" style={{ padding: "1px 6px", fontSize: 10 }}>
                          {getPeerRoleHint(peer) === "host" ? "主设备" : "副设备"}
                        </span>
                      )}
                    </strong>
                    <span className="link-tip">{getPeerAddress(peer)}</span>
                  </span>
                </span>
                <span className={`chip ${selected === peer ? (ready ? "chip-ok" : "chip-accent") : ""}`}>
                  {selected === peer ? (ready ? "已连接" : "重新检查") : "连接此电脑"}
                </span>
              </button>
            ))}
            {desktops.length > 0 && desktops.length < peers.length &&
              <button className="btn btn-ghost btn-sm" onClick={() => setShowOthers(v => !v)}>{showOthers ? "收起其他设备" : "显示其他私网设备"}</button>}
          </section>}
          <section className="tsnet-card">
              {/* Auto-connect opt-in toggle (default OFF) */}
              <label className="tsnet-toggle-row">
                <div>
                  <div className="m-toggle-title">启动应用时自动恢复连接</div>
                  <div className="m-toggle-desc">
                    默认关闭；开启后下次打开 EDCA 会自动启动内嵌网络引擎
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={prefs.autoConnectEnabled}
                  onChange={(e) => toggleAutoConnect(e.target.checked)}
                />
              </label>

              {/* Collapsible Advanced Settings */}
              <button
                className="btn btn-ghost m-advanced-toggle"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                <span>高级设置</span>
                {showAdvanced ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {showAdvanced && (
                <div className="m-connect-stack">
                  <label className="tsnet-toggle-row">
                    <div>
                      <div className="m-toggle-title">模拟模式（离线测试）</div>
                      <div className="m-toggle-desc">
                        仅演示设备列表，无法访问电脑数据
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={prefs.mockMode}
                      disabled={!isNative || !engineInfo?.available}
                      onChange={(e) => void toggleMockMode(e.target.checked)}
                    />
                  </label>
                  <label className="field">
                    <span className="label">互联端口（禁止使用 47821）</span>
                    <input
                      className="field-input mono"
                      type="number"
                      value={prefs.protoPort}
                      onChange={(e) =>
                        updatePrefs({ protoPort: Number(e.target.value) || 47841 })
                      }
                    />
                  </label>
                  <label className="field">
                    <span className="label">自建协调服务器 URL（可选，预留 Headscale）</span>
                    <input
                      className="field-input mono"
                      placeholder="留空则使用官方免费协调服务"
                      value={prefs.controlUrl}
                      onChange={(e) => updatePrefs({ controlUrl: e.target.value })}
                    />
                  </label>
                </div>
              )}

          </section>
        </>}
        {prefs.mode === "manual" && (
          <>
            <div className="tsnet-card">
              <div className="section-title"><Cloud size={17} />手动连接电脑</div>
              {cfg.baseUrl && (
                <div className="m-connect-addr">
                  当前地址：<code>{cfg.baseUrl}</code>
                </div>
              )}

              {testResult && (
                <div className={`tsnet-notice ${testResult.ok ? "ok" : "err"}`}>
                  {testResult.ok ? <CheckCircle2 size={16} style={{ flexShrink: 0 }} /> : <WifiOff size={16} style={{ flexShrink: 0 }} />}
                  <span>{testResult.message}</span>
                </div>
              )}

              <div className="m-connect-stack">
                <label className="field">
                  <span className="label">中转服务器地址（Base URL）</span>
                  <input
                    className="field-input mono"
                    placeholder="例如：你的云服务器 HTTPS 域名 或 Tailscale 地址:47821"
                    value={cfg.baseUrl}
                    onChange={(e) => setCfg({ ...cfg, baseUrl: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span className="label">EDCA 访问令牌（X-EDCA-Token）</span>
                  <input
                    className="field-input mono"
                    type="password"
                    placeholder="填入电脑端 EDCA 的访问令牌"
                    value={cfg.edcaToken}
                    onChange={(e) => setCfg({ ...cfg, edcaToken: e.target.value })}
                  />
                </label>

                <label className="field">
                  <span className="label">云端网关额外鉴权 Token（可选，Authorization Bearer）</span>
                  <input
                    className="field-input mono"
                    type="password"
                    placeholder="若云服务器 Nginx 配置了独立访问密码可在此填写"
                    value={cfg.gatewayBearer}
                    onChange={(e) => setCfg({ ...cfg, gatewayBearer: e.target.value })}
                  />
                </label>

                <button className="btn btn-primary btn-lg btn-block" disabled={testing} onClick={() => void runConnectTest(cfg)}>
                  <Wifi size={16} />
                  {testing ? "正在测试连接..." : "保存并测试连接"}
                </button>
              </div>
            </div>

            {/* Security Tip */}
            <div className="tsnet-notice warn">
              <Shield size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div className="m-connect-note">
                <strong>远程安全提示：</strong>
                群聊开启「允许读写代码」后，手机端可远程驱动电脑上的 Codex / Antigravity / DSH 修改本地代码。请务必通过 HTTPS + 独立强鉴权令牌经云服务器中转或使用 Tailscale 私网，电脑端 EDCA 始终只监听 <code>127.0.0.1:47821</code>。
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
