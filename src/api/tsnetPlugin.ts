import { registerPlugin } from "@capacitor/core";

export interface TsnetPeerInfo {
  id: string;
  hostname: string;
  dns_name: string;
  tailscale_ips: string[];
  online: boolean;
  os: string;
}

export interface TsnetConfig {
  hostname?: string;
  controlUrl?: string;
  protoPort?: number;
  mockMode?: boolean;
}

export interface TsnetStatus {
  available: boolean;
  state: "stopped" | "starting" | "needs_login" | "running" | "error" | "unavailable";
  mode?: "tsnet" | "mock";
  backend_state?: string;
  auth_url?: string;
  hostname?: string;
  self_dns_name?: string;
  tailscale_ips?: string[];
  control_url?: string;
  proto_port?: number;
  state_dir?: string;
  peers?: TsnetPeerInfo[];
  last_error?: string;
  error?: string;
  updated_at?: string;
}

export interface TsnetProbeResult {
  ok: boolean;
  available: boolean;
  action?: "health" | "echo";
  target_url?: string;
  status_code?: number;
  latency_ms?: number;
  response?: Record<string, unknown>;
  error?: string;
  mode?: "tsnet" | "mock";
  simulated?: boolean;
  requested_at?: string;
}

export interface TsnetEngineInfo {
  available: boolean;
  usesSystemVpn: boolean;
  stateDir: string;
  config: Required<TsnetConfig>;
}

export interface EdcaTsnetPlugin {
  getEngineInfo(): Promise<TsnetEngineInfo>;
  configure(options: TsnetConfig): Promise<{ ok: boolean; available: boolean; config: Required<TsnetConfig> }>;
  start(): Promise<TsnetStatus>;
  stop(): Promise<TsnetStatus>;
  getStatus(): Promise<TsnetStatus>;
  getPeers(): Promise<{ ok: boolean; available: boolean; peers?: TsnetPeerInfo[]; error?: string }>;
  testHealth(options: { targetUrl: string }): Promise<TsnetProbeResult>;
  business(options: { peerId: string; payload: string }): Promise<{status: number; data: any} | {responseJson: string}>;
  testEcho(options: { targetUrl: string; message?: string }): Promise<TsnetProbeResult>;
  watchTask(options: { peerId: string; groupId: string; groupName: string; runId?: string }): Promise<{ ok: boolean }>;
}

export const EdcaTsnet = registerPlugin<EdcaTsnetPlugin>("EdcaTsnet");
