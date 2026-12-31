import React, { useCallback, useEffect, useRef, useState } from "react";
import "../styles/pages-groupchat.css";
import {SmartComposer,WakeSettings,type Draft} from "../components/SmartChat";
import {
  ArrowLeft,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  Code2,
  Crown,
  Laptop,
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
  mobileApi as unboundApi,
} from "../api/mobileClient";
import { bindToDevice } from "../api/smartChat";
import { GroupTools, DeviceBoard, SessionActions } from "../components/GroupTools";
import { SelectField } from "../components/SelectField";
import { Capacitor } from "@capacitor/core";
import {
  loadCachedGroupDetail,
  loadCachedGroups,
  saveCachedGroupDetail,
  saveCachedGroups,
} from "../api/localCache";
import { EdcaTsnet, type TsnetPeerInfo } from "../api/tsnetPlugin";
import { formatPeerShortName, getPeerAddress, getPeerRoleHint, loadTsnetPrefs } from "../api/tsnetPrefs";
import { useRefreshPulse, type RailAction } from "../api/railActions";

interface GroupChatMobilePageProps {
  peerDrafts: Map<string,Draft>;
  cacheKey?: string;
  revoked?: boolean;
  spaces: Array<{ space_id: string; name: string }>;
  active: boolean;
  onMemorySaved: () => void;
  connected: boolean;
  canMemory?: boolean;
  canControl?:boolean;
  deviceRole?:string;
  isTsnetMode?: boolean;
  connectError?: string;
  onOpenConnect: () => void;
  peers?: TsnetPeerInfo[];
  activePeerId?: string;
  onSelectPeer?: (peer: TsnetPeerInfo, openGroupId?: string) => void;
  initialGroupId?: string;
  onConsumedInitialGroup?: () => void;
  onRailActions?: (actions: RailAction[]) => void;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

const AGENT_BADGE: Record<string, { label: string; color: string }> = {
  codex: { label: "Codex", color: "var(--accent-2)" },
  antigravity: { label: "Antigravity", color: "var(--accent-3)" },
  dsh: { label: "DeepSeek Harness", color: "var(--accent)" },
};

export const GroupChatMobilePage: React.FC<GroupChatMobilePageProps> = ({
  peerDrafts,cacheKey = "",
  revoked = false,
  spaces,
  active,
  onMemorySaved,
  connected,
  canMemory = false, canControl=false, deviceRole="",
  isTsnetMode = false,
  connectError,
  onOpenConnect,
  peers = [],
  activePeerId = "",
  onSelectPeer,
  initialGroupId = "",
  onConsumedInitialGroup,
  onRailActions,
  onRegisterBackHandler,
}) => {
  const [mobileApi]=useState(()=>bindToDevice(unboundApi));
  const deviceName=isTsnetMode?(deviceRole==="client"?"副电脑":deviceRole==="host"?"主电脑":"电脑")+" · "+(peers.find(x=>x.id===activePeerId)?.hostname||loadTsnetPrefs().selectedPeerName):"当前电脑";
  const [agents, setAgents] = useState<GroupAgentInfo[]>([]);
  const [quotas, setQuotas] = useState<AgentQuotaInfo[]>([]);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [groupRefreshing, setGroupRefreshing] = useState(false);
  const refreshPulse = useRefreshPulse(680);
  const [activeGroupId, setActiveGroupId] = useState<string>("");
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [rightTab, setRightTab] = useState<"members" | "tasks" | "schedules" | "settings">("members");
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(()=>{
    const wide=window.matchMedia("(min-width:1040px)");
    const collapse=()=>{if(wide.matches)setDrawerOpen(false)};
    wide.addEventListener("change",collapse);
    return ()=>wide.removeEventListener("change",collapse);
  },[]);

  // Schedule modal state
  const [showSchedModal, setShowSchedModal] = useState(false);
  const [schedTitle, setSchedTitle] = useState("");
  const [advance,setAdvance]=useState(false);
  const [schedTarget,setSchedTarget]=useState("");
  const [editSchedule,setEditSchedule]=useState("");
  const [schedPrompt, setSchedPrompt] = useState("");
  const [schedType, setSchedType] = useState<"daily" | "interval" | "once">("once");
  const [schedDailyTime, setSchedDailyTime] = useState("09:00");
  const [schedIntervalMins, setSchedIntervalMins] = useState(180);
  const [schedOnceAt, setSchedOnceAt] = useState("");
  const [schedSaving, setSchedSaving] = useState(false);

  const drafts=useRef(peerDrafts);
  const targets=useRef(new Map<string,string>());
  const scope = JSON.stringify([cacheKey,activePeerId,activeGroupId]);
  useEffect(()=>{if(revoked){drafts.current.clear();targets.current.clear()}},[revoked]);
  const [targetMemberId, setTargetMemberId] = useState("");
  const [sending, setSending] = useState(false);
  const [pendingUserMsg, setPendingUserMsg] = useState<string>("");
  const [waitTick, setWaitTick] = useState(0);
  const [errorMsg, setErrorMsg] = useState("");
  const [savedNotice, setSavedNotice] = useState("");

  // Create group modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createTargetPeerId, setCreateTargetPeerId] = useState("");
  const [createTargetState, setCreateTargetState] = useState<"idle" | "checking" | "ready" | "error">("ready");
  const [createTargetHint, setCreateTargetHint] = useState("");
  const [createTargetSpaces, setCreateTargetSpaces] = useState<Array<{ space_id: string; name: string }>>([]);
  const [createTargetDirs, setCreateTargetDirs] = useState<string[]>([]);
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [newName, setNewName] = useState("");
  const [newWorkspace, setNewWorkspace] = useState("");
  const [newAccessMode, setNewAccessMode] = useState<"workspace_write" | "read_only">("workspace_write");
  const [newSpaceId, setNewSpaceId] = useState("personal");
  const [newMaxRounds, setNewMaxRounds] = useState(3);
  const createProbeSeqRef = useRef(0);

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
    if (!connected) return;
    try {
      const res = await mobileApi.groupAgents(refresh);
      setAgents(res.agents || []);
    } catch {
      // ignore
    }
  }, [connected]);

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

  // Auto-open newly created group after switching to target device
  useEffect(() => {
    if (!initialGroupId || !connected) return;
    setActiveGroupId(initialGroupId);
    setRightTab("members");
    setDrawerOpen(false);
    setSavedNotice("已打开目标电脑的群聊");
    window.setTimeout(() => setSavedNotice(""), 3200);
    onConsumedInitialGroup?.();
  }, [initialGroupId, connected, onConsumedInitialGroup]);

  useEffect(() => {
    if (activeGroupId) {
      setTargetMemberId(targets.current.get(scope)??drafts.current.get(scope)?.target??"");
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
    setSessionsLoading(true);
    try {
      const res = await mobileApi.groupLocalSessions(atype, 40);
      setLocalSessions(res.sessions || []);
    } catch {
      setLocalSessions([]);
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const fetchModels = useCallback(async (atype: "codex" | "antigravity" | "dsh", refresh = false) => {
    setModelsLoading(true);
    try {
      const res = await mobileApi.groupModels(atype, refresh);
      setModelCatalog(res);
    } catch {
      setModelCatalog(null);
    } finally {
      setModelsLoading(false);
    }
  }, []);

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

  const loadCreateTargetMeta = useCallback(
    async (targetId: string) => {
      const seq = ++createProbeSeqRef.current;
      const defaultDirs = Array.from(
        new Set(groupsRef.current.map((g) => (g.workspace_dir || "").trim()).filter(Boolean))
      ).slice(0, 5);

      if (!isTsnetMode || !targetId || targetId === activePeerId) {
        setCreateTargetState(connected ? "ready" : "error");
        setCreateTargetHint(connected ? "" : "当前电脑尚未授权群聊协作");
        setCreateTargetSpaces(spaces);
        setCreateTargetDirs(defaultDirs);
        setNewWorkspace(defaultDirs[0]||"");
        if (spaces.length > 0 && !spaces.some((s) => s.space_id === newSpaceId)) {
          setNewSpaceId(spaces[0].space_id);
        }
        return;
      }

      setCreateTargetState("checking");
      setCreateTargetHint("正在检查目标电脑连接与工作区…");
      setCreateTargetSpaces([]);
      setCreateTargetDirs([]);
      try {
        const health = await mobileApi.health(undefined, targetId);
        if (seq !== createProbeSeqRef.current) return;
        const targetScopes = Array.isArray(health?.scopes) ? health.scopes : [];
        if (health?.waitingForGrant || !targetScopes.includes("chat")) {
          setCreateTargetState("error");
          setCreateTargetHint("该电脑尚未授权「群聊协作」，请在该电脑的设备互联中勾选权限");
          return;
        }
        const [spRes, grpRes] = await Promise.allSettled([
          mobileApi.spaces(targetId),
          mobileApi.groupList(targetId),
        ]);
        if (seq !== createProbeSeqRef.current) return;
        const nextSpaces =
          spRes.status === "fulfilled" && spRes.value.spaces?.length
            ? spRes.value.spaces
            : [{ space_id: "personal", name: "个人生活" }];
        const nextDirs =
          grpRes.status === "fulfilled"
            ? Array.from(
                new Set((grpRes.value.groups || []).map((g) => (g.workspace_dir || "").trim()).filter(Boolean))
              ).slice(0, 5)
            : [];
        setCreateTargetSpaces(nextSpaces);
        setCreateTargetDirs(nextDirs);
        setNewSpaceId(nextSpaces[0].space_id);
        setNewWorkspace(nextDirs[0]||"");
        setCreateTargetState("ready");
        const roleLabel = health?.device_role === "client" ? "副设备" : health?.device_role === "host" ? "主设备" : "目标电脑";
        const failoverNote = health?.failover_active ? "（主设备离线 · 热备代主中）" : "";
        setCreateTargetHint(`${roleLabel}已授权${failoverNote}，可直接建群`);
      } catch (e: any) {
        if (seq !== createProbeSeqRef.current) return;
        setCreateTargetState("error");
        setCreateTargetHint(e?.message || "无法连接目标电脑，请确认该电脑已启动 EDCA");
      }
    },
    [isTsnetMode, activePeerId, connected, spaces, newSpaceId]
  );

  const openCreateModal = () => {
    const initialPeerId =
      activePeerId || (isTsnetMode && peers.length > 0 ? peers[0].id : "");
    setNewWorkspace("");setCreateTargetPeerId(initialPeerId);
    setErrorMsg("");
    setShowCreateModal(true);
    void loadCreateTargetMeta(initialPeerId);
  };

  const handleSelectCreatePeer = (peerId: string) => {
    setNewWorkspace(""); setCreateTargetPeerId(peerId);
    void loadCreateTargetMeta(peerId);
  };

  const handleCreateGroup = async () => {
    if (!newName.trim() || createSubmitting || createTargetState!=="ready") return;
    const targetPeerId = isTsnetMode ? (createTargetPeerId || activePeerId) : "";
    const creatingOnOtherPeer = Boolean(isTsnetMode && targetPeerId && targetPeerId !== activePeerId);
    setCreateSubmitting(true);
    setErrorMsg("");
    try {
      if(isTsnetMode){
        if(!targetPeerId)throw Error("请先选择目标电脑");
        const health=await mobileApi.health(undefined,targetPeerId);
        if(!health?.ok||!health.scopes?.includes("chat"))throw Error("目标电脑未授权群聊协作");
      }
      const res = await mobileApi.groupCreate(
        {
          name: newName.trim(),
          workspace_dir: newWorkspace.trim(),
          space_id: newSpaceId,
          access_mode: newAccessMode,
          max_rounds: newMaxRounds,
        },
        creatingOnOtherPeer ? targetPeerId : undefined
      );
      if(!res.ok || !res.group?.group_id)throw Error("电脑未确认建群，请刷新列表");
      setShowCreateModal(false);
      setNewName("");
      if (creatingOnOtherPeer) {
        const targetPeer = peers.find((p) => p.id === targetPeerId);
        if (targetPeer && onSelectPeer) {
          onSelectPeer(targetPeer, res.group?.group_id);
          return;
        }
      }
      await loadGroups(false);
      if (res.group?.group_id) {
        setActiveGroupId(res.group.group_id);
        setRightTab("members");
        setDrawerOpen(true);
        setSavedNotice("群聊已创建，请拉入 Agent 成员开始协作");
        window.setTimeout(() => setSavedNotice(""), 3000);
      }
    } catch (e: any) {
      setErrorMsg(e?.message || "建群失败");
      setCreateTargetHint(e?.message || "建群失败");
    } finally {
      setCreateSubmitting(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (!detail?.group) return;
    if (!window.confirm(`确定删除群聊「${detail.group.name}」吗？删除后聊天记录与定时任务将一并清除。`)) {
      return;
    }
    try {
      const gid = detail.group.group_id;
      await mobileApi.groupDelete(gid);
      setDrawerOpen(false);
      setActiveGroupId("");
      setDetail(null);
      await loadGroups(false);
    } catch (e: any) {
      setErrorMsg(e?.message || "删除群聊失败");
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

  useEffect(()=>{setPendingUserMsg("");setSending(false);setErrorMsg("");setSavedNotice("")},[scope]);
  const afterSend=(res:Awaited<ReturnType<typeof mobileApi.groupSendMessage>>)=>{
    if(currentGroup.current!==activeGroupId)return;
    const midRun=isRunning;
    setErrorMsg("");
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
    void loadDetail(activeGroupId);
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
    setSchedPrompt("");setAdvance(false);setSchedTarget("");setEditSchedule("");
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
      const payload = {
        target_member_id:advance?"":schedTarget,advance_goals:advance,
        title: schedTitle.trim() || schedPrompt.trim().slice(0, 24),
        prompt: schedPrompt.trim(),
        schedule_type: schedType,
        daily_time: schedDailyTime || "09:00",
        interval_minutes: Math.max(5, Math.min(10080, Number(schedIntervalMins) || 180)),
        ...(schedType === "once" && schedOnceAt ? { next_run_at: schedOnceAt } : {}),
      };
      const res=editSchedule?await mobileApi.groupUpdateSchedule(activeGroupId,editSchedule,payload):await mobileApi.groupCreateSchedule(activeGroupId,{...payload,enabled:true});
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

  const handleRefreshAll = useCallback(async () => {
    refreshPulse.trigger();
    if (!connected) return;
    setGroupRefreshing(true);
    try {
      await Promise.all([loadGroups(false), loadAgents(true), loadQuotas()]);
    } finally {
      setGroupRefreshing(false);
    }
  }, [connected, loadGroups, loadAgents, loadQuotas, refreshPulse]);

  const railHandlersRef = useRef({
    openCreateModal,
    refreshList: () => void handleRefreshAll(),
    goBack: () => {
      setDrawerOpen(false);
      setActiveGroupId("");
    },
    toggleDrawer: () => setDrawerOpen((v) => !v),
    toggleAccess: () => void handleToggleAccessMode(),
    cancelRun: () => void handleCancelRun(),
  });
  railHandlersRef.current = {
    openCreateModal,
    refreshList: () => void handleRefreshAll(),
    goBack: () => {
      setDrawerOpen(false);
      setActiveGroupId("");
    },
    toggleDrawer: () => setDrawerOpen((v) => !v),
    toggleAccess: () => void handleToggleAccessMode(),
    cancelRun: () => void handleCancelRun(),
  };

  const backStateRef = useRef({
    showCreateModal,
    showMemberModal,
    showSchedModal,
    drawerOpen,
    activeGroupId,
  });
  backStateRef.current = {
    showCreateModal,
    showMemberModal,
    showSchedModal,
    drawerOpen,
    activeGroupId,
  };

  useEffect(() => {
    if (!onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      const s = backStateRef.current;
      if (s.showCreateModal) {
        setShowCreateModal(false);
        return true;
      }
      if (s.showMemberModal) {
        setShowMemberModal(false);
        return true;
      }
      if (s.showSchedModal) {
        setShowSchedModal(false);
        return true;
      }
      if (s.drawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      if (s.activeGroupId) {
        setActiveGroupId("");
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [onRegisterBackHandler]);

  const detailGroupId = detail?.group?.group_id || "";
  const detailAccessMode = detail?.group?.access_mode;
  const detailMemberCount = detail?.members?.length ?? 0;
  const isRefreshSpinning = groupRefreshing || refreshPulse.pulsing;

  useEffect(() => {
    if (!onRailActions) return;
    if (activeGroupId && detailGroupId === activeGroupId) {
      const isReadOnly = detailAccessMode === "read_only";
      const acts: RailAction[] = [
        {
          id: "gc-back",
          label: "返回",
          title: "返回群聊列表",
          icon: <ArrowLeft size={16} />,
          onClick: () => railHandlersRef.current.goBack(),
          outerOnly: true,
        },
        {
          id: "gc-drawer",
          label: "群管理",
          title: "群成员 / 分工 / 定时 / 设置",
          icon: <Users size={16} />,
          badge: detailMemberCount,
          active: drawerOpen,
          onClick: () => railHandlersRef.current.toggleDrawer(),
          hideWide: true,
        },
        {
          id: "gc-access",
          label: isReadOnly ? "只读" : "读写",
          title: isReadOnly ? "当前只读，点击切换允许读写代码" : "当前允许读写代码，点击切换只读",
          icon: isReadOnly ? <Lock size={15} /> : <Code2 size={15} />,
          tone: isReadOnly ? "warn" : "accent",
          disabled: !connected,
          onClick: () => railHandlersRef.current.toggleAccess(),
        },
      ];
      if (isRunning) {
        acts.push({
          id: "gc-stop",
          label: "停止",
          title: "停止当前 Agent 协作",
          icon: <Square size={14} />,
          tone: "danger",
          onClick: () => railHandlersRef.current.cancelRun(),
        });
      } else {
        acts.push({
          id: "gc-create-in",
          label: "建群",
          title: "新建 Agent 协作群聊",
          icon: <Plus size={16} />,
          tone: "primary",
          disabled: !connected,
          onClick: () => railHandlersRef.current.openCreateModal(),
        });
      }
      onRailActions(acts);
      return;
    }

    onRailActions([
      {
        id: "gc-create",
        label: "建群",
        title: "新建 Agent 协作群聊（可选目标电脑）",
        icon: <Plus size={17} />,
        tone: "primary",
        disabled: !connected && !(isTsnetMode && peers.length > 0),
        onClick: () => railHandlersRef.current.openCreateModal(),
      },
      {
        id: "gc-refresh",
        label: "刷新",
        title: "刷新群聊列表与电脑端额度",
        icon: <RefreshCw size={15} />,
        spinning: isRefreshSpinning,
        disabled: !connected,
        onClick: () => railHandlersRef.current.refreshList(),
      },
    ]);
  }, [
    onRailActions,
    connected,
    isTsnetMode,
    peers.length,
    activeGroupId,
    detailGroupId,
    detailAccessMode,
    detailMemberCount,
    isRunning,
    drawerOpen,
    isRefreshSpinning,
  ]);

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
        {isTsnetMode && peers.length > 1 && onSelectPeer && (
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 8, maxWidth: 340 }}>
            {peers.map((peer) => {
              const selectedPeer = peer.id === activePeerId;
              const roleHint = getPeerRoleHint(peer);
              const label = formatPeerShortName(peer);
              return (
                <button
                  key={peer.id}
                  type="button"
                  className={`gc-device-pill ${selectedPeer ? "active" : ""}`}
                  onClick={() => onSelectPeer(peer)}
                >
                  <span className={`gc-device-dot ${peer.online ? "online" : "offline"}`} />
                  <Laptop size={12} />
                  {roleHint !== "other" && (
                    <span className={`gc-role-tag ${roleHint}`}>{roleHint === "host" ? "主" : "副"}</span>
                  )}
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        )}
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
            {isTsnetMode&&onSelectPeer&&<DeviceBoard peers={peers} active={activePeerId} select={onSelectPeer} current={gid=>setActiveGroupId(gid)}/>}
            <div className="gc-list-sub">
              {agents.length > 0
                ? `电脑端就绪 ${agents.filter((a) => a.installed).length}/${agents.length} 款 CLI · ${groups.length} 个群`
                : `共 ${groups.length} 个群聊`}
            </div>
          </div>
          <button
            className="btn btn-primary btn-sm outer-rail-moved"
            disabled={!connected && !(isTsnetMode && peers.length > 0)}
            onClick={openCreateModal}
          >
            <Plus size={14} /> 建群
          </button>
        </div>

        {/* Multi-device quick switcher (when 2+ EDCA computers are discovered on tsnet) */}
        {isTsnetMode && peers.length > 1 && onSelectPeer && (
          <div className="gc-device-bar" role="tablist" aria-label="切换电脑设备">
            {peers.map((peer) => {
              const selectedPeer = peer.id === activePeerId;
              const roleHint = getPeerRoleHint(peer);
              const label = formatPeerShortName(peer);
              return (
                <button
                  key={peer.id}
                  type="button"
                  role="tab"
                  aria-selected={selectedPeer}
                  className={`gc-device-pill ${selectedPeer ? "active" : ""}`}
                  title={`${peer.hostname} (${getPeerAddress(peer)})`}
                  onClick={() => onSelectPeer(peer)}
                >
                  <span className={`gc-device-dot ${peer.online ? "online" : "offline"}`} />
                  <Laptop size={12} />
                  {roleHint !== "other" && (
                    <span className={`gc-role-tag ${roleHint}`}>{roleHint === "host" ? "主" : "副"}</span>
                  )}
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="scroll-y gc-list">
          {groups.length === 0 && (
            <div className="empty">
              <div className="empty-icon"><MessageSquare size={22} /></div>
              <div className="empty-title">还没有群聊</div>
              <div className="empty-hint">点右侧控制栏「建群」开始协作</div>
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
                  <span className="mc-avatar" aria-hidden="true">{Array.from(g.name.trim())[0]||"群"}</span>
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
                onClick={() => void handleRefreshAll()}
              >
                <RefreshCw size={13} className={isRefreshSpinning ? "spin" : ""} />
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
                className="btn btn-ghost btn-icon mobile-only-back outer-rail-moved"
                aria-label="返回群聊列表"
                onClick={() => setActiveGroupId("")}
              >
                <ArrowLeft size={17} />
              </button>
              <div className="gc-chat-title">
                <div className="gc-chat-name">
                  <span className="truncate">{detail.group.name}</span>
                  <button
                    className={`${detail.group.access_mode === "read_only" ? "badge badge-warn" : "badge badge-accent"} outer-rail-moved`}
                    style={{ cursor: "pointer" }}
                    onClick={() => void handleToggleAccessMode()}
                    title="点击切换远程代码读写权限"
                  >
                    {detail.group.access_mode === "read_only" ? <Lock size={11} /> : <Code2 size={11} />}
                    {detail.group.access_mode === "read_only" ? "只读" : "读写代码"}
                  </button>
                </div>
                <div className="gc-chat-path" title={detail.group.workspace_dir}>
                  {isTsnetMode?deviceName+" · ":""}{detail.members.length} 位成员 · {detail.group.access_mode==="read_only"?"只读":"可读写"} · {detail.group.workspace_dir?.split(/[\\/]/).filter(Boolean).pop()||"群聊协作"}
                </div>
              </div>
              {isRunning && (
                <button className="btn btn-danger btn-sm outer-rail-moved" onClick={() => void handleCancelRun()}>
                  <Square size={12} /> 停止
                </button>
              )}
              <button
                className="btn btn-ghost btn-sm drawer-toggle-btn outer-rail-moved"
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
                  <div className="empty-hint">{detail.members.length?"发送任务或添加附件，主 Agent 将协调群成员。":"先在群管理中添加成员，再开始协作。"}</div>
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
                          <span className="badge" style={{ color: ab.color, borderColor: "color-mix(in srgb, currentColor 33%, transparent)" }}>
                            {ab.label}
                          </span>
                        )}
                        <time>{(msg.created_at || "").slice(11, 19)}</time>
                      </div>
                    )}
                    <div className="msg-bubble">{msg.sender_type==="system"?msg.content.replace(/\*\*/g,""):msg.content}
                      {Array.isArray(msg.meta?.attachments)&&msg.meta.attachments.map((a:any,i:number)=>
                        <div className="mc-sent" key={i}>{a.name} · {Math.max(1,Math.ceil(a.size/1024))} KiB</div>)}
                    </div>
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
                  onClick={() => {targets.current.delete(scope);setTargetMemberId("")}}
                >
                  全群
                </button>
                {detail.members.filter(m=>m.enabled).map((m) => (
                  <button
                    key={m.member_id}
                    className={`gc-target ${targetMemberId === m.member_id ? "active" : ""}`}
                    onClick={() => {targets.current.set(scope,m.member_id);setTargetMemberId(m.member_id)}}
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
              {detail.group.group_id===activeGroupId&&<SmartComposer key={scope} drafts={drafts.current} scope={scope} detail={detail}
                connected={connected} target={targetMemberId} running={isRunning} onSent={afterSend}
                onPending={(v)=>{setPendingUserMsg(v);setSending(!!v)}}
                settings={()=>{setRightTab("settings");setDrawerOpen(!window.matchMedia("(min-width:1040px)").matches)}}
                reload={()=>loadDetail(activeGroupId)}/>}
            </div>
          </>
        )}
      </div>

      {/* Right Pane (Persistent on Tablet >=1100px, Slide-over Drawer on Phone & Foldable) */}
      {drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} />}
      <div className={`pane-right ${drawerOpen ? "drawer-open" : ""}`}>
        <div className="mc-drawer-title">
          <div><small>群聊管理</small><strong>{detail?.group.name || "请选择群聊"}</strong></div>
          {drawerOpen && <button className="btn btn-ghost btn-icon" aria-label="关闭群管理" onClick={()=>setDrawerOpen(false)}><X size={19}/></button>}
        </div>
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
            <button type="button" role="tab" aria-selected={rightTab==="settings"}
              className={`segmented-btn ${rightTab==="settings"?"active":""}`} onClick={()=>setRightTab("settings")}>设置</button>
          </div>
        </div>
        <div className="scroll-y gc-side-list" key={rightTab+scope}>
          {rightTab === "members" ? (
            <>
              <button className="btn btn-primary btn-block" disabled={!detail || !connected} onClick={openAddMember}>
                <UserPlus size={15} /> 添加群成员
              </button>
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
                    <SessionActions detail={detail!} member={m} enabled={connected&&!isRunning} reload={()=>loadDetail(activeGroupId)}/>
                    <div className="gc-card-actions">
                      {m.role !== "lead" && (
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={async () => {
                            try {
                              await mobileApi.groupUpdateMember(activeGroupId, m.member_id, { role: "lead" });
                              await loadDetail(activeGroupId);
                            } catch (e: any) {
                              setErrorMsg(e?.message || "设为主 Agent 失败");
                            }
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
                        aria-label="移除成员"
                        onClick={async () => {
                          if (!window.confirm("将 "+m.display_name+" 移出此群？")) return;
                          try {
                            await mobileApi.groupRemoveMember(activeGroupId, m.member_id);
                            await loadDetail(activeGroupId);
                          } catch (e: any) {
                            setErrorMsg(e?.message || "移除成员失败");
                          }
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
              {detail && connected && (
                <button
                  className="btn btn-danger btn-block"
                  style={{ marginTop: 8 }}
                  onClick={() => void handleDeleteGroup()}
                >
                  <Trash2 size={14} /> 删除当前群聊
                </button>
              )}
            </>
          ) : rightTab === "tasks" ? (
            <>
              {(detail?.tasks || []).length === 0 && (
                <div className="empty">
                  <div className="empty-icon"><Users size={23}/></div>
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
          ) : rightTab==="settings" ? (
            detail&&detail.group.group_id===activeGroupId&&<React.Fragment key={scope}><GroupTools detail={detail} device={deviceName} spaces={spaces} memory={canMemory} control={canControl} connected={connected} reload={async()=>{await loadDetail(activeGroupId);await loadGroups(false)}}/>
             <WakeSettings connected={connected} detail={detail} reload={()=>loadDetail(activeGroupId)}/></React.Fragment>
          ) : (
            <>
              <button className="btn btn-primary btn-block" disabled={!detail} onClick={openNewScheduleModal}>
                <Clock size={14} /> 新建定时任务
              </button>
              {!detail?.schedules?.length&&<div className="empty"><div className="empty-icon"><Clock size={23}/></div><div className="empty-title">暂无定时任务</div><div className="empty-hint">可设置单次、每天或间隔执行。额度唤醒在「设置」中管理。</div></div>}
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
                          if(!window.confirm("在"+deviceName+"立即执行此定时任务？"))return;
                          await mobileApi.groupRunScheduleNow(activeGroupId, s.schedule_id);
                          await loadDetail(activeGroupId);
                        }}
                      >
                        <Play size={11} /> 立即执行
                      </button>
                      <button
                        className="btn btn-danger btn-sm"
                        onClick={()=>{openNewScheduleModal();setEditSchedule(s.schedule_id);setSchedType(s.schedule_type);setSchedTitle(s.title);setSchedPrompt(s.prompt);setSchedDailyTime(s.daily_time);setSchedIntervalMins(s.interval_minutes);setAdvance(!!s.advance_goals);setSchedTarget(s.target_member_id||"");if(s.next_run_at)setSchedOnceAt(s.next_run_at.slice(0,16))}}>编辑</button>
                      <button className="btn btn-danger btn-sm"
                        aria-label="删除定时"
                        onClick={async () => {
                          if(!window.confirm("删除这项定时任务？"))return;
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
          <div className="modal-card" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>新建 Agent 协作群聊</span>
              <button className="btn btn-ghost btn-icon" aria-label="关闭弹窗" onClick={() => setShowCreateModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              {isTsnetMode && peers.length > 0 && (
                <div className="field">
                  <span className="label">创建在哪台电脑</span>
                  <div className="gc-peer-picks">
                    {peers.map((peer) => {
                      const picked = (createTargetPeerId || activePeerId) === peer.id;
                      const ip = getPeerAddress(peer);
                      const roleHint = getPeerRoleHint(peer);
                      const shortName = formatPeerShortName(peer);
                      return (
                        <button
                          key={peer.id}
                          type="button"
                          className={`gc-peer-pick ${picked ? "active" : ""}`}
                          onClick={() => handleSelectCreatePeer(peer.id)}
                        >
                          <span className="gc-peer-pick-top">
                            <span className={`gc-device-dot ${peer.online ? "online" : "offline"}`} />
                            <Laptop size={13} />
                            <strong className="truncate">{shortName}</strong>
                            {roleHint !== "other" && (
                              <span className={`gc-role-tag ${roleHint}`}>{roleHint === "host" ? "主" : "副"}</span>
                            )}
                            {peer.id === activePeerId && <span className="gc-peer-cur">当前</span>}
                          </span>
                          {ip && <span className="gc-peer-pick-ip mono">{ip}</span>}
                        </button>
                      );
                    })}
                  </div>
                  {createTargetHint && (
                    <div className={`gc-peer-hint ${createTargetState}`}>
                      {createTargetState === "checking" && <Loader2 size={12} className="spin" />}
                      <span>{createTargetHint}</span>
                    </div>
                  )}
                </div>
              )}
              <label className="field">
                <span className="label">群聊名称</span>
                <input className="field-input" placeholder="例如：EDCA 移动端开发群" value={newName} onChange={(e) => setNewName(e.target.value)} />
              </label>
              <label className="field">
                <span className="label">电脑端工作区目录</span>
                <input className="field-input" placeholder="留空使用目标电脑的默认目录" value={newWorkspace} onChange={(e) => setNewWorkspace(e.target.value)} />
              </label>
              {(() => {
                const recentDirs =
                  createTargetDirs.length > 0
                    ? createTargetDirs
                    : (!isTsnetMode || !createTargetPeerId || createTargetPeerId === activePeerId)
                    ? Array.from(
                        new Set(groups.map((g) => (g.workspace_dir || "").trim()).filter(Boolean))
                      ).slice(0, 5)
                    : [];
                if (recentDirs.length === 0) return null;
                return (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {recentDirs.map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        className={`gc-target ${newWorkspace.trim() === dir ? "active" : ""}`}
                        style={{ maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis" }}
                        title={dir}
                        onClick={() => setNewWorkspace(dir)}
                      >
                        {dir.split(/[\\/]/).filter(Boolean).slice(-2).join("\\") || dir}
                      </button>
                    ))}
                  </div>
                );
              })()}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div className="field">
                  <span className="label">代码权限</span>
                  <SelectField
                    className="field-select"
                    title="代码权限"
                    value={newAccessMode}
                    onChange={(v) => setNewAccessMode(v as any)}
                    options={[
                      { value: "workspace_write", label: "允许读写代码" },
                      { value: "read_only", label: "仅只读讨论" },
                    ]}
                  />
                </div>
                <div className="field">
                  <span className="label">最多分工轮次</span>
                  <SelectField
                    className="field-select"
                    title="最多分工轮次"
                    value={String(newMaxRounds)}
                    onChange={(v) => setNewMaxRounds(Number(v))}
                    options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: `${n} 轮` }))}
                  />
                </div>
              </div>
              <div className="field">
                <span className="label">关联记忆空间</span>
                <SelectField
                  className="field-select"
                  title="关联记忆空间"
                  value={newSpaceId}
                  onChange={(v) => setNewSpaceId(v)}
                  options={(createTargetSpaces.length > 0 ? createTargetSpaces : spaces).map((s) => ({
                    value: s.space_id,
                    label: s.name,
                  }))}
                />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setShowCreateModal(false)}>取消</button>
              <button
                className="btn btn-primary"
                disabled={!newName.trim() || createSubmitting || createTargetState === "checking" || createTargetState === "error"}
                onClick={() => void handleCreateGroup()}
              >
                {createSubmitting ? "创建中…" : "创建"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Member Modal */}
      {showMemberModal && (
        <div className="modal-backdrop" onClick={() => setShowMemberModal(false)}>
          <div className="modal-card" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>{editingMember ? "编辑成员与模型" : "添加群成员"}</span>
              <button className="btn btn-ghost btn-icon" aria-label="关闭弹窗" onClick={() => setShowMemberModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              {!editingMember && (
                <div>
                  <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>选择 Agent 软件</div>
                  <div className="mc-option-grid">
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
                <div className="field">
                  <span className="label">角色</span>
                  <SelectField
                    className="field-select"
                    title="选择角色"
                    value={pickRole}
                    onChange={(v) => setPickRole(v as any)}
                    options={[
                      { value: "lead", label: "主 Agent" },
                      { value: "worker", label: "子 Agent" },
                    ]}
                  />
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
                <SelectField
                  className="field-select"
                  title="选择模型"
                  value={pickModel}
                  onChange={(v) => setPickModel(v)}
                  options={[
                    { value: "", label: "沿用软件默认模型" },
                    ...(modelCatalog?.models || []).map((m) => ({ value: m.id, label: m.label })),
                  ]}
                />
              </div>

              {pickAgentType === "codex" && allowedEfforts.length > 0 && (
                <div className="field">
                  <span className="label">Codex 推理强度</span>
                  <SelectField
                    className="field-select"
                    title="Codex 推理强度"
                    value={pickEffort}
                    onChange={(v) => setPickEffort(v)}
                    options={allowedEfforts.map((opt) => ({ value: opt.id, label: opt.label }))}
                  />
                </div>
              )}

              <div>
                <div style={{ fontSize: 12, color: "var(--ink-secondary)", marginBottom: 4 }}>
                  绑定电脑端已有会话（{sessionsLoading ? "扫描中..." : `${localSessions.length} 条`}）
                </div>
                <SelectField
                  className="field-select"
                  title="绑定电脑端已有会话"
                  value={pickSessionId}
                  onChange={(sid) => {
                    setPickSessionId(sid);
                    const found = localSessions.find((s) => s.session_id === sid);
                    setPickSessionTitle(found?.title || "");
                  }}
                  options={[
                    { value: "", label: "新建独立会话（首次发言自动绑定）" },
                    ...localSessions.map((s) => ({
                      value: s.session_id,
                      label: `${s.title} (${s.session_id.slice(0, 10)})`,
                    })),
                  ]}
                />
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
          <div className="modal-card" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span>{editSchedule?"修改定时任务":"新建定时任务"}</span>
              <button className="btn btn-ghost btn-icon" aria-label="关闭弹窗" onClick={() => setShowSchedModal(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <label className="field">
                <span className="label">名称</span>
                <input className="field-input" placeholder="如：额度恢复后继续推进" value={schedTitle} onChange={(e) => setSchedTitle(e.target.value)} />
              </label>
              <div className="mc-option-grid">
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
              <div className="field">
                <span className="label">执行方式</span>
                <SelectField
                  className="field-select"
                  title="执行方式"
                  value={advance ? "goals" : schedTarget}
                  onChange={(v) => {
                    setAdvance(v === "goals");
                    setSchedTarget(v === "goals" ? "" : v);
                  }}
                  options={[
                    { value: "", label: "主 Agent 分工" },
                    { value: "goals", label: "接力推进长期目标" },
                    ...(detail?.members.filter((m) => m.enabled).map((m) => ({
                      value: m.member_id,
                      label: m.display_name,
                    })) || []),
                  ]}
                />
              </div><label className="field">
                <span className="label">指令内容</span>
                <textarea className="field-textarea" rows={3} placeholder="到点自动发给群聊的指令…" value={schedPrompt} onChange={(e) => setSchedPrompt(e.target.value)} />
              </label>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setShowSchedModal(false)}>取消</button>
              <button className="btn btn-primary" disabled={!connected || schedSaving || !schedPrompt.trim()} onClick={() => void handleSaveSchedule()}>保存</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
