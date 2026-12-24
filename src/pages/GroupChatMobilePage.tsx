import React, { useCallback, useEffect, useRef, useState } from "react";
import "../styles/pages-groupchat.css";
import {
  ArrowLeft,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  Code2,
  Crown,
  Loader2,
  Lock,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Send,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
  Zap,
} from "lucide-react";
import {
  AgentModelCatalog,
  AgentQuotaInfo,
  GroupAgentInfo,
  GroupDetail,
  GroupMember,
  GroupSchedule,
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
  const [quotas, setQuotas] = useState<AgentQuotaInfo[]>([]);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string>("");
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [rightTab, setRightTab] = useState<"members" | "tasks" | "schedules">("members");
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Schedule modal state
  const [showSchedModal, setShowSchedModal] = useState(false);
  const [schedTitle, setSchedTitle] = useState("");
  const [schedPrompt, setSchedPrompt] = useState("");
  const [schedType, setSchedType] = useState<"daily" | "interval" | "once">("once");
  const [schedDailyTime, setSchedDailyTime] = useState("09:00");
  const [schedIntervalMins, setSchedIntervalMins] = useState(180);
  const [schedOnceAt, setSchedOnceAt] = useState("");
  const [schedSaving, setSchedSaving] = useState(false);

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

  const loadQuotas = useCallback(async () => {
    if (!connected) return;
    try {
      const res = await mobileApi.groupQuotas();
      setQuotas(res.quotas || []);
    } catch {
      // ignore
    }
  }, [connected]);

  useEffect(() => {
    if (!connected) return;
    void loadAgents(false);
    void loadQuotas();
    void loadGroups(false);
  }, [connected, loadAgents, loadQuotas, loadGroups]);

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

  const handleSend = async (deliveryMode: "queue" | "interject" = "queue") => {
    const txt = inputText.trim();
    if (!connected) {
      setErrorMsg("正在连接电脑，连上后才能发送群聊消息");
      return;
    }
    if (!activeGroupId || !txt || sending) return;
    const midRun = isRunning;
    setSending(true);
    if (!midRun || deliveryMode === "interject") setPendingUserMsg(txt);
    setInputText("");
    setErrorMsg("");
    try {
      const res = await mobileApi.groupSendMessage(activeGroupId, txt, targetMemberId, deliveryMode);
      if (!res.ok) {
        setErrorMsg(res.error || "发送失败");
        setInputText(txt);
      } else {
        if (midRun) {
          if (res.delivery_mode === "interject" || res.queued_followup) {
            setSavedNotice("已插话注入，Agent 下一步优先处理");
          } else {
            setSavedNotice(`已加入排队（${res.queue_length ?? 1} 条），任务结束后自动发送`);
          }
          window.setTimeout(() => setSavedNotice(""), 2500);
        }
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

  const handlePromoteQueued = async (qid: string) => {
    if (!activeGroupId) return;
    try {
      await mobileApi.groupPromoteQueued(activeGroupId, qid);
      setSavedNotice(isRunning ? "已转为插话注入" : "已立即发送");
      window.setTimeout(() => setSavedNotice(""), 2200);
      await loadDetail(activeGroupId);
    } catch (e: any) {
      setErrorMsg(e?.message || "插话失败");
    }
  };

  const handleDeleteQueued = async (qid: string) => {
    if (!activeGroupId) return;
    try {
      await mobileApi.groupDeleteQueued(activeGroupId, qid);
      await loadDetail(activeGroupId);
    } catch (e: any) {
      setErrorMsg(e?.message || "撤回失败");
    }
  };

  const handleClearQueue = async () => {
    if (!activeGroupId) return;
    try {
      await mobileApi.groupClearQueued(activeGroupId);
      await loadDetail(activeGroupId);
    } catch (e: any) {
      setErrorMsg(e?.message || "清空队列失败");
    }
  };

  const openNewScheduleModal = () => {
    setSchedTitle("");
    setSchedPrompt("");
    setSchedType("once");
    setSchedDailyTime("09:00");
    setSchedIntervalMins(180);
    const soon = new Date(Date.now() + 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    setSchedOnceAt(`${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}T${pad(soon.getHours())}:${pad(soon.getMinutes())}`);
    setShowSchedModal(true);
  };

  const handleSaveSchedule = async () => {
    if (!activeGroupId || !schedPrompt.trim() || schedSaving) return;
    setSchedSaving(true);
    setErrorMsg("");
    try {
      const res = await mobileApi.groupCreateSchedule(activeGroupId, {
        title: schedTitle.trim() || schedPrompt.trim().slice(0, 24),
        prompt: schedPrompt.trim(),
        schedule_type: schedType,
        daily_time: schedDailyTime || "09:00",
        interval_minutes: Math.max(5, Math.min(10080, Number(schedIntervalMins) || 180)),
        ...(schedType === "once" && schedOnceAt ? { next_run_at: schedOnceAt } : {}),
        enabled: true,
      });
      if (!res.ok) setErrorMsg(res.error || "保存失败");
      else {
        setShowSchedModal(false);
        setSavedNotice(schedType === "once" ? "已预约单次定点唤醒" : "已创建定时任务");
        window.setTimeout(() => setSavedNotice(""), 2500);
        await loadDetail(activeGroupId);
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "保存失败");
    } finally {
      setSchedSaving(false);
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
        <button className="btn btn-primary" onClick={onOpenConnect}>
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
        <div className="gc-list-head">
          <div>
            <div className="gc-list-title">Agent 协作群聊</div>
            <div className="gc-list-sub">
              {isTsnetMode
                ? `共 ${groups.length} 个已有群聊`
                : `电脑端就绪 ${agents.filter((a) => a.installed).length}/${agents.length || 3} 款 CLI`}
            </div>
          </div>
          {!isTsnetMode && (
            <button className="btn btn-primary btn-sm" onClick={() => setShowCreateModal(true)}>
              <Plus size={14} /> 建群
            </button>
          )}
        </div>

        <div className="scroll-y gc-list">
          {groups.length === 0 && (
            <div className="empty">
              <div className="empty-icon"><MessageSquare size={22} /></div>
              <div className="empty-title">还没有群聊</div>
              <div className="empty-hint">{isTsnetMode ? "电脑端暂无已有群聊" : "点右上角「建群」开始协作"}</div>
            </div>
          )}
          {groups.map((g) => {
            const active = g.group_id === activeGroupId;
            return (
              <div
                key={g.group_id}
                role="button"
                tabIndex={0}
                onClick={() => setActiveGroupId(g.group_id)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setActiveGroupId(g.group_id); } }}
                className={`gc-group-card ${active ? "active" : ""}`}
              >
                <div className="gc-group-name">
                  <span>{g.name}</span>
                  {g.status === "running" && <Loader2 size={14} color="var(--accent)" className="spin" />}
                </div>
                <div className="gc-group-meta">
                  <span>{g.member_count || 0} 成员</span>
                  <span>·</span>
                  <span>{g.access_mode === "read_only" ? "只读模式" : "允许读写代码"}</span>
                </div>
              </div>
            );
          })}
        </div>

        {connected && (
          <div className="gc-quota">
            <div className="gc-quota-head">
              <span>电脑端额度与 Agent</span>
              <button
                className="btn btn-ghost btn-sm btn-icon"
                aria-label="刷新额度"
                onClick={() => { void loadAgents(true); void loadQuotas(); }}
              >
                <RefreshCw size={13} />
              </button>
            </div>
            {(quotas.length > 0 ? quotas : agents.map((a) => ({ ...a, local_session_count: 0, quota_available: false, quota_status: "", quota_rows: [] }))).map((q) => (
              <div key={q.agent_type} className="gc-quota-item">
                <div className="gc-quota-row">
                  <span className="gc-quota-name">
                    <span>{q.display_name}</span>
                    {"plan_type" in q && q.plan_type && (
                      <span className="badge" style={{ background: "var(--accent-soft)", color: "var(--accent)", textTransform: "capitalize" }}>
                        {q.plan_type}
                      </span>
                    )}
                  </span>
                  <span className="gc-quota-status" style={{ color: q.installed ? "var(--status-ok)" : "var(--ink-muted)" }}>
                    {q.installed ? "已就绪" : "未安装"}
                  </span>
                </div>
                {q.installed && q.quota_available && q.quota_rows && q.quota_rows.length > 0 && (
                  <div className="gc-quota-grid">
                    {q.quota_rows.map((row, idx) => (
                      <div key={idx} className="gc-quota-cell">
                        <span>{row.label}</span>
                        <strong>{row.remaining}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Center Pane: Chat Stream & Composer */}
      <div className="pane-center">
        {!detail ? (
          <div className="empty" style={{ flex: 1 }}>
            <div className="empty-icon"><MessageSquare size={24} /></div>
            <div className="empty-title">选择一个群聊开始远程协作</div>
          </div>
        ) : (
          <>
            {/* Group Header */}
            <div className="gc-chat-head">
              <button
                className="btn btn-ghost btn-icon mobile-only-back"
                aria-label="返回群聊列表"
                onClick={() => setActiveGroupId("")}
              >
                <ArrowLeft size={17} />
              </button>
              <div className="gc-chat-title">
                <div className="gc-chat-name">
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
                <div className="gc-chat-path">
                  {detail.group.workspace_dir}
                </div>
              </div>
              {isRunning && (
                <button className="btn btn-danger btn-sm" onClick={() => void handleCancelRun()}>
                  <Square size={12} /> 停止
                </button>
              )}
              <button
                className="btn btn-ghost btn-sm drawer-toggle-btn"
                onClick={() => setDrawerOpen(true)}
              >
                <Users size={15} /> {detail.members.length}
              </button>
            </div>

            {errorMsg && <div className="gc-notice err">{errorMsg}</div>}
            {savedNotice && (
              <div className="gc-notice ok">
                <CheckCircle2 size={14} /> {savedNotice}
              </div>
            )}

            {/* Chat Messages */}
            <div className="scroll-y gc-messages">
              {detail.messages.length === 0 && (
                <div className="empty">
                  <div className="empty-icon"><MessageSquare size={22} /></div>
                  <div className="empty-title">还没有消息</div>
                  <div className="empty-hint">拉入 Agent 成员后，直接发任务目标，主 Agent 会自动拆解并派发给子 Agent。</div>
                </div>
              )}
              {detail.messages.map((msg) => {
                const ab = AGENT_BADGE[msg.agent_type];
                return (
                  <div key={msg.message_id} className={`msg-row ${msg.sender_type}`}>
                    {msg.sender_type !== "system" && (
                      <div className="gc-msg-meta">
                        <strong>{msg.sender_name}</strong>
                        {msg.role_badge && <span className="badge badge-warn">{msg.role_badge}</span>}
                        {ab && (
                          <span className="badge" style={{ color: ab.color, borderColor: `${ab.color}55` }}>
                            {ab.label}
                          </span>
                        )}
                        <time>{(msg.created_at || "").slice(11, 19)}</time>
                      </div>
                    )}
                    <div className="msg-bubble">{msg.content}</div>
                    {msg.sender_type === "agent" && canMemory && (
                      <button
                        className="gc-msg-action"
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
                  <div className="gc-msg-meta">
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
            <div className="gc-composer">
              <div className="gc-targets">
                <button
                  className={`gc-target ${!targetMemberId ? "active" : ""}`}
                  onClick={() => setTargetMemberId("")}
                >
                  全群（主 Agent 统筹）
                </button>
                {detail.members.map((m) => (
                  <button
                    key={m.member_id}
                    className={`gc-target ${targetMemberId === m.member_id ? "active" : ""}`}
                    onClick={() => setTargetMemberId(m.member_id)}
                  >
                    @{m.display_name}
                  </button>
                ))}
              </div>
              {/* Antigravity-style Queued Messages Tray */}
              {(detail.queued_messages || []).length > 0 && (
                <div className="gc-queue">
                  <div className="gc-queue-head">
                    <span>
                      <Clock size={11} /> 待发送队列（{(detail.queued_messages || []).length}）
                    </span>
                    <button
                      className="gc-link-btn"
                      onClick={() => void handleClearQueue()}
                    >
                      清空
                    </button>
                  </div>
                  {(detail.queued_messages || []).map((qm, idx) => (
                    <div key={qm.queue_id} className="gc-queue-item">
                      <span className="idx">#{idx + 1}</span>
                      <span className="txt">
                        {qm.content}
                      </span>
                      <button
                        className="gc-link-btn warn"
                        onClick={() => void handlePromoteQueued(qm.queue_id)}
                      >
                        <Zap size={11} /> 插话
                      </button>
                      <button
                        className="gc-link-btn"
                        aria-label="删除排队消息"
                        onClick={() => void handleDeleteQueued(qm.queue_id)}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="gc-send-row">
                <textarea
                  className="field-textarea"
                  rows={2}
                  placeholder={
                    isRunning
                      ? "协作运行中：可排队等待自动发送，或点「插话」立即注入..."
                      : targetMemberId
                      ? "直接向选中的 Agent 发指令..."
                      : "输入任务目标，主 Agent 会拆解分工..."
                  }
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                />
                {isRunning ? (
                  <div className="gc-send-col">
                    <button
                      type="button"
                      className="gc-interject"
                      disabled={sending || !inputText.trim()}
                      onClick={() => void handleSend("interject")}
                    >
                      <Zap size={11} /> 插话
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ height: 28, minHeight: 28, padding: "0 10px", fontSize: 11.5 }}
                      disabled={sending || !inputText.trim()}
                      onClick={() => void handleSend("queue")}
                    >
                      <Clock size={11} /> 排队
                    </button>
                  </div>
                ) : (
                  <button
                    className="btn btn-primary"
                    style={{ height: 46, minHeight: 46, width: 46, padding: 0 }}
                    aria-label="发送"
                    disabled={sending || !inputText.trim()}
                    onClick={() => void handleSend("queue")}
                  >
                    <Send size={15} />
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Right Pane (Persistent on Tablet >=1100px, Slide-over Drawer on Phone & Foldable) */}
      {drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}
      <div className={`pane-right ${drawerOpen ? "drawer-open" : ""}`}>
        <div className="gc-side-head">
          <div className="segmented" role="tablist" aria-label="群聊信息">
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "members"}
              className={`segmented-btn ${rightTab === "members" ? "active" : ""}`}
              onClick={() => setRightTab("members")}
            >
              成员 {detail?.members.length || 0}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "tasks"}
              className={`segmented-btn ${rightTab === "tasks" ? "active" : ""}`}
              onClick={() => setRightTab("tasks")}
            >
              分工 {detail?.tasks.length || 0}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === "schedules"}
              className={`segmented-btn ${rightTab === "schedules" ? "active" : ""}`}
              onClick={() => setRightTab("schedules")}
            >
              定时 {detail?.schedules?.length || 0}
            </button>
          </div>
          {drawerOpen && (
            <button className="btn btn-ghost btn-icon" aria-label="关闭" onClick={() => setDrawerOpen(false)}>
              <X size={15} />
            </button>
          )}
        </div>

        <div className="scroll-y gc-side-list">
          {rightTab === "members" ? (
            <>
              {!isTsnetMode && (
                <button className="btn btn-primary btn-block" disabled={!detail} onClick={openAddMember}>
                  <UserPlus size={15} /> 拉入 Agent 聊天（选已有会话）
                </button>
              )}
              {(detail?.members || []).map((m) => {
                const ab = AGENT_BADGE[m.agent_type];
                return (
                  <div key={m.member_id} className={`gc-card ${m.role === "lead" ? "lead" : ""}`}>
                    <div className="gc-card-head">
                      <div className="gc-card-name">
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
                      <div className="gc-card-line model">模型：{m.model_override}</div>
                    )}
                    <div className="gc-card-line">
                      会话：{m.session_id ? `${m.session_id.slice(0, 18)}…` : "新建（首次发言自动绑定）"}
                    </div>
                    {!isTsnetMode && (
                      <div className="gc-card-actions">
                        {m.role !== "lead" && (
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={async () => {
                              await mobileApi.groupUpdateMember(activeGroupId, m.member_id, { role: "lead" });
                              await loadDetail(activeGroupId);
                            }}
                          >
                            设为主 Agent
                          </button>
                        )}
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => openEditMember(m)}
                        >
                          编辑 / 选模型
                        </button>
                        <button
                          className="btn btn-danger btn-sm"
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
          ) : rightTab === "tasks" ? (
            <>
              {(detail?.tasks || []).length === 0 && (
                <div className="empty">
                  <div className="empty-title">暂无分工</div>
                  <div className="empty-hint">主 Agent 派发子任务后会显示在这里</div>
                </div>
              )}
              {(detail?.tasks || []).map((t) => (
                <div key={t.task_id} className="gc-card">
                  <div className="gc-card-head">
                    <strong className="gc-card-title">{t.title}</strong>
                    <span className="badge badge-accent">{t.status}</span>
                  </div>
                  <div className="gc-card-line">
                    执行者：{t.assignee_name} · 第 {t.round_index} 轮
                  </div>
                  <div className="gc-card-text">{t.instruction}</div>
                </div>
              ))}
            </>
          ) : (
            <>
              {detail && (
                <label className="gc-check">
                  <input
                    type="checkbox"
                    checked={detail.group.policy?.quota_auto_wakeup !== false}
                    onChange={async (e) => {
                      try {
                        await mobileApi.groupUpdatePolicy(detail.group.group_id, {
                          quota_auto_wakeup: e.target.checked,
                        });
                        setSavedNotice(e.target.checked ? "已开启额度不足自动唤醒" : "已关闭自动唤醒");
                        window.setTimeout(() => setSavedNotice(""), 2200);
                        await loadDetail(detail.group.group_id);
                      } catch (err: any) {
                        setErrorMsg(err?.message || "更新失败");
                      }
                    }}
                    style={{ marginTop: 2 }}
                  />
                  <div className="gc-check-text">
                    <strong>额度不足自动定点唤醒</strong>
                    <span>
                      限流或额度耗尽时自动读取重置时间并预约单次唤醒继续工作
                    </span>
                  </div>
                </label>
              )}
              <button className="btn btn-primary btn-block" disabled={!detail} onClick={openNewScheduleModal}>
                <Clock size={14} /> 新建定时 / 定点唤醒
              </button>
              {(detail?.schedules || []).map((s: GroupSchedule) => {
                const freqLabel =
                  s.schedule_type === "once"
                    ? "单次定点唤醒"
                    : s.schedule_type === "daily"
                    ? `每天 ${s.daily_time}`
                    : s.interval_minutes % 60 === 0
                    ? `每 ${s.interval_minutes / 60} 小时`
                    : `每 ${s.interval_minutes} 分钟`;
                return (
                  <div key={s.schedule_id} className={`gc-card ${s.enabled ? "on" : "off"}`}>
                    <div className="gc-card-head">
                      <strong className="gc-card-title">{s.title}</strong>
                      <button
                        className={`btn btn-sm ${s.enabled ? "btn-primary" : "btn-ghost"}`}
                        style={{ minHeight: 24, padding: "2px 9px", fontSize: 11 }}
                        onClick={async () => {
                          await mobileApi.groupUpdateSchedule(activeGroupId, s.schedule_id, { enabled: !s.enabled });
                          await loadDetail(activeGroupId);
                        }}
                      >
                        {s.enabled ? "开启" : "暂停"}
                      </button>
                    </div>
                    <div className="gc-card-line model">{freqLabel}</div>
                    {s.enabled && s.next_run_at && (
                      <div className="gc-card-line">
                        下次：{s.next_run_at.replace("T", " ").slice(0, 16)}
                      </div>
                    )}
                    <div className="gc-card-text">{s.prompt}</div>
                    <div className="gc-card-actions">
                      <button
                        className="btn btn-ghost btn-sm"
                        onClick={async () => {
                          await mobileApi.groupRunScheduleNow(activeGroupId, s.schedule_id);
                          await loadDetail(activeGroupId);
                        }}
                      >
                        <Play size={11} /> 立即执行
                      </button>
                      <button
                        className="btn btn-danger btn-sm"
                        aria-label="删除定时"
                        onClick={async () => {
                          await mobileApi.groupDeleteSchedule(activeGroupId, s.schedule_id);
                          await loadDetail(activeGroupId);
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </div>
                );
              })}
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
              <button className="btn btn-ghost btn-icon" onClick={() => setShowCreateModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <label className="field">
                <span className="label">群聊名称</span>
                <input className="field-input" placeholder="例如：EDCA 移动端开发群" value={newName} onChange={(e) => setNewName(e.target.value)} />
              </label>
              <label className="field">
                <span className="label">电脑端工作区目录</span>
                <input className="field-input" value={newWorkspace} onChange={(e) => setNewWorkspace(e.target.value)} />
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label className="field">
                  <span className="label">代码权限</span>
                  <select className="field-select" value={newAccessMode} onChange={(e) => setNewAccessMode(e.target.value as any)}>
                    <option value="workspace_write">允许读写代码</option>
                    <option value="read_only">仅只读讨论</option>
                  </select>
                </label>
                <label className="field">
                  <span className="label">最多分工轮次</span>
                  <select className="field-select" value={newMaxRounds} onChange={(e) => setNewMaxRounds(Number(e.target.value))}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>{n} 轮</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="field">
                <span className="label">关联记忆空间</span>
                <select className="field-select" value={newSpaceId} onChange={(e) => setNewSpaceId(e.target.value)}>
                  {spaces.map((s) => (
                    <option key={s.space_id} value={s.space_id}>{s.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setShowCreateModal(false)}>取消</button>
              <button className="btn btn-primary" disabled={!newName.trim()} onClick={() => void handleCreateGroup()}>创建</button>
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
              <button className="btn btn-ghost btn-icon" onClick={() => setShowMemberModal(false)}>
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
                <label className="field">
                  <span className="label">群内昵称</span>
                  <input className="field-input" placeholder="例如：gpt指挥" value={pickDisplayName} onChange={(e) => setPickDisplayName(e.target.value)} />
                </label>
                <label className="field">
                  <span className="label">角色</span>
                  <select className="field-select" value={pickRole} onChange={(e) => setPickRole(e.target.value as any)}>
                    <option value="lead">主 Agent（统筹分工）</option>
                    <option value="worker">子 Agent（执行任务）</option>
                  </select>
                </label>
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
                <label className="field">
                  <span className="label">Codex 推理强度</span>
                  <select className="field-select" value={pickEffort} onChange={(e) => setPickEffort(e.target.value)}>
                    {allowedEfforts.map((opt) => (
                      <option key={opt.id || "default"} value={opt.id}>{opt.label}</option>
                    ))}
                  </select>
                </label>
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
              <button className="btn btn-ghost" onClick={() => setShowMemberModal(false)}>取消</button>
              <button className="btn btn-primary" onClick={() => void handleSaveMember()}>保存</button>
            </div>
          </div>
        </div>
      )}
      {/* Schedule / Wakeup Modal */}
      {showSchedModal && (
        <div className="modal-backdrop" onClick={() => setShowSchedModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>新建定时 / 定点唤醒</span>
              <button className="btn btn-ghost btn-icon" onClick={() => setShowSchedModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <label className="field">
                <span className="label">名称</span>
                <input className="field-input" placeholder="如：额度恢复后继续推进" value={schedTitle} onChange={(e) => setSchedTitle(e.target.value)} />
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                {([["once", "单次唤醒"], ["daily", "每天定时"], ["interval", "每隔时间"]] as const).map(([k, lbl]) => (
                  <button key={k} className={schedType === k ? "btn-primary" : "btn-ghost"} style={{ fontSize: 12, padding: "6px 4px" }} onClick={() => setSchedType(k)}>
                    {lbl}
                  </button>
                ))}
              </div>
              {schedType === "once" ? (
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>唤醒时间</div>
                  <input type="datetime-local" className="field-input" value={schedOnceAt} onChange={(e) => setSchedOnceAt(e.target.value)} />
                </div>
              ) : schedType === "daily" ? (
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>每天执行时间</div>
                  <input type="time" className="field-input" value={schedDailyTime} onChange={(e) => setSchedDailyTime(e.target.value)} />
                </div>
              ) : (
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>间隔分钟（5～10080）</div>
                  <input type="number" className="field-input" min={5} max={10080} value={schedIntervalMins} onChange={(e) => setSchedIntervalMins(Number(e.target.value))} />
                </div>
              )}
              <label className="field">
                <span className="label">指令内容</span>
                <textarea className="field-textarea" rows={3} placeholder="到点自动发给群聊的指令…" value={schedPrompt} onChange={(e) => setSchedPrompt(e.target.value)} />
              </label>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setShowSchedModal(false)}>取消</button>
              <button className="btn btn-primary" disabled={schedSaving || !schedPrompt.trim()} onClick={() => void handleSaveSchedule()}>保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
