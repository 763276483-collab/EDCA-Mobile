import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookmarkPlus,
  CheckCircle2,
  Code2,
  Crown,
  Loader2,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  AgentModelCatalog,
  GroupAgentInfo,
  GroupDetail,
  GroupMember,
  GroupSummary,
  LocalAgentSession,
  mobileApi,
} from "../api/mobileClient";
import { Capacitor } from "@capacitor/core";
import {
  loadCachedGroupDetail,
  loadCachedGroups,
  saveCachedGroupDetail,
  saveCachedGroups,
} from "../api/localCache";
import { EdcaTsnet } from "../api/tsnetPlugin";
import { loadTsnetPrefs } from "../api/tsnetPrefs";

interface GroupChatMobilePageProps {
  cacheKey?: string;
  revoked?: boolean;
  spaces: Array<{ space_id: string; name: string }>;
  active: boolean;
  onMemorySaved: () => void;
  connected: boolean;
  canMemory?: boolean;
  isTsnetMode?: boolean;
  connectError?: string;
  onOpenConnect: () => void;
}

const AGENT_BADGE: Record<string, { label: string; color: string }> = {
  codex: { label: "Codex", color: "#38BDF8" },
  antigravity: { label: "Antigravity", color: "#A78BFA" },
  dsh: { label: "DeepSeek Harness", color: "#5EEAD4" },
};

export const GroupChatMobilePage: React.FC<GroupChatMobilePageProps> = ({
  cacheKey = "",
  revoked = false,
  spaces,
  active,
  onMemorySaved,
  connected,
  canMemory = false,
  isTsnetMode = false,
  connectError,
  onOpenConnect,
}) => {
  const [agents, setAgents] = useState<GroupAgentInfo[]>([]);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string>("");
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [rightTab, setRightTab] = useState<"members" | "tasks">("members");
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [inputText, setInputText] = useState("");
  const [targetMemberId, setTargetMemberId] = useState("");
  const [sending, setSending] = useState(false);
  const [pendingUserMsg, setPendingUserMsg] = useState<string>("");
  const [waitTick, setWaitTick] = useState(0);
  const [errorMsg, setErrorMsg] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  // Create group modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newName, setNewName] = useState("");
  const [newWorkspace, setNewWorkspace] = useState("D:\\EDCA_Desktop_Release\\edca_desktop");
  const [newAccessMode, setNewAccessMode] = useState<"workspace_write" | "read_only">("workspace_write");
  const [newSpaceId, setNewSpaceId] = useState("personal");
  const [newMaxRounds, setNewMaxRounds] = useState(3);

  // Add / Edit member modal
  const [showMemberModal, setShowMemberModal] = useState(false);
  const [editingMember, setEditingMember] = useState<GroupMember | null>(null);
  const [pickAgentType, setPickAgentType] = useState<"codex" | "antigravity" | "dsh">("codex");
  const [pickDisplayName, setPickDisplayName] = useState("");
  const [pickRole, setPickRole] = useState<"lead" | "worker">("worker");
  const [pickSpecialty, setPickSpecialty] = useState("");
  const [pickSessionId, setPickSessionId] = useState("");
  const [pickSessionTitle, setPickSessionTitle] = useState("");
  const [pickModel, setPickModel] = useState("");
  const [pickEffort, setPickEffort] = useState("");
  const [localSessions, setLocalSessions] = useState<LocalAgentSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [modelCatalog, setModelCatalog] = useState<AgentModelCatalog | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const currentGroup = useRef(activeGroupId);
  currentGroup.current = activeGroupId;
  const detailRef = useRef<GroupDetail | null>(null);
  detailRef.current = detail;
  const groupsRef = useRef<GroupSummary[]>([]);
  groupsRef.current = groups;
  const listBusy = useRef(false);
  const listTime = useRef(0);
  const detailTime = useRef(0);
  const detailRequest = useRef(0);
  const detailBusy = useRef(false);

  // Instant cold-start hydration of group list from IndexedDB
  useEffect(() => {
    if (revoked || !cacheKey) {
      if (revoked) {
        setGroups([]);
        setDetail(null);
      }
      return;
    }
    let cancelled = false;
    void loadCachedGroups(cacheKey).then((cached) => {
      if (!cancelled && cached && cached.length > 0 && groupsRef.current.length === 0) {
        setGroups(cached);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, revoked]);

  const loadGroups = useCallback(async (silent = false) => {
    if (!connected || (silent && listBusy.current)) return;
    listBusy.current = true;
    listTime.current = Date.now();
    try {
      const res = await mobileApi.groupList();
      const next = res.groups || [];
      setGroups(next);
      if (cacheKey) void saveCachedGroups(cacheKey, next);
    } catch (e: any) {
      if (!silent) setErrorMsg(e?.message || "加载群聊列表失败");
    } finally {
      listBusy.current = false;
    }
  }, [connected, cacheKey]);

  const loadAgents = useCallback(async (refresh = false) => {
    if (!connected || isTsnetMode) return;
    try {
      const res = await mobileApi.groupAgents(refresh);
      setAgents(res.agents || []);
    } catch {
      // ignore
    }
  }, [connected, isTsnetMode]);

  const loadDetail = useCallback(async (gid: string, silent = false) => {
    if (!connected || !gid || currentGroup.current !== gid || (silent && detailBusy.current)) return;
    const request = ++detailRequest.current;
    detailBusy.current = true;
    detailTime.current = Date.now();
    try {
      const existing = detailRef.current && detailRef.current.group?.group_id === gid
        ? detailRef.current
        : (cacheKey ? await loadCachedGroupDetail(cacheKey, gid) : null);
      const existingMsgs = existing?.messages || [];
      const afterId = existingMsgs.length > 0 ? existingMsgs[existingMsgs.length - 1].message_id : undefined;

      const d = await mobileApi.groupDetail(gid, afterId);
      if (request !== detailRequest.current || currentGroup.current !== gid) return;

      let mergedDetail: GroupDetail = d;
      if (d.incremental && existing) {
        const seen = new Set(existingMsgs.map((m) => m.message_id));
        const appended = (d.messages || []).filter((m) => !seen.has(m.message_id));
        mergedDetail = {
          ...d,
          messages: [...existingMsgs, ...appended],
        };
      }
      setDetail(mergedDetail);
      if (cacheKey) void saveCachedGroupDetail(cacheKey, gid, mergedDetail);
      setGroups(prev => {
        const updated = prev.map(g => g.group_id === gid
          ? { ...g, ...mergedDetail.group, active_run: mergedDetail.active_run } : g);
        if (cacheKey) void saveCachedGroups(cacheKey, updated);
        return updated;
      });
    } catch (e: any) {
      if (!silent && request === detailRequest.current && currentGroup.current === gid)
        setErrorMsg(e?.message || "加载群聊详情失败");
    } finally {
      if (request === detailRequest.current) detailBusy.current = false;
    }
  }, [connected, cacheKey]);

  useEffect(() => {
    if (!connected) return;
    void loadAgents(false);
    void loadGroups(false);
  }, [connected, loadAgents, loadGroups]);

  useEffect(() => {
    if (activeGroupId) {
      setTargetMemberId("");
      let cancelled = false;
      if (cacheKey && !revoked) {
        void loadCachedGroupDetail(cacheKey, activeGroupId).then((cached) => {
          if (!cancelled && currentGroup.current === activeGroupId) {
            if (cached) setDetail(cached);
            else setDetail(null);
            if (connected) void loadDetail(activeGroupId);
          }
        });
      } else {
        setDetail(null);
        if (connected) void loadDetail(activeGroupId);
      }
      return () => {
        cancelled = true;
      };
    } else {
      setDetail(null);
    }
  }, [activeGroupId, cacheKey, revoked, connected, loadDetail]);

  const isRunning = Boolean(detail?.active_run || detail?.group?.status === "running");
  const isWaitingReply = sending || isRunning;
  const watchedRunRef = useRef<string>("");

  // Register Android native background watcher so task completion pushes a system notification even when backgrounded
  useEffect(() => {
    if (!isTsnetMode || !Capacitor.isNativePlatform()) return;
    const rid = detail?.active_run?.run_id || "";
    const gid = detail?.group?.group_id || "";
    const gname = detail?.group?.name || "群聊协作";
    if (!rid || !gid || watchedRunRef.current === rid) return;
    const peerId = loadTsnetPrefs().selectedPeerId;
    if (!peerId) return;
    watchedRunRef.current = rid;
    void EdcaTsnet.watchTask({ peerId, groupId: gid, groupName: gname, runId: rid }).catch(() => {
      // ignore on unsupported platforms
    });
  }, [isTsnetMode, detail?.active_run?.run_id, detail?.group?.group_id, detail?.group?.name]);

  useEffect(() => {
    if (!isWaitingReply) {
      setWaitTick(0);
      return;
    }
    const baseSec = detail?.active_run?.elapsed_sec ?? 0;
    const startedAt = Date.now() - baseSec * 1000;
    setWaitTick(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    const t = window.setInterval(() => {
      setWaitTick(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(t);
  }, [isWaitingReply, detail?.active_run?.run_id]);

  useEffect(() => {
    if (!active || !connected) return;
    const interval = isRunning ? 1500 : 15000;
    const refresh = () => {
      if (document.hidden) return;
      if (activeGroupId) {
        if (Date.now() - detailTime.current >= interval) void loadDetail(activeGroupId, true);
      } else if (Date.now() - listTime.current >= 15000) {
        void loadGroups(true);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, interval);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active, activeGroupId, isRunning, connected, loadDetail, loadGroups]);

  const lastScrolled = useRef("");
  useEffect(() => {
    const marker = `${activeGroupId}:${detail?.messages?.length}:${sending ? 1 : 0}:${isRunning ? 1 : 0}`;
    if (!active || !detail || marker === lastScrolled.current) return;
    lastScrolled.current = marker;
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [active, activeGroupId, detail, sending, isRunning]);

  const fetchSessions = useCallback(async (atype: "codex" | "antigravity" | "dsh") => {
    if (isTsnetMode) return;
    setSessionsLoading(true);
    try {
      const res = await mobileApi.groupLocalSessions(atype, 40);
      setLocalSessions(res.sessions || []);
    } catch {
      setLocalSessions([]);
    } finally {
      setSessionsLoading(false);
    }
  }, [isTsnetMode]);

  const fetchModels = useCallback(async (atype: "codex" | "antigravity" | "dsh", refresh = false) => {
    if (isTsnetMode) return;
    setModelsLoading(true);
    try {
      const res = await mobileApi.groupModels(atype, refresh);
      setModelCatalog(res);
    } catch {
      setModelCatalog(null);
    } finally {
      setModelsLoading(false);
    }
  }, [isTsnetMode]);

  const openAddMember = () => {
    setEditingMember(null);
    const hasLead = Boolean(detail?.members?.some((m) => m.role === "lead"));
    const defType = (agents.find((a) => a.installed)?.agent_type || "codex") as "codex" | "antigravity" | "dsh";
    setPickAgentType(defType);
    setPickDisplayName("");
    setPickRole(hasLead ? "worker" : "lead");
    setPickSpecialty(hasLead ? "" : "任务拆解、分工协调与代码审查");
    setPickSessionId("");
    setPickSessionTitle("");
    setPickModel("");
    setPickEffort("");
    setShowMemberModal(true);
    void fetchSessions(defType);
    void fetchModels(defType, false);
  };

  const openEditMember = (m: GroupMember) => {
    setEditingMember(m);
    setPickAgentType(m.agent_type);
    setPickDisplayName(m.display_name);
    setPickRole(m.role);
    setPickSpecialty(m.specialty);
    setPickSessionId(m.session_id);
    setPickSessionTitle(m.session_title);
    const raw = (m.model_override || "").trim();
    if (m.agent_type === "codex" && raw.includes("@")) {
      const [b, e] = raw.split("@", 2);
      setPickModel(b.trim());
      setPickEffort(e.trim().toLowerCase());
    } else {
      setPickModel(raw);
      setPickEffort("");
    }
    setShowMemberModal(true);
    void fetchSessions(m.agent_type);
    void fetchModels(m.agent_type, false);
  };

  const handleSaveMember = async () => {
    if (!activeGroupId) return;
    const composedModel =
      pickAgentType === "codex" && pickEffort
        ? pickModel
          ? `${pickModel}@${pickEffort}`
          : `@${pickEffort}`
        : pickModel;
    try {
      if (editingMember) {
        await mobileApi.groupUpdateMember(activeGroupId, editingMember.member_id, {
          display_name: pickDisplayName.trim() || editingMember.display_name,
          role: pickRole,
          specialty: pickSpecialty.trim(),
          session_id: pickSessionId.trim(),
          session_title: pickSessionTitle.trim(),
          model_override: composedModel,
        });
      } else {
        await mobileApi.groupAddMember(activeGroupId, {
          agent_type: pickAgentType,
          display_name: pickDisplayName.trim() || AGENT_BADGE[pickAgentType]?.label || pickAgentType,
          role: pickRole,
          specialty: pickSpecialty.trim(),
          session_id: pickSessionId.trim(),
          session_title: pickSessionTitle.trim(),
          model_override: composedModel,
        });
      }
      setShowMemberModal(false);
      await loadDetail(activeGroupId);
      await loadGroups(true);
    } catch (e: any) {
      setErrorMsg(e?.message || "保存成员失败");
    }
  };

  const handleCreateGroup = async () => {
    if (!newName.trim()) return;
    try {
      const res = await mobileApi.groupCreate({
        name: newName.trim(),
        workspace_dir: newWorkspace.trim(),
        space_id: newSpaceId,
        access_mode: newAccessMode,
        max_rounds: newMaxRounds,
      });
      setShowCreateModal(false);
      setNewName("");
      await loadGroups(false);
      if (res.group?.group_id) {
        setActiveGroupId(res.group.group_id);
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "建群失败");
    }
  };

  const handleToggleAccessMode = async () => {
    if (!detail?.group) return;
    const nextMode = detail.group.access_mode === "read_only" ? "workspace_write" : "read_only";
    try {
      await mobileApi.groupUpdate(detail.group.group_id, { access_mode: nextMode });
      await loadDetail(detail.group.group_id);
      await loadGroups(true);
    } catch (e: any) {
      setErrorMsg(e?.message || "切换权限失败");
    }
  };

  const handleSend = async () => {
    const txt = inputText.trim();
    if (!connected) {
      setErrorMsg("正在连接电脑，连上后才能发送群聊消息");
      return;
    }
    if (!activeGroupId || !txt || sending) return;
    setSending(true);
    setPendingUserMsg(txt);
    setInputText("");
    setErrorMsg("");
    try {
      const res = await mobileApi.groupSendMessage(activeGroupId, txt, targetMemberId);
      if (!res.ok) {
        setErrorMsg(res.error || "发送失败");
        setInputText(txt);
      } else {
        if (isTsnetMode && Capacitor.isNativePlatform() && res.run_id) {
          const peerId = loadTsnetPrefs().selectedPeerId;
          if (peerId && watchedRunRef.current !== res.run_id) {
            watchedRunRef.current = res.run_id;
            void EdcaTsnet.watchTask({
              peerId,
              groupId: activeGroupId,
              groupName: detail?.group?.name || "群聊协作",
              runId: res.run_id,
            }).catch(() => {});
          }
        }
        await loadDetail(activeGroupId);
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "发送失败");
      setInputText(txt);
    } finally {
      setSending(false);
      setPendingUserMsg("");
    }
  };

  const handleCancelRun = async () => {
    if (!activeGroupId) return;
    try {
      await mobileApi.groupCancel(activeGroupId);
      await loadDetail(activeGroupId);
    } catch (e: any) {
      setErrorMsg(e?.message || "停止失败");
    }
  };

  const handleSaveToMemory = async (messageId: string) => {
    if (!activeGroupId) return;
    try {
      const res = await mobileApi.groupSaveMemory(activeGroupId, messageId);
      if (res.ok) {
        onMemorySaved();
        setSavedNotice("已存入电脑端 EDCA 长期记忆");
        window.setTimeout(() => setSavedNotice(""), 2500);
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "存入记忆失败");
    }
  };

  const hasOfflineGroups = !revoked && groups.length > 0;
  if (!connected && !hasOfflineGroups) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          padding: 24,
          textAlign: "center",
        }}
      >
        <Users size={34} color="var(--accent)" />
        <div style={{ fontSize: 17, fontWeight: 600 }}>
          {isTsnetMode ? (connectError ? "电脑连接未就绪" : "尚未获得群聊协作授权") : "连接电脑后即可远程操作群聊协作"}
        </div>
        <div style={{ color: "var(--ink-secondary)", maxWidth: 340, lineHeight: 1.6 }}>
          {connectError ||
            (isTsnetMode
              ? "请在电脑端「设备互联」中为这台手机开启「允许群聊协作（可调用电脑 Agent）」权限。"
              : "在手机、折叠屏或平板上直接调度电脑端的 Codex、Antigravity 与 DeepSeek Harness 协同写代码。")}
        </div>
        <button className="btn-primary" onClick={onOpenConnect}>
          前往设备互联
        </button>
      </div>
    );
  }

  const selectedModelMeta = (modelCatalog?.models || []).find((m) => m.id === pickModel);
  const allowedEfforts =
    selectedModelMeta?.efforts && selectedModelMeta.efforts.length > 0
      ? (modelCatalog?.effort_options || []).filter(
          (opt) => !opt.id || selectedModelMeta.efforts!.includes(opt.id)
        )
      : modelCatalog?.effort_options || [];

  return (
    <div className={`split-layout ${activeGroupId ? "has-selection" : ""}`}>
      {/* Left Pane: Group List & PC Agent Status */}
      <div className="pane-left">
        <div
          style={{
            padding: 12,
            borderBottom: "1px solid var(--border-hairline)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Agent 协作群聊</div>
            <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
              {isTsnetMode
                ? `共 ${groups.length} 个已有群聊`
                : `电脑端就绪 ${agents.filter((a) => a.installed).length}/${agents.length || 3} 款 CLI`}
            </div>
          </div>
          {!isTsnetMode && (
            <button className="btn-primary" style={{ padding: "6px 10px", minHeight: 32 }} onClick={() => setShowCreateModal(true)}>
              <Plus size={14} /> 建群
            </button>
          )}
        </div>

        <div className="scroll-y" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8 }}>
          {groups.length === 0 && (
            <div style={{ textAlign: "center", padding: 28, color: "var(--ink-muted)" }}>
              {isTsnetMode ? "电脑端暂无已有群聊" : "还没有群聊，点右上角「建群」开始协作"}
            </div>
          )}
          {groups.map((g) => {
            const active = g.group_id === activeGroupId;
            return (
              <div
                key={g.group_id}
                onClick={() => setActiveGroupId(g.group_id)}
                style={{
                  padding: 12,
                  borderRadius: 12,
                  border: `1px solid ${active ? "var(--accent)" : "var(--border-hairline)"}`,
                  background: active ? "var(--bg-selected)" : "var(--bg-paper)",
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  flexShrink: 0,
                  gap: 4,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>{g.name}</span>
                  {g.status === "running" && <Loader2 size={14} color="var(--accent)" className="spin" />}
                </div>
                <div style={{ fontSize: 11.5, color: "var(--ink-muted)", display: "flex", gap: 8 }}>
                  <span>{g.member_count || 0} 成员</span>
                  <span>·</span>
                  <span>{g.access_mode === "read_only" ? "只读模式" : "允许读写代码"}</span>
                </div>
              </div>
            );
          })}
        </div>

        {!isTsnetMode && (
          <div
            style={{
              padding: 10,
              borderTop: "1px solid var(--border-hairline)",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11.5, color: "var(--ink-muted)" }}>
              <span>电脑端可拉入 Agent</span>
              <button
                style={{ border: "none", background: "transparent", color: "var(--ink-secondary)", cursor: "pointer" }}
                onClick={() => void loadAgents(true)}
              >
                <RefreshCw size={12} />
              </button>
            </div>
            {agents.map((a) => (
              <div key={a.agent_type} style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                <span>{a.display_name}</span>
                <span style={{ color: a.installed ? "var(--status-ok)" : "var(--ink-muted)" }}>
                  {a.installed ? "已就绪" : "未安装"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Center Pane: Chat Stream & Composer */}
      <div className="pane-center">
        {!detail ? (
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--ink-muted)",
              gap: 8,
              padding: 24,
            }}
          >
            <MessageSquare size={28} />
            <div>选择一个群聊开始远程协作</div>
          </div>
        ) : (
          <>
            {/* Group Header */}
            <div
              style={{
                padding: "10px 12px",
                borderBottom: "1px solid var(--border-hairline)",
                background: "var(--bg-panel)",
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <button
                className="btn-ghost mobile-only-back"
                style={{ padding: "6px 10px" }}
                onClick={() => setActiveGroupId("")}
              >
                <ArrowLeft size={16} />
              </button>
              <div style={{ flex: 1, minWidth: 120 }}>
                <div style={{ fontWeight: 700, fontSize: 15, display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span>{detail.group.name}</span>
                  {isTsnetMode ? (
                    <span className={detail.group.access_mode === "read_only" ? "badge badge-warn" : "badge badge-accent"}>
                      {detail.group.access_mode === "read_only" ? <Lock size={11} /> : <Code2 size={11} />}
                      {detail.group.access_mode === "read_only" ? "只读" : "读写代码"}
                    </span>
                  ) : (
                    <button
                      className={detail.group.access_mode === "read_only" ? "badge badge-warn" : "badge badge-accent"}
                      style={{ cursor: "pointer" }}
                      onClick={() => void handleToggleAccessMode()}
                      title="点击切换远程代码读写权限"
                    >
                      {detail.group.access_mode === "read_only" ? <Lock size={11} /> : <Code2 size={11} />}
                      {detail.group.access_mode === "read_only" ? "只读" : "读写代码"}
                    </button>
                  )}
                </div>
                <div style={{ fontSize: 11, color: "var(--ink-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {detail.group.workspace_dir}
                </div>
              </div>
              {isRunning && (
                <button className="btn-danger" style={{ padding: "6px 10px", minHeight: 32 }} onClick={() => void handleCancelRun()}>
                  <Square size={12} /> 停止
                </button>
              )}
              <button
                className="btn-ghost drawer-toggle-btn"
                style={{ padding: "6px 10px", minHeight: 32 }}
                onClick={() => setDrawerOpen(true)}
              >
                <Users size={15} /> {detail.members.length}
              </button>
            </div>

            {errorMsg && (
              <div style={{ padding: "8px 12px", background: "var(--status-err-bg)", color: "var(--status-err)", fontSize: 12.5 }}>
                {errorMsg}
              </div>
            )}
            {savedNotice && (
              <div style={{ padding: "8px 12px", background: "var(--status-ok-bg)", color: "var(--status-ok)", fontSize: 12.5, display: "flex", alignItems: "center", gap: 6 }}>
                <CheckCircle2 size={14} /> {savedNotice}
              </div>
            )}

            {/* Chat Messages */}
            <div className="scroll-y" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
              {detail.messages.length === 0 && (
                <div style={{ textAlign: "center", padding: 32, color: "var(--ink-muted)" }}>
                  拉入 Agent 成员后，直接发任务目标，主 Agent 会自动拆解并派发给子 Agent。
                </div>
              )}
              {detail.messages.map((msg) => {
                const ab = AGENT_BADGE[msg.agent_type];
                return (
                  <div key={msg.message_id} className={`msg-row ${msg.sender_type}`}>
                    {msg.sender_type !== "system" && (
                      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--ink-secondary)" }}>
                        <strong style={{ color: "var(--ink-primary)" }}>{msg.sender_name}</strong>
                        {msg.role_badge && <span className="badge badge-warn">{msg.role_badge}</span>}
                        {ab && (
                          <span className="badge" style={{ color: ab.color, borderColor: `${ab.color}55` }}>
                            {ab.label}
                          </span>
                        )}
                        <span style={{ color: "var(--ink-muted)" }}>{(msg.created_at || "").slice(11, 19)}</span>
                      </div>
                    )}
                    <div className="msg-bubble">{msg.content}</div>
                    {msg.sender_type === "agent" && canMemory && (
                      <button
                        style={{
                          border: "none",
                          background: "transparent",
                          color: "var(--ink-muted)",
                          fontSize: 11.5,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          cursor: "pointer",
                          padding: "2px 4px",
                        }}
                        onClick={() => void handleSaveToMemory(msg.message_id)}
                      >
                        <BookmarkPlus size={12} /> 存入 EDCA 记忆
                      </button>
                    )}
                  </div>
                );
              })}
              {pendingUserMsg && (
                <div className="msg-row user" style={{ opacity: 0.85 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--ink-muted)" }}>
                    <span>正在发送…</span>
                  </div>
                  <div className="msg-bubble">{pendingUserMsg}</div>
                </div>
              )}
              {isWaitingReply && (() => {
                const run = detail.active_run;
                const phase = run?.phase || "";
                const activeNames = run?.active_members?.length ? run.active_members.join("、") : "";
                let title = "Agent 正在思考中";
                if (sending && !run) {
                  title = "正在发送给电脑端 Agent";
                } else if (phase.includes("plan") || phase === "starting") {
                  title = `${activeNames || "主 Agent"} 正在分析任务并规划`;
                } else if (phase.includes("synth")) {
                  title = `${activeNames || "主 Agent"} 正在整理结果与回复`;
                } else if (activeNames) {
                  title = `${activeNames} 正在思考与执行`;
                }
                const logs = Array.isArray(run?.logs) ? run!.logs : [];
                const lastLog = logs.length > 0 ? (logs[logs.length - 1]?.message || logs[logs.length - 1]?.text || "") : "";
                return (
                  <div className="thinking-card" role="status" aria-live="polite">
                    <Loader2 size={18} color="var(--accent)" className="spin" style={{ flexShrink: 0, marginTop: 2 }} />
                    <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: "var(--accent)", display: "flex", alignItems: "center", flexWrap: "wrap" }}>
                        <span>{title}</span>
                        <span className="thinking-dots" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                        </span>
                      </div>
                      <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                        {run ? `第 ${run.round_index} 轮协作 · ` : ""}
                        已思考 {waitTick}s{lastLog ? ` · ${lastLog.slice(0, 48)}` : " · 电脑端正在处理中，请稍候"}
                      </div>
                    </div>
                  </div>
                );
              })()}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer */}
            <div
              style={{
                padding: "10px 12px",
                borderTop: "1px solid var(--border-hairline)",
                background: "var(--bg-panel)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
                <button
                  className={!targetMemberId ? "badge badge-accent" : "badge"}
                  style={{ cursor: "pointer", whiteSpace: "nowrap", padding: "4px 10px" }}
                  onClick={() => setTargetMemberId("")}
                >
                  全群（主 Agent 统筹）
                </button>
                {detail.members.map((m) => (
                  <button
                    key={m.member_id}
                    className={targetMemberId === m.member_id ? "badge badge-accent" : "badge"}
                    style={{ cursor: "pointer", whiteSpace: "nowrap", padding: "4px 10px" }}
                    onClick={() => setTargetMemberId(m.member_id)}
                  >
                    @{m.display_name}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
                <textarea
                  className="field-textarea"
                  rows={2}
                  style={{ resize: "none", minHeight: 44 }}
                  placeholder={targetMemberId ? "直接向选中的 Agent 发指令..." : "输入任务目标，主 Agent 会拆解分工..."}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                />
                <button
                  className="btn-primary"
                  style={{ height: 44, padding: "0 16px" }}
                  disabled={sending || isRunning || !inputText.trim()}
                  onClick={() => void handleSend()}
                >
                  <Send size={15} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Right Pane (Persistent on Tablet >=1100px, Slide-over Drawer on Phone & Foldable) */}
      {drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}
      <div className={`pane-right ${drawerOpen ? "drawer-open" : ""}`}>
        <div
          style={{
            padding: "10px 12px",
            borderBottom: "1px solid var(--border-hairline)",
            display: "flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <button
            className={rightTab === "members" ? "btn-primary" : "btn-ghost"}
            style={{ flex: 1, minHeight: 32, padding: "4px 8px", fontSize: 12.5 }}
            onClick={() => setRightTab("members")}
          >
            群成员 ({detail?.members.length || 0})
          </button>
          <button
            className={rightTab === "tasks" ? "btn-primary" : "btn-ghost"}
            style={{ flex: 1, minHeight: 32, padding: "4px 8px", fontSize: 12.5 }}
            onClick={() => setRightTab("tasks")}
          >
            分工任务 ({detail?.tasks.length || 0})
          </button>
          {drawerOpen && (
            <button className="btn-ghost" style={{ padding: 6, minHeight: 32 }} onClick={() => setDrawerOpen(false)}>
              <X size={15} />
            </button>
          )}
        </div>

        <div className="scroll-y" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
          {rightTab === "members" ? (
            <>
              {!isTsnetMode && (
                <button className="btn-primary" style={{ width: "100%" }} disabled={!detail} onClick={openAddMember}>
                  <UserPlus size={15} /> 拉入 Agent 聊天（选已有会话）
                </button>
              )}
              {(detail?.members || []).map((m) => {
                const ab = AGENT_BADGE[m.agent_type];
                return (
                  <div
                    key={m.member_id}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      border: `1px solid ${m.role === "lead" ? "rgba(251,191,36,0.45)" : "var(--border-hairline)"}`,
                      background: "var(--bg-paper)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, fontWeight: 600 }}>
                        {m.role === "lead" && <Crown size={14} color="var(--status-warn)" />}
                        <span>{m.display_name}</span>
                      </div>
                      {ab && (
                        <span className="badge" style={{ color: ab.color }}>
                          {ab.label}
                        </span>
                      )}
                    </div>
                    {m.model_override && (
                      <div style={{ fontSize: 11.5, color: "var(--accent)" }}>模型：{m.model_override}</div>
                    )}
                    <div style={{ fontSize: 11.5, color: "var(--ink-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      会话：{m.session_id ? `${m.session_id.slice(0, 18)}…` : "新建（首次发言自动绑定）"}
                    </div>
                    {!isTsnetMode && (
                      <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
                        {m.role !== "lead" && (
                          <button
                            className="btn-ghost"
                            style={{ fontSize: 11.5, padding: "4px 8px", minHeight: 28 }}
                            onClick={async () => {
                              await mobileApi.groupUpdateMember(activeGroupId, m.member_id, { role: "lead" });
                              await loadDetail(activeGroupId);
                            }}
                          >
                            设为主 Agent
                          </button>
                        )}
                        <button
                          className="btn-ghost"
                          style={{ fontSize: 11.5, padding: "4px 8px", minHeight: 28 }}
                          onClick={() => openEditMember(m)}
                        >
                          编辑 / 选模型
                        </button>
                        <button
                          className="btn-danger"
                          style={{ fontSize: 11.5, padding: "4px 8px", minHeight: 28, marginLeft: "auto" }}
                          onClick={async () => {
                            await mobileApi.groupRemoveMember(activeGroupId, m.member_id);
                            await loadDetail(activeGroupId);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          ) : (
            <>
              {(detail?.tasks || []).length === 0 && (
                <div style={{ textAlign: "center", padding: 28, color: "var(--ink-muted)" }}>
                  主 Agent 派发子任务后会显示在这里
                </div>
              )}
              {(detail?.tasks || []).map((t) => (
                <div
                  key={t.task_id}
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    border: "1px solid var(--border-hairline)",
                    background: "var(--bg-paper)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                    <strong style={{ fontSize: 13 }}>{t.title}</strong>
                    <span className="badge badge-accent">{t.status}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                    执行者：{t.assignee_name} · 第 {t.round_index} 轮
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--ink-secondary)" }}>{t.instruction}</div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      {/* Create Group Modal */}
      {showCreateModal && (
        <div className="modal-backdrop" onClick={() => setShowCreateModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>新建 Agent 协作群聊</span>
              <button className="btn-ghost" style={{ padding: 6 }} onClick={() => setShowCreateModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>群聊名称</div>
                <input className="field-input" placeholder="例如：EDCA 移动端开发群" value={newName} onChange={(e) => setNewName(e.target.value)} />
              </div>
              <div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>电脑端工作区目录</div>
                <input className="field-input" value={newWorkspace} onChange={(e) => setNewWorkspace(e.target.value)} />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>代码权限</div>
                  <select className="field-select" value={newAccessMode} onChange={(e) => setNewAccessMode(e.target.value as any)}>
                    <option value="workspace_write">允许读写代码</option>
                    <option value="read_only">仅只读讨论</option>
                  </select>
                </div>
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>最多分工轮次</div>
                  <select className="field-select" value={newMaxRounds} onChange={(e) => setNewMaxRounds(Number(e.target.value))}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>{n} 轮</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>关联记忆空间</div>
                <select className="field-select" value={newSpaceId} onChange={(e) => setNewSpaceId(e.target.value)}>
                  {spaces.map((s) => (
                    <option key={s.space_id} value={s.space_id}>{s.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn-ghost" onClick={() => setShowCreateModal(false)}>取消</button>
              <button className="btn-primary" disabled={!newName.trim()} onClick={() => void handleCreateGroup()}>创建</button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Member Modal */}
      {showMemberModal && (
        <div className="modal-backdrop" onClick={() => setShowMemberModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>{editingMember ? "编辑成员 / 切换模型" : "拉入 Agent 聊天"}</span>
              <button className="btn-ghost" style={{ padding: 6 }} onClick={() => setShowMemberModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              {!editingMember && (
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>选择 Agent 软件</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                    {(["codex", "antigravity", "dsh"] as const).map((t) => (
                      <button
                        key={t}
                        className={pickAgentType === t ? "btn-primary" : "btn-ghost"}
                        style={{ fontSize: 12, padding: "6px 4px" }}
                        onClick={() => {
                          setPickAgentType(t);
                          setPickModel("");
                          setPickEffort("");
                          setPickSessionId("");
                          void fetchSessions(t);
                          void fetchModels(t, false);
                        }}
                      >
                        {AGENT_BADGE[t].label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>群内昵称</div>
                  <input className="field-input" placeholder="例如：gpt指挥" value={pickDisplayName} onChange={(e) => setPickDisplayName(e.target.value)} />
                </div>
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>角色</div>
                  <select className="field-select" value={pickRole} onChange={(e) => setPickRole(e.target.value as any)}>
                    <option value="lead">主 Agent（统筹分工）</option>
                    <option value="worker">子 Agent（执行任务）</option>
                  </select>
                </div>
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <span style={{ fontSize: 12, color: "var(--ink-secondary)" }}>选择模型（电脑端自动扫描）</span>
                  <button
                    style={{ border: "none", background: "transparent", color: "var(--accent)", fontSize: 12, cursor: "pointer" }}
                    onClick={() => void fetchModels(pickAgentType, true)}
                  >
                    {modelsLoading ? "扫描中..." : "重新扫描"}
                  </button>
                </div>
                <select className="field-select" value={pickModel} onChange={(e) => setPickModel(e.target.value)}>
                  <option value="">沿用软件默认模型</option>
                  {(modelCatalog?.models || []).map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </div>

              {pickAgentType === "codex" && allowedEfforts.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>Codex 推理强度</div>
                  <select className="field-select" value={pickEffort} onChange={(e) => setPickEffort(e.target.value)}>
                    {allowedEfforts.map((opt) => (
                      <option key={opt.id || "default"} value={opt.id}>{opt.label}</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>
                  绑定电脑端已有会话（{sessionsLoading ? "扫描中..." : `${localSessions.length} 条`}）
                </div>
                <select
                  className="field-select"
                  value={pickSessionId}
                  onChange={(e) => {
                    const sid = e.target.value;
                    setPickSessionId(sid);
                    const found = localSessions.find((s) => s.session_id === sid);
                    setPickSessionTitle(found?.title || "");
                  }}
                >
                  <option value="">新建独立会话（首次发言自动绑定）</option>
                  {localSessions.map((s) => (
                    <option key={s.session_id} value={s.session_id}>
                      {s.title} ({s.session_id.slice(0, 10)})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn-ghost" onClick={() => setShowMemberModal(false)}>取消</button>
              <button className="btn-primary" onClick={() => void handleSaveMember()}>保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
