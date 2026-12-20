import type { TsnetStatus } from "./tsnetPlugin";

export type LinkPhase = "checking" | "stopped" | "starting" | "needs_login" | "error" | "mock" | "choose" | "discovering" | "ready";

export function linkPhase(status: TsnetStatus | null, peerId: string): LinkPhase {
  if (!status) return "checking";
  if (status.mode === "mock") return "mock";
  if (status.state === "unavailable") return "error";
  if (status.state !== "running") return status.state;
  if (!peerId) return "choose";
  const target = status.peers?.find(p => p.id === peerId);
  return target?.tailscale_ips?.length ? "ready" : "discovering";
}

export const phaseHint: Record<LinkPhase, string> = {
  checking: "正在读取互联状态…",
  stopped: "请在设备互联中启动连接",
  starting: "正在加入私网，完成后会自动检查权限…",
  needs_login: "请在设备互联中登录 Tailscale",
  error: "互联引擎不可用，请查看设备互联",
  mock: "模拟模式无法访问电脑数据",
  choose: "请在设备互联中选择电脑",
  discovering: "正在查找上次选择的电脑，请确认电脑端已启动设备互联。",
  ready: "正在检查电脑授权…",
};
