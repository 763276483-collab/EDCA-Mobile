/**
 * Remote EDCA API client for Android APK / Mobile / Foldable / Tablet.
 * Connects to your PC's EDCA Daemon via Cloud Relay or Tailscale/LAN.
 */

import { EdcaTsnet } from "./tsnetPlugin";
import { loadTsnetPrefs } from "./tsnetPrefs";

export interface ServerConfig {
  baseUrl: string;       // 云端中转地址或内网地址，例如你的中转域名或 Tailscale 地址
  edcaToken: string;     // X-EDCA-Token（来自电脑端 D:\EDCA_Desktop_Data\config\ipc_secret.bin）
  gatewayBearer: string; // 可选：云服务器 Nginx/网关层的独立 Bearer 鉴权令牌
}

export interface MemoryItem {
  memory_id: string;
  space_id: string;
  summary: string;
  verbatim_quote?: string;
  source_agent?: string;
  speaker?: string;
  kind?: string;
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
  updated_at: string;
  pinned?: boolean;
}

export interface GroupDetail {
  group: GroupSummary;
  members: GroupMember[];
  messages: GroupMessage[];
  tasks: GroupTask[];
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

export function saveServerConfig(cfg: ServerConfig): ServerConfig {
  const clean: ServerConfig = {
    baseUrl: (cfg.baseUrl || "").trim().replace(/\/+$/, ""),
    edcaToken: (cfg.edcaToken || "").trim(),
    gatewayBearer: (cfg.gatewayBearer || "").trim(),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore
  }
  return clean;
}

async function req<T = any>(
  method: string,
  path: string,
  body?: any,
  overrideConfig?: ServerConfig
): Promise<T> {
  const prefs = loadTsnetPrefs();
  if (!overrideConfig && prefs.mode === "tsnet") {
    if (prefs.mockMode) throw new Error("模拟模式不能访问电脑数据");
    const peerId = prefs.selectedPeerId;
    if (!peerId) throw new Error("请在「设备互联」重新选择电脑");
    const reply = await EdcaTsnet.business({ peerId, payload: JSON.stringify({method, path, body}) });
    const result = "responseJson" in reply ? JSON.parse(reply.responseJson) : reply;
    const current = loadTsnetPrefs();
    if (current.mode !== "tsnet" || current.selectedPeerId !== peerId || current.mockMode)
      throw new Error("连接设备已切换，请刷新");
    if (!(result.status >= 200 && result.status < 300)) {
      if (path === "/api/health" && result.status === 403 && result.data?.error === "device_not_authorized")
        return {ok:false, scopes:[], waitingForGrant:true} as T;
      const messages: Record<string,string> = {
        device_not_authorized: "请在电脑端「设备互联」中授权这台手机",
        operation_not_allowed: "该操作未授权或仅能在电脑端进行",
        desktop_update_required: "请更新并完全重启电脑端 EDCA",
        link_unavailable: "私网状态正在变化，稍后会自动重试（link_unavailable）",
        desktop_unreachable: "无法连接电脑，请检查电脑端互联引擎是否已启动",
        link_rejected: "电脑无法确认此设备身份，请检查双端登录状态",
        peer_unavailable: "尚未发现所选电脑，请检查设备互联状态",
        response_too_large: "返回数据过大，请缩小查询范围",
        invalid_request_size: "发送内容过长，请分段发送",
      };
      const error = result.data?.error;
      throw Object.assign(new Error(messages[error] || error || "电脑连接失败，请检查互联引擎"), {code:error});
    }
    return result.data as T;
  }
  const cfg = overrideConfig || loadServerConfig();
  if (!cfg.baseUrl) {
    throw new Error("请先在「设备互联」页面填写中转服务器地址");
  }
  const url = `${cfg.baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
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
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await resp.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  if (!resp.ok) {
    const msg = data?.error || data?.reason || `HTTP ${resp.status}`;
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return data as T;
}

export const mobileApi = {
  health: (cfg?: ServerConfig) => req<any>("GET", "/api/health", undefined, cfg),
  spaces: () => req<{ spaces: Array<{ space_id: string; name: string }> }>("GET", "/api/spaces"),

  // Memories
  memoriesManifest: () =>
    req<{ items: MemoryManifestItem[]; total?: number }>("GET", "/api/memories/manifest"),
  memoriesBatch: (ids: string[]) =>
    req<{ memories: MemoryItem[] }>("POST", "/api/memories/batch", { ids }),
  listMemories: (params: { space?: string; tab?: string; q?: string }) => {
    const sp = new URLSearchParams();
    if (params.space && params.space !== "all") sp.set("space", params.space);
    if (params.tab && params.tab !== "all") sp.set("tab", params.tab);
    if (params.q && params.q.trim()) sp.set("q", params.q.trim());
    const qs = sp.toString();
    return req<{ memories: MemoryItem[]; retrieval_mode?: string }>(
      "GET",
      `/api/memories${qs ? `?${qs}` : ""}`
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
  updateMemoryMeta: (memoryId: string, patch: { pinned?: boolean; summary?: string; category?: string }) =>
    req<{ memory: MemoryItem }>("PATCH", `/api/memories/${encodeURIComponent(memoryId)}/metadata`, patch),
  deleteMemory: (memoryId: string) =>
    req<{ ok?: boolean }>("DELETE", `/api/memories/${encodeURIComponent(memoryId)}`),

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
  groupList: () => req<{ groups: GroupSummary[] }>("GET", "/api/groups"),
  groupDetail: (groupId: string, afterMessageId?: string) => {
    const qs = afterMessageId ? `?after_message_id=${encodeURIComponent(afterMessageId)}` : "";
    return req<GroupDetail>("GET", `/api/groups/${encodeURIComponent(groupId)}${qs}`);
  },
  groupCreate: (payload: {
    name: string;
    description?: string;
    workspace_dir?: string;
    space_id?: string;
    access_mode?: "workspace_write" | "read_only";
    max_rounds?: number;
  }) => req<{ ok: boolean; group?: GroupSummary }>("POST", "/api/groups", payload),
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
  groupSendMessage: (groupId: string, content: string, targetMemberId?: string) =>
    req<{ ok: boolean; run_id?: string; error?: string }>(
      "POST",
      `/api/groups/${encodeURIComponent(groupId)}/messages`,
      { content, target_member_id: targetMemberId || "" }
    ),
  groupCancel: (groupId: string) =>
    req<{ ok: boolean }>("POST", `/api/groups/${encodeURIComponent(groupId)}/cancel`, {}),
  groupSaveMemory: (groupId: string, messageId: string) =>
    req<{ ok: boolean; memory?: MemoryItem }>(
      "POST",
      `/api/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(messageId)}/save-memory`,
      {}
    ),
};
