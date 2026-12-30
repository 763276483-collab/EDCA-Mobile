/**
 * Remote EDCA API client for Android APK / Mobile / Foldable / Tablet.
 * Connects to your PC's EDCA Daemon via Cloud Relay or Tailscale/LAN.
 */

import { readableSpaces } from "./memorySpaces";
import { EdcaTsnet } from "./tsnetPlugin";
import { loadTsnetPrefs } from "./tsnetPrefs";

export interface ServerConfig {
  baseUrl: string;       // 云端中转地址或内网地址，例如你的中转域名或 Tailscale 地址
  edcaToken: string;     // X-EDCA-Token（来自电脑端 D:\EDCA_Desktop_Data\config\ipc_secret.bin）
  gatewayBearer: string; // 可选：云服务器 Nginx/网关层的独立 Bearer 鉴权令牌
}

export interface FusionSource {
  memory_id: string;
  space_id: string;
  summary: string;
  verbatim_quote?: string;
  source_agent?: string;
  recorded_at?: string;
  kind?: string;
}

export interface MemoryFusion {
  topic?: string;
  source_ids?: string[];
  auto_eligible?: boolean;
  strategy?: "merge_keep_sources" | "supersede_sources";
  state?: "equivalent" | "complementary" | "review";
  source_groups?: number[];
  evidence_groups?: number;
  // Transient detail only. Never attach these bodies to a cached MemoryItem.
  sources?: FusionSource[];
}

export interface MemoryItem {
  memory_id: string;
  space_id: string;
  summary: string;
  verbatim_quote?: string;
  source_agent?: string;
  speaker?: string;
  kind?: string;
  is_fused?: boolean;
  fusion?: MemoryFusion | null;
  revision?: string;
  confidence?: number;
  recorded_at?: string;
  effective_at?: string;
  valid_to?: string | null;
  status?: string;
  modality?: string;
  deleted_at?: string | null;
  supersedes_id?: string | null;
  category?: string;
  keywords?: string[];
  entities?: string[];
  importance?: number;
  pinned?: boolean;
  curation_status?: string;
  created_at?: string;
  updated_at?: string;
}

export interface GroupAgentInfo {
  agent_type: "codex" | "antigravity" | "dsh";
  display_name: string;
  cli_label: string;
  session_flag: string;
  installed: boolean;
  path: string;
  version: string;
  session_resume_supported: boolean;
  read_write_supported: boolean;
}

export interface LocalAgentSession {
  agent_type: string;
  session_id: string;
  title: string;
  cwd: string;
  updated_at: string;
  file_path: string;
}

export interface AgentModelOption {
  id: string;
  label: string;
  source?: string;
  efforts?: string[];
}

export interface AgentModelCatalog {
  agent_type: string;
  models: AgentModelOption[];
  default_model?: string;
  default_effort?: string;
  supports_reasoning_effort?: boolean;
  effort_options?: Array<{ id: string; label: string }>;
  sources?: string[];
  error?: string;
}

export interface GroupPolicy {
  auto_effort_enabled?: boolean;
  quota_max_retries?: number;
  quota_auto_wakeup?: boolean;
  quota_wakeup_buffer_minutes?: number;
  quota_fallback_wait_minutes?: number;
  extra_workspaces?: string[];
  allow_network?: boolean;
  confirm_tool_install?: boolean;
  agent_timeout_minutes?: number;
  watchdog_check_minutes?: number;
  full_access_confirmed?: boolean;
}

export interface AgentQuotaInfo {
  agent_type: "codex" | "antigravity" | "dsh";
  display_name: string;
  installed: boolean;
  version: string;
  local_session_count: number;
  quota_available: boolean;
  quota_status: string;
  quota_source?: string;
  quota_stale?: boolean;
  plan_type?: string;
  quota_rows?: Array<{ label: string; remaining: string; reset_at?: string }>;
}

export interface QueuedGroupMessage {
  queue_id: string;
  content: string;
  target_member_id?: string;
  mode?: string;
  created_at: string;
}

export interface GroupSchedule {
  schedule_id: string;
  group_id: string;
  title: string;
  prompt: string;
  target_member_id: string;
  schedule_type: "daily" | "interval" | "once";
  daily_time: string;
  interval_minutes: number;
  enabled: boolean;
  advance_goals?: boolean;
  next_run_at: string;
  last_run_at: string;
  last_status: string;
  last_error: string;
  run_count: number;
}

export type UsageSourceKey = "all" | "codex" | "antigravity" | "dsh";

export interface UsageDailyPoint {
  day: string;
  tokens: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
  events: number;
  cost_usd: number;
  cost_cny: number;
}

export interface UsageModelRow {
  model: string;
  source: string;
  source_label: string;
  tokens: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
  events: number;
  cost_usd: number;
  cost_cny: number;
}

export interface UsageSourceSummary {
  source: "codex" | "antigravity" | "dsh";
  label: string;
  tokens: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  reasoning_tokens: number;
  events: number;
  active_days: number;
  cost_usd: number;
  cost_cny: number;
  file_count: number;
  available: boolean;
}

export interface UsageReport {
  ok: boolean;
  updated_at: string;
  scan_stats: {
    files_scanned?: number;
    files_removed?: number;
    files_total?: number;
    scan_ms?: number;
    by_source_files?: Record<string, number>;
  };
  available_years: number[];
  year: number;
  source: UsageSourceKey;
  totals: {
    total_tokens: number;
    input_tokens: number;
    cached_input_tokens: number;
    cache_write_input_tokens: number;
    output_tokens: number;
    reasoning_output_tokens: number;
    unsplit_tokens: number;
    event_count: number;
    active_days: number;
    cost_usd: number;
    cost_cny: number;
    priced_tokens_ratio: number;
  };
  daily: UsageDailyPoint[];
  models: UsageModelRow[];
  sources: UsageSourceSummary[];
  dsh_account: {
    available: boolean;
    balance_cny?: number | null;
    today_usage_cny?: number | null;
    day_start_cny?: number | null;
    date?: string;
  };
  dsh_split: {
    available: boolean;
    sessions?: number;
    input_tokens?: number;
    output_tokens?: number;
    cache_read_tokens?: number;
    total_tokens?: number;
    cache_hit_ratio?: number;
  };
  pricing_info: {
    date: string;
    note: string;
  };
}

export interface GroupSummary {
  group_id: string;
  name: string;
  description: string;
  workspace_dir: string;
  space_id: string;
  access_mode: "workspace_write" | "read_only";
  max_rounds: number;
  auto_save_memory: boolean;
  status: string;
  member_count?: number;
  message_count?: number;
  policy?: GroupPolicy;
  active_run?: {
    run_id: string;
    phase: string;
    active_members: string[];
    round_index: number;
    cancelled: boolean;
    elapsed_sec?: number;
    logs?: Array<{ time?: string; message?: string; text?: string }>;
  } | null;
}

export interface GroupMember {
  context_stats?: {percent:number;est_tokens:number;has_digest:boolean};
  member_id: string;
  group_id: string;
  agent_type: "codex" | "antigravity" | "dsh";
  display_name: string;
  role: "lead" | "worker";
  specialty: string;
  session_id: string;
  session_title: string;
  model_override: string;
  enabled: boolean;
}

export interface GroupMessage {
  message_id: string;
  group_id: string;
  run_id: string;
  sender_type: "user" | "agent" | "system";
  member_id: string;
  sender_name: string;
  agent_type: string;
  role_badge: string;
  content: string;
  meta: Record<string, any>;
  created_at: string;
}

export interface GroupTask {
  task_id: string;
  group_id: string;
  run_id: string;
  round_index: number;
  title: string;
  instruction: string;
  assignee_member_id: string;
  assignee_name: string;
  status: "pending" | "running" | "done" | "failed" | "cancelled";
  result_text: string;
  error_text: string;
  created_at: string;
  updated_at: string;
}

export interface MemoryManifestItem {
  memory_id: string;
  space_id?: string;
  revision?: string;
  updated_at?: string;
  created_at?: string;
  pinned?: boolean;
}

export type Goal={goal_id:string;title:string;acceptance:string;status:string;progress_note:string;assignee_member_id:string};
export interface GroupDetail {
  goals?: Goal[];
  missions?: import("./smartChat").Mission[];
  group: GroupSummary;
  members: GroupMember[];
  messages: GroupMessage[];
  tasks: GroupTask[];
  schedules?: GroupSchedule[];
  queued_messages?: QueuedGroupMessage[];
  active_run: GroupSummary["active_run"];
  incremental?: boolean;
}

const STORAGE_KEY = "edca_mobile_server_config_v1";

export function loadServerConfig(): ServerConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        baseUrl: String(parsed.baseUrl || "").trim().replace(/\/+$/, ""),
        edcaToken: String(parsed.edcaToken || "").trim(),
        gatewayBearer: String(parsed.gatewayBearer || "").trim(),
      };
    }
  } catch {
    // ignore storage errors
  }
  return { baseUrl: "", edcaToken: "", gatewayBearer: "" };
}

// Opaque local namespace. Credentials must never appear in IndexedDB keys.
// Retain access to the existing cache until the user actually changes profiles.
export function manualCacheKey(): string {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    const url = loadServerConfig().baseUrl;
    if (!url) return "";
    return stored.cacheId ? "manual-v2:" + stored.cacheId : "manual:" + url;
  } catch { return ""; }
}

export function saveServerConfig(cfg: ServerConfig): ServerConfig {
  const clean: ServerConfig = {
    baseUrl: (cfg.baseUrl || "").trim().replace(/\/+$/, ""),
    edcaToken: (cfg.edcaToken || "").trim(),
    gatewayBearer: (cfg.gatewayBearer || "").trim(),
  };
  try {
    const changed = JSON.stringify(clean) !== JSON.stringify(loadServerConfig());
    let cacheId: string | undefined;
    if (changed) {
      cacheId = Array.from(crypto.getRandomValues(new Uint32Array(4)), v => v.toString(16).padStart(8, "0")).join("");
    } else {
      cacheId = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}").cacheId;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...clean, cacheId }));
    if (changed) window.dispatchEvent(new Event("edca-profile-changed"));
  } catch {
    // ignore
  }
  return clean;
}

export async function req<T = any>(
  method: string,
  path: string,
  body?: any,
  overrideConfig?: ServerConfig,
  peerIdOverride?: string,
  signal?: AbortSignal
): Promise<T> {
  const cancelled = () => { if (signal?.aborted) throw new DOMException("操作已取消", "AbortError"); };
  cancelled();
  const prefs = loadTsnetPrefs();
  if (peerIdOverride && (prefs.mode !== "tsnet" || overrideConfig)) throw Error("切换电脑后请重新选择目标");
  if (!overrideConfig && prefs.mode === "tsnet") {
    if (prefs.mockMode) throw new Error("模拟模式不能访问电脑数据");
    const peerId = (peerIdOverride || prefs.selectedPeerId || "").trim();
    if (!peerId) throw new Error("请在「设备互联」重新选择电脑");
    const reply = await EdcaTsnet.business({ peerId, payload: JSON.stringify({method, path, body}) });
    // A native bridge operation may already have completed when the user
    // leaves a detail. Discard its response before parsing or exposing it.
    cancelled();
    const result = "responseJson" in reply ? JSON.parse(reply.responseJson) : reply;
    const current = loadTsnetPrefs();
    if (current.mode !== "tsnet" || current.mockMode || current.selectedPeerId !== prefs.selectedPeerId)
      throw new Error("连接设备已切换，请刷新");
    if (!(result.status >= 200 && result.status < 300)) {
      if (path === "/api/health" && result.status === 403 && result.data?.error === "device_not_authorized")
        return {ok:false, scopes:[], waitingForGrant:true} as T;
      const messages: Record<string,string> = {
        device_not_authorized: "请在电脑端「设备互联」中授权这台手机",
        operation_not_allowed: "该操作未授权，或电脑端 EDCA 尚未重启更新",
        desktop_update_required: "请更新并完全重启电脑端 EDCA",
        link_unavailable: "私网状态正在变化，稍后会自动重试（link_unavailable）",
        desktop_unreachable: "无法连接电脑，请检查电脑端互联引擎是否已启动",
        link_rejected: "电脑无法确认此设备身份，请检查双端登录状态",
        peer_unavailable: "尚未发现所选电脑，请检查设备互联状态",
        response_too_large: "返回数据过大，请缩小查询范围",
        invalid_request_size: "发送内容过长，请分段发送",
      };
      const error = result.data?.error;
      throw Object.assign(new Error(messages[error] || error || "电脑连接失败，请检查互联引擎"), {code:error,status:result.status,detail:result.data});
    }
    return result.data as T;
  }
  const cfg = overrideConfig || loadServerConfig();
  if (!cfg.baseUrl) {
    throw new Error("请先在「设备互联」页面填写中转服务器地址");
  }
  // Manual/QR traffic must receive the same filtered export as a native
  // device link. Keep private, demo and internal delivery data on the host.
  const scopeKey = !overrideConfig ? manualCacheKey() : "";
  const target = !overrideConfig && /^\/api\/(?:spaces|memories)(?:$|[/?])/.test(path)
    ? path + (path.includes("?") ? "&" : "?") + "_linked_memory=1" : path;
  const url = cfg.baseUrl + (target.startsWith("/") ? target : "/" + target);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (cfg.edcaToken) {
    headers["X-EDCA-Token"] = cfg.edcaToken;
  }
  if (cfg.gatewayBearer) {
    headers["Authorization"] = `Bearer ${cfg.gatewayBearer}`;
  }

  const resp = await fetch(url, {
    signal,
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await resp.text();
  cancelled();
  if (!overrideConfig && (loadTsnetPrefs().mode !== "manual" || scopeKey !== manualCacheKey() ||
      JSON.stringify(cfg) !== JSON.stringify(loadServerConfig())))
    throw Error("连接已切换，请在原电脑核对结果");
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  if (!resp.ok) {
    const msg = data?.error || data?.reason || `HTTP ${resp.status}`;
    throw Object.assign(new Error(typeof msg === "string" ? msg : JSON.stringify(msg)),{status:resp.status,detail:data});
  }
  return data as T;
}

export const mobileApi = {
  health: (cfg?: ServerConfig, peerId?: string) => req<any>("GET", "/api/health", undefined, cfg, peerId),
  spaces: async (peerId?: string) => {
    const result = await req<{ spaces: unknown }>("GET", "/api/spaces", undefined, undefined, peerId);
    return { spaces: readableSpaces(result?.spaces) };
  },

  // Memories
  memoriesManifest: (signal?: AbortSignal) =>
    req<{ items: MemoryManifestItem[]; total?: number }>("GET", "/api/memories/manifest", undefined, undefined, undefined, signal),
  memoriesBatch: (ids: string[], signal?: AbortSignal) =>
    req<{ memories: MemoryItem[] }>("POST", "/api/memories/batch", { ids }, undefined, undefined, signal),
  listMemories: (params: { space?: string; tab?: string; q?: string }, signal?: AbortSignal) => {
    const sp = new URLSearchParams();
    if (params.space && params.space !== "all") sp.set("space", params.space);
    if (params.tab && params.tab !== "all") sp.set("tab", params.tab);
    if (params.q && params.q.trim()) sp.set("q", params.q.trim());
    const qs = sp.toString();
    return req<{ memories: MemoryItem[]; retrieval_mode?: string }>(
      "GET",
      `/api/memories${qs ? `?${qs}` : ""}`, undefined, undefined, undefined, signal
    );
  },
  createMemory: (payload: {
    space_id: string;
    summary: string;
    text: string;
    kind?: string;
    category?: string;
    keywords?: string[];
    pinned?: boolean;
  }) => req<{ memory: MemoryItem }>("POST", "/api/memories", payload),
  pinMemory: (memoryId: string, pinned: boolean) =>
    req<{ memory: MemoryItem }>("POST", `/api/memories/${encodeURIComponent(memoryId)}/pin`, { pinned }),
  updateMemoryMeta: (memoryId: string, patch: { summary?: string; category?: string }) =>
    req<{ memory: MemoryItem }>("PATCH", `/api/memories/${encodeURIComponent(memoryId)}/metadata`, patch),
  deleteMemory: (memoryId: string) =>
    req<{ deleted?: boolean; ok?: boolean }>("DELETE",
      `/api/memories/${encodeURIComponent(memoryId)}?mode=memory_only`, { mode: "memory_only" }),

  // Multi-Agent Group Chat
  groupAgents: (refresh = false) =>
    req<{ agents: GroupAgentInfo[] }>("GET", `/api/groups/agents${refresh ? "?refresh=1" : ""}`),
  groupModels: (agentType: string, refresh = false) =>
    req<AgentModelCatalog>(
      "GET",
      `/api/groups/models?agent_type=${encodeURIComponent(agentType)}${refresh ? "&refresh=1" : ""}`
    ),
  groupLocalSessions: (agentType: string, limit = 40) =>
    req<{ agent_type: string; sessions: LocalAgentSession[] }>(
      "GET",
      `/api/groups/sessions?agent_type=${encodeURIComponent(agentType)}&limit=${limit}`
    ),
  groupList: (peerId?: string) =>
    req<{ groups: GroupSummary[] }>("GET", "/api/groups", undefined, undefined, peerId),
  groupDetail: (groupId: string, afterMessageId?: string) => {
    const qs = afterMessageId ? `?after_message_id=${encodeURIComponent(afterMessageId)}` : "";
    return req<GroupDetail>("GET", `/api/groups/${encodeURIComponent(groupId)}${qs}`);
  },
  groupCreate: (
    payload: {
      name: string;
      description?: string;
      workspace_dir?: string;
      space_id?: string;
      access_mode?: "workspace_write" | "read_only";
      max_rounds?: number;
    },
    peerId?: string
  ) => req<{ ok: boolean; group?: GroupSummary }>("POST", "/api/groups", payload, undefined, peerId),
  groupUpdate: (groupId: string, patch: Partial<GroupSummary>) =>
    req<{ ok: boolean; group: GroupSummary }>("PATCH", `/api/groups/${encodeURIComponent(groupId)}`, patch),
  groupDelete: (groupId: string) =>
    req<{ ok: boolean }>("DELETE", `/api/groups/${encodeURIComponent(groupId)}`),
  groupAddMember: (
    groupId: string,
    payload: {
      agent_type: string;
      display_name?: string;
      role?: "lead" | "worker";
      specialty?: string;
      session_id?: string;
      session_title?: string;
      model_override?: string;
    }
  ) => req<{ ok: boolean; member: GroupMember }>("POST", `/api/groups/${encodeURIComponent(groupId)}/members`, payload),
  groupUpdateMember: (groupId: string, memberId: string, patch: Partial<GroupMember>) =>
    req<{ ok: boolean; member: GroupMember }>(
      "PATCH",
      `/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`,
      patch
    ),
  groupRemoveMember: (groupId: string, memberId: string) =>
    req<{ ok: boolean }>(
      "DELETE",
      `/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`
    ),
  groupSendMessage: (
    groupId: string,
    content: string,
    targetMemberId?: string,
    deliveryMode: "queue" | "interject" = "queue"
  ) =>
    req<{
      ok: boolean;
      run_id?: string;
      queued?: boolean;
      queued_followup?: boolean;
      delivery_mode?: string;
      queue_length?: number;
      queued_messages?: QueuedGroupMessage[];
      error?: string;
    }>(
      "POST",
      `/api/groups/${encodeURIComponent(groupId)}/messages`,
      { content, target_member_id: targetMemberId || "", delivery_mode: deliveryMode }
    ),
  groupDeleteQueued: (groupId: string, queueId: string) =>
    req<{ ok: boolean; queued_messages?: QueuedGroupMessage[]; error?: string }>(
      "DELETE",
      `/api/groups/${encodeURIComponent(groupId)}/queue/${encodeURIComponent(queueId)}`
    ),
  groupPromoteQueued: (groupId: string, queueId: string) =>
    req<{ ok: boolean; run_id?: string; error?: string }>(
      "POST",
      `/api/groups/${encodeURIComponent(groupId)}/queue/${encodeURIComponent(queueId)}/promote`,
      {}
    ),
  groupClearQueued: (groupId: string) =>
    req<{ ok: boolean; removed: number; queued_messages: QueuedGroupMessage[] }>(
      "POST",
      `/api/groups/${encodeURIComponent(groupId)}/queue/clear`,
      {}
    ),
  groupQuotas: () => req<{ quotas: AgentQuotaInfo[]; updated_at: string }>("GET", "/api/groups/quotas"),
  groupUpdatePolicy: (groupId: string, patch: Partial<GroupPolicy>) =>
    req<{ ok: boolean; policy: GroupPolicy }>("PATCH", `/api/groups/${encodeURIComponent(groupId)}/wakeup-policy`, patch),
  groupCreateSchedule: (
    groupId: string,
    payload: {
      title?: string;
      prompt: string;
      schedule_type: "daily" | "interval" | "once";
      daily_time?: string;
      interval_minutes?: number;
      next_run_at?: string;
      target_member_id?: string;
      enabled?: boolean;
      advance_goals?: boolean;
    }
  ) => req<{ ok: boolean; schedule?: GroupSchedule; error?: string }>(
    "POST",
    `/api/groups/${encodeURIComponent(groupId)}/schedules`,
    payload
  ),
  groupUpdateSchedule: (
    groupId: string,
    scheduleId: string,
    patch: Partial<Pick<GroupSchedule, "title" | "prompt" | "schedule_type" | "daily_time" | "interval_minutes" | "next_run_at" | "target_member_id" | "enabled" | "advance_goals">>
  ) => req<{ ok: boolean; schedule?: GroupSchedule; error?: string }>(
    "PATCH",
    `/api/groups/${encodeURIComponent(groupId)}/schedules/${encodeURIComponent(scheduleId)}`,
    patch
  ),
  groupDeleteSchedule: (groupId: string, scheduleId: string) =>
    req<{ ok: boolean }>(
      "DELETE",
      `/api/groups/${encodeURIComponent(groupId)}/schedules/${encodeURIComponent(scheduleId)}`
    ),
  groupRunScheduleNow: (groupId: string, scheduleId: string) =>
    req<{ ok: boolean; run_id?: string; error?: string }>(
      "POST",
      `/api/groups/${encodeURIComponent(groupId)}/schedules/${encodeURIComponent(scheduleId)}/run`,
      {}
    ),
  usageReport: (params?: { year?: number; source?: UsageSourceKey; refresh?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.year) qs.set("year", String(params.year));
    if (params?.source) qs.set("source", params.source);
    if (params?.refresh) qs.set("refresh", "1");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return req<UsageReport>("GET", `/api/usage/report${suffix}`);
  },
  usageRefresh: (payload?: { year?: number; source?: UsageSourceKey; rebuild?: boolean }) =>
    req<UsageReport>("POST", "/api/usage/refresh", payload || {}),
  groupCancel: (groupId: string) =>
    req<{ ok: boolean }>("POST", `/api/groups/${encodeURIComponent(groupId)}/cancel`, {}),
  groupSaveMemory: (groupId: string, messageId: string) =>
    req<{ ok: boolean; memory?: MemoryItem }>(
      "POST",
      `/api/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(messageId)}/save-memory`,
      {}
    ),
};
