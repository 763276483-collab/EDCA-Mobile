import type { TsnetPeerInfo } from "./tsnetPlugin";

const PREFS_STORAGE_KEY = "edca_mobile_tsnet_prefs";
const DEFAULT_PROTO_PORT = 47841;
const FORBIDDEN_EDCA_PORT = 47821;

const OFFICIAL_AUTH_HOSTS = new Set([
  "login.tailscale.com",
  "controlplane.tailscale.com",
]);

export interface TsnetUserPrefs {
  mode: "tsnet" | "manual";
  autoConnectEnabled: boolean;
  selectedPeerId: string;
  selectedPeerKey: string;
  selectedPeerName: string;
  primaryPeerId?: string;
  protoPort: number;
  controlUrl: string;
  mockMode: boolean;
  isolatedEngine?: boolean;
}

export const DEFAULT_TSNET_PREFS: TsnetUserPrefs = {
  mode: "tsnet",
  autoConnectEnabled: false, // 首次默认不开启，用户主动启用后再持久化
  selectedPeerId: "",
  selectedPeerKey: "",
  selectedPeerName: "",
  primaryPeerId: "",
  protoPort: DEFAULT_PROTO_PORT,
  controlUrl: "",
  mockMode: false,
};

export function loadTsnetPrefs(): TsnetUserPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TSNET_PREFS };
    const parsed = JSON.parse(raw) as Partial<TsnetUserPrefs>;
    const port =
      typeof parsed.protoPort === "number" &&
      parsed.protoPort > 0 &&
      parsed.protoPort <= 65535 &&
      parsed.protoPort !== FORBIDDEN_EDCA_PORT
        ? parsed.protoPort
        : DEFAULT_PROTO_PORT;
    return {
      mode: parsed.mode === "manual" ? "manual" : "tsnet",
      autoConnectEnabled: parsed.isolatedEngine === true && parsed.autoConnectEnabled === true,
      isolatedEngine: true,
      selectedPeerId: typeof parsed.selectedPeerId === "string" ? parsed.selectedPeerId.trim() : "",
      selectedPeerKey: typeof parsed.selectedPeerKey === "string" ? parsed.selectedPeerKey.trim() : "",
      selectedPeerName: typeof parsed.selectedPeerName === "string" ? parsed.selectedPeerName.trim() : "",
      primaryPeerId: typeof parsed.primaryPeerId === "string" ? parsed.primaryPeerId.trim() : "",
      protoPort: port,
      controlUrl: typeof parsed.controlUrl === "string" ? parsed.controlUrl.trim() : "",
      mockMode: Boolean(parsed.mockMode),
    };
  } catch {
    return { ...DEFAULT_TSNET_PREFS };
  }
}

export function saveTsnetPrefs(next: TsnetUserPrefs): TsnetUserPrefs {
  const safePort =
    next.protoPort > 0 && next.protoPort <= 65535 && next.protoPort !== FORBIDDEN_EDCA_PORT
      ? next.protoPort
      : DEFAULT_PROTO_PORT;
  // Never persist auth URLs, tokens, or credentials here.
  const sanitized: TsnetUserPrefs = {
    mode: next.mode === "manual" ? "manual" : "tsnet",
    autoConnectEnabled: Boolean(next.autoConnectEnabled),
    isolatedEngine: true,
    selectedPeerId: (next.selectedPeerId || "").trim(),
    selectedPeerKey: (next.selectedPeerKey || "").trim(),
    selectedPeerName: (next.selectedPeerName || "").trim(),
    primaryPeerId: (next.primaryPeerId || "").trim(),
    protoPort: safePort,
    controlUrl: (next.controlUrl || "").trim(),
    mockMode: Boolean(next.mockMode),
  };
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // ignore quota/storage errors
  }
  return sanitized;
}

export function isTrustedAuthUrl(raw: string, customControlUrl = ""): boolean {
  const text = (raw || "").trim();
  if (!text) return false;
  try {
    const u = new URL(text);
    if (u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    if (OFFICIAL_AUTH_HOSTS.has(host)) return true;

    const custom = (customControlUrl || "").trim();
    if (custom) {
      const cu = new URL(custom);
      if (cu.protocol === "https:" && u.origin.toLowerCase() === cu.origin.toLowerCase()) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function getPeerAddress(peer: TsnetPeerInfo): string {
  if (Array.isArray(peer.tailscale_ips) && peer.tailscale_ips.length > 0) {
    return peer.tailscale_ips[0];
  }
  return (peer.dns_name || "").replace(/\.$/, "");
}

export function isEdcaDesktopPeer(peer: TsnetPeerInfo): boolean {
  return /^(?:edca-desktop|edca-pc)(?:-|$)/i.test(peer.hostname || "");
}

export function getPeerRoleHint(peer: TsnetPeerInfo): "host" | "client" | "other" {
  const h = (peer.hostname || "").toLowerCase();
  if (/^edca-desktop(?:-|$)/.test(h)) return "host";
  if (/^edca-pc(?:-|$)/.test(h)) return "client";
  return "other";
}

export function formatPeerShortName(peer: TsnetPeerInfo): string {
  const raw = (peer.hostname || "").trim();
  if (!raw) return getPeerAddress(peer) || "电脑";
  if (/^edca-desktop$/i.test(raw)) return "主设备";
  const stripped = raw.replace(/^edca-(?:desktop|pc)-/i, "");
  return stripped || raw;
}

export function getSelectableDesktopPeers(peers: TsnetPeerInfo[], selectedPeerId = ""): TsnetPeerInfo[] {
  const valid = (peers || []).filter((p) => Boolean(p?.id) && Boolean(getPeerAddress(p)));
  // Secondary machines can have a custom hostname. Never treat an Android
  // or iOS node as a fallback desktop solely because it is online.
  const base = valid.filter(p=>p.id===selectedPeerId || isEdcaDesktopPeer(p) ||
    /^(windows|linux|macos|darwin)$/i.test(p.os||""));
  const rank = (p: TsnetPeerInfo) => {
    const r = getPeerRoleHint(p);
    return r === "host" ? 2 : r === "client" ? 1 : 0;
  };
  return [...base].sort(
    (a, b) =>
      rank(b) - rank(a) ||
      Number(Boolean(b.online)) - Number(Boolean(a.online)) ||
      (a.hostname || "").localeCompare(b.hostname || "")
  );
}

export function buildPeerTargetUrl(
  host: string,
  port: number,
  path: "/edca-proto/health" | "/edca-proto/echo"
): string {
  const cleanHost = (host || "").trim().replace(/\.$/, "");
  return `http://${cleanHost}:${port}${path}`;
}
