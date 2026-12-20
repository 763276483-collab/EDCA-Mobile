import React, { useCallback, useEffect, useState } from "react";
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
  RefreshCw,
  Shield,
  Square,
  Wifi,
  WifiOff,
} from "lucide-react";
import { loadServerConfig, mobileApi, saveServerConfig, ServerConfig } from "../api/mobileClient";
import {
  EdcaTsnet,
  type TsnetEngineInfo,
  type TsnetPeerInfo,
  type TsnetStatus,
} from "../api/tsnetPlugin";
import {
  getPeerAddress,
  isTrustedAuthUrl,
  loadTsnetPrefs,
  saveTsnetPrefs,
  type TsnetUserPrefs,
} from "../api/tsnetPrefs";

import { linkPhase, type LinkPhase } from "../api/linkPhase";

interface ServerSettingsPageProps {
  onPhase: (phase: LinkPhase) => void;
  checking: boolean;
  businessScopes?: string[];
  businessConnected?: boolean;
  businessError?: string;
  waitingForGrant?: boolean;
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
  onConnected,
  onRefresh,
}) => {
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
  const isDesktop = (p: TsnetPeerInfo) => /^edca-desktop(?:-|$)/i.test(p.hostname || "");
  const selected = peers.find(p => p.id && p.id === prefs.selectedPeerId);
  const desktops = peers.filter(isDesktop);
  const visible = (showOthers || !desktops.length ? [...peers] :
    peers.filter(p => isDesktop(p) || p === selected)).sort((a,b) =>
    Number(isDesktop(b))-Number(isDesktop(a)) || a.hostname.localeCompare(b.hostname));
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
  return (
    <div className="scroll-y" style={{ width: "100%", padding: 16 }}>
      <div style={{ maxWidth: 720, margin: "0 auto", display: "flex", flexDirection: "column", gap: 14 }}>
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
            <div className="link-title" role="status"><Wifi size={19} color="var(--accent)" />{title}</div>
            {isNetOnline && !isMock && <>
              <div className="link-id">
                <span>本机 EDCA · {tsStatus?.hostname}</span>
                <strong>{ip || "等待分配 IP"}</strong>
              </div>
              {ready ? <div className="link-scopes">
                {["memory","chat"].map(scope => <span className={businessScopes.includes(scope) ? "allowed" : ""} key={scope}>
                  {scope === "memory" ? "记忆库" : "群聊协作"} · {businessScopes.includes(scope) ? "已授权" : "未授权"}
                </span>)}
              </div> : <div className="link-tip">
                {phase === "choose" ? "请点选下方的 EDCA 电脑。加入私网后，还需选定电脑才能读取记忆和群聊。"
                  : waiting ? "在电脑「设备互联」中找到与上方 IP 一致的设备，勾选所需权限。授权后会自动刷新。"
                  : businessError || "正在向电脑请求访问…"}
              </div>}
            </>}
            {isMock && <div className="link-tip">模拟模式无法访问真实数据，请在高级设置中关闭。</div>}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {!isNetOnline && tsStatus?.state !== "starting" && !isNeedsLogin ? (
                  <button
                    className="btn-primary"
                    style={{ flex: "1 1 150px", minHeight: 40 }}
                    disabled={!isNative || !engineInfo?.available || tsBusy}
                    onClick={() => void handleTsStart()}
                  >
                    <Play size={16} />
                    {tsBusy ? "正在启动…" : "启动连接"}
                  </button>
                ) : (
                  <button
                    className="btn-ghost"
                    style={{ flex: "1 1 130px", minHeight: 40 }}
                    disabled={!isNative || !engineInfo?.available || tsBusy}
                    onClick={() => void handleTsStop()}
                  >
                    <Square size={15} />
                    {tsBusy ? "正在停止…" : "断开连接"}
                  </button>
                )}

                {isNeedsLogin && (
                  <button
                    className="btn-primary"
                    style={{ flex: "1 1 160px", minHeight: 40 }}
                    disabled={!authUrlTrusted}
                    onClick={handleOpenAuth}
                  >
                    <ExternalLink size={16} />
                    {authorizing ? "重新打开授权页" : "登录 Tailscale"}
                  </button>
                )}

                <button
                  className="btn-ghost"
                  style={{ minHeight: 40 }}
                  disabled={!isNative || !engineInfo?.available || tsBusy}
                  onClick={() => { void refreshTsStatus(false); void onRefresh(); }}
                >
                  <RefreshCw size={15} />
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
                <span style={{textAlign:"left", overflowWrap:"anywhere", minWidth:0}}>
                  <strong>{peer.hostname || peer.dns_name}</strong>
                  <span className="link-tip" style={{display:"block"}}>{getPeerAddress(peer)}</span>
                </span>
                <span style={{flexShrink:0, fontSize:12, color:selected === peer ? "var(--accent)" : "var(--ink-secondary)"}}>
                  {selected === peer ? (ready ? "已连接" : "重新检查") : "连接此电脑"}
                </span>
              </button>
            ))}
            {desktops.length > 0 && desktops.length < peers.length &&
              <button className="btn-ghost" onClick={() => setShowOthers(v => !v)}>{showOthers ? "收起其他设备" : "显示其他私网设备"}</button>}
          </section>}
          <section className="tsnet-card">
              {/* Auto-connect opt-in toggle (default OFF) */}
              <label className="tsnet-toggle-row">
                <div>
                  <div style={{ fontWeight: 500, fontSize: 13.5 }}>启动应用时自动恢复连接</div>
                  <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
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
                className="btn-ghost"
                style={{
                  justifyContent: "space-between",
                  background: "transparent",
                  borderStyle: "dashed",
                  fontSize: 12.5,
                  color: "var(--ink-secondary)",
                }}
                onClick={() => setShowAdvanced((v) => !v)}
              >
                <span>高级设置</span>
                {showAdvanced ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {showAdvanced && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <label className="tsnet-toggle-row">
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 13 }}>模拟模式（离线测试）</div>
                      <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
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
                  <div>
                    <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>
                      互联端口（禁止使用 47821）
                    </div>
                    <input
                      className="field-input"
                      type="number"
                      value={prefs.protoPort}
                      onChange={(e) =>
                        updatePrefs({ protoPort: Number(e.target.value) || 47841 })
                      }
                    />
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>
                      自建协调服务器 URL（可选，预留 Headscale）
                    </div>
                    <input
                      className="field-input"
                      placeholder="留空则使用官方免费协调服务"
                      value={prefs.controlUrl}
                      onChange={(e) => updatePrefs({ controlUrl: e.target.value })}
                    />
                  </div>
                </div>
              )}

          </section>
        </>}
        {prefs.mode === "manual" && (
          <>
            <div className="tsnet-card">
              <strong>手动连接电脑</strong>
              {cfg.baseUrl && (
                <div
                  style={{
                    padding: "9px 12px",
                    borderRadius: 10,
                    background: "var(--bg-subtle)",
                    fontSize: 12.5,
                    color: "var(--ink-secondary)",
                    wordBreak: "break-all",
                  }}
                >
                  当前地址：<code style={{ color: "var(--ink-primary)" }}>{cfg.baseUrl}</code>
                </div>
              )}

              {testResult && (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    fontSize: 13,
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    background: testResult.ok ? "var(--status-ok-bg)" : "var(--status-err-bg)",
                    color: testResult.ok ? "var(--status-ok)" : "var(--status-err)",
                  }}
                >
                  {testResult.ok ? <CheckCircle2 size={16} /> : <WifiOff size={16} />}
                  <span>{testResult.message}</span>
                </div>
              )}

                <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 2 }}>
                  <div>
                    <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>
                      中转服务器地址（Base URL）
                    </div>
                    <input
                      className="field-input"
                      placeholder="例如：你的云服务器 HTTPS 域名 或 Tailscale 地址:47821"
                      value={cfg.baseUrl}
                      onChange={(e) => setCfg({ ...cfg, baseUrl: e.target.value })}
                    />
                  </div>

                  <div>
                    <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>
                      EDCA 访问令牌（X-EDCA-Token）
                    </div>
                    <input
                      className="field-input"
                      type="password"
                      placeholder="填入电脑端 EDCA 的访问令牌"
                      value={cfg.edcaToken}
                      onChange={(e) => setCfg({ ...cfg, edcaToken: e.target.value })}
                    />
                  </div>

                  <div>
                    <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>
                      云端网关额外鉴权 Token（可选，Authorization Bearer）
                    </div>
                    <input
                      className="field-input"
                      type="password"
                      placeholder="若云服务器 Nginx 配置了独立访问密码可在此填写"
                      value={cfg.gatewayBearer}
                      onChange={(e) => setCfg({ ...cfg, gatewayBearer: e.target.value })}
                    />
                  </div>

                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <button className="btn-primary" disabled={testing} onClick={() => void runConnectTest(cfg)}>
                      <Wifi size={15} />
                      {testing ? "正在测试连接..." : "保存并测试连接"}
                    </button>
                  </div>
                </div>
            </div>

            {/* Security Tip */}
            <div className="tsnet-card" style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
              <Shield size={18} color="var(--status-warn)" style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ fontSize: 12.5, color: "var(--ink-secondary)", lineHeight: 1.65 }}>
                <strong style={{ color: "var(--ink-primary)" }}>远程安全提示：</strong>
                群聊开启「允许读写代码」后，手机端可远程驱动电脑上的 Codex / Antigravity / DSH 修改本地代码。请务必通过 HTTPS + 独立强鉴权令牌经云服务器中转或使用 Tailscale 私网，电脑端 EDCA 始终只监听 <code>127.0.0.1:47821</code>。
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
