import React, { useEffect, useMemo, useRef } from "react";
import {
  Crosshair,
  List,
  Minus,
  Pin,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { MemoryItem } from "../api/mobileClient";

interface MobileMemoryStarfieldProps {
  items: MemoryItem[];
  selected: MemoryItem | null;
  active: boolean;
  loading: boolean;
  onSelect: (item: MemoryItem | null) => void;
  onSwitchToList: () => void;
  onRefresh: () => void;
  onOpenAdd: () => void;
  onTogglePin: (item: MemoryItem) => void;
  onDelete: (item: MemoryItem) => void;
}

interface StarNode {
  item: MemoryItem;
  x: number;
  y: number;
  r: number;
  color: string;
  phase: number;
}

interface StarEdge {
  a: number;
  b: number;
  weight: number;
}

const KIND_COLORS: Record<string, string> = {
  fact: "#5EEAD4",
  decision: "#38BDF8",
  experience: "#A78BFA",
  preference: "#F5B041",
  plan: "#F472B6",
};

const KIND_LABELS: Record<string, string> = {
  fact: "事实",
  decision: "决策",
  experience: "经验",
  preference: "偏好",
  plan: "计划",
};

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildGraph(items: MemoryItem[]): { nodes: StarNode[]; edges: StarEdge[] } {
  const count = items.length;
  if (count === 0) return { nodes: [], edges: [] };

  // Group lightly by kind/category angle so clusters feel organic like a constellation.
  const kindOrder = ["fact", "decision", "experience", "preference", "plan"];
  const spread = Math.max(220, Math.sqrt(count) * 58);

  const nodes: StarNode[] = items.map((item, idx) => {
    const h = hashString(item.memory_id || `${idx}-${item.summary}`);
    const kindIdx = Math.max(0, kindOrder.indexOf(item.kind || "fact"));
    const sectorAngle = (kindIdx / kindOrder.length) * Math.PI * 2;
    const jitterAngle = (((h & 0xffff) / 0xffff) - 0.5) * 1.45;
    const radialUnit = Math.sqrt(((h >>> 16) & 0xffff) / 0xffff);
    const radius = 36 + radialUnit * spread;
    const imp = typeof item.importance === "number" ? item.importance : 0.6;
    const baseR = item.pinned ? 6.4 : 4.0 + Math.min(2.6, imp * 2.4);
    return {
      item,
      x: Math.cos(sectorAngle + jitterAngle) * radius,
      y: Math.sin(sectorAngle + jitterAngle) * radius,
      r: baseR,
      color: KIND_COLORS[item.kind || "fact"] || "#5EEAD4",
      phase: ((h % 628) / 100),
    };
  });

  // Build real semantic edges from shared keywords / entities / category.
  const tokenSets = items.map((m) => {
    const set = new Set<string>();
    if (Array.isArray(m.keywords)) {
      for (const k of m.keywords) {
        const clean = String(k).trim().toLowerCase();
        if (clean) set.add(`k:${clean}`);
      }
    }
    if (Array.isArray(m.entities)) {
      for (const e of m.entities) {
        const clean = String(e).trim().toLowerCase();
        if (clean) set.add(`e:${clean}`);
      }
    }
    if (m.category) set.add(`c:${m.category.trim().toLowerCase()}`);
    return set;
  });

  const maxPerNode = 2;
  const maxTotalEdges = Math.min(140, Math.max(36, Math.floor(count * 1.35)));
  const degree = new Array<number>(count).fill(0);
  const candidates: StarEdge[] = [];

  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      let score = 0;
      for (const tok of tokenSets[i]) {
        if (tokenSets[j].has(tok)) {
          score += tok.startsWith("c:") ? 0.5 : 1.4;
        }
      }
      if (score >= 1.4) {
        candidates.push({ a: i, b: j, weight: Math.min(4, score) });
      }
    }
  }

  candidates.sort((u, v) => v.weight - u.weight);
  const edges: StarEdge[] = [];
  for (const edge of candidates) {
    if (degree[edge.a] >= maxPerNode || degree[edge.b] >= maxPerNode) continue;
    edges.push(edge);
    degree[edge.a]++;
    degree[edge.b]++;
    if (edges.length >= maxTotalEdges) break;
  }

  // Light deterministic repulsion pass to prevent star overlap.
  const minDist = 34;
  for (let iter = 0; iter < 18; iter++) {
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const dx = nodes[j].x - nodes[i].x;
        const dy = nodes[j].y - nodes[i].y;
        const distSq = dx * dx + dy * dy;
        if (distSq > 0.01 && distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const push = (minDist - dist) * 0.35;
          const ux = dx / dist;
          const uy = dy / dist;
          nodes[i].x -= ux * push;
          nodes[i].y -= uy * push;
          nodes[j].x += ux * push;
          nodes[j].y += uy * push;
        }
      }
    }
  }

  return { nodes, edges };
}

export const MobileMemoryStarfield: React.FC<MobileMemoryStarfieldProps> = ({
  items,
  selected,
  active,
  loading,
  onSelect,
  onSwitchToList,
  onRefresh,
  onOpenAdd,
  onTogglePin,
  onDelete,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraRef = useRef({ x: 0, y: 0, zoom: 1 });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    camStartX: number;
    camStartY: number;
    pinchDist: number;
    pinchZoom: number;
  }>({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    camStartX: 0,
    camStartY: 0,
    pinchDist: 0,
    pinchZoom: 1,
  });

  const { nodes, edges } = useMemo(() => buildGraph(items), [items]);
  const selectedIdx = useMemo(
    () => (selected ? nodes.findIndex((n) => n.item.memory_id === selected.memory_id) : -1),
    [nodes, selected]
  );

  // Ambient background stars (static deterministic dust)
  const dust = useMemo(() => {
    const arr: Array<{ x: number; y: number; r: number; a: number }> = [];
    for (let i = 0; i < 110; i++) {
      const h = hashString(`dust-${i}`);
      arr.push({
        x: ((h & 0xffff) / 0xffff) * 2 - 1,
        y: (((h >>> 16) & 0xffff) / 0xffff) * 2 - 1,
        r: 0.6 + (i % 3) * 0.45,
        a: 0.12 + ((i * 19) % 35) / 100,
      });
    }
    return arr;
  }, []);

  const resetCamera = () => {
    cameraRef.current = { x: 0, y: 0, zoom: 1 };
  };

  const adjustZoom = (factor: number) => {
    const next = Math.max(0.45, Math.min(3.2, cameraRef.current.zoom * factor));
    cameraRef.current.zoom = next;
  };

  // Smoothly pan toward selected star
  useEffect(() => {
    if (selectedIdx >= 0 && nodes[selectedIdx]) {
      const target = nodes[selectedIdx];
      cameraRef.current.x = -target.x;
      cameraRef.current.y = -target.y;
    }
  }, [selectedIdx, nodes]);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    let width = stage.clientWidth || 360;
    let height = stage.clientHeight || 540;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = stage.clientWidth || 360;
      height = stage.clientHeight || 540;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(stage);

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      ro.disconnect();
      return;
    }

    let raf = 0;
    const render = (now: number) => {
      const t = now * 0.001;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const cam = cameraRef.current;
      const cx = width * 0.5;
      const cy = height * 0.52;

      // Ambient distant star dust
      for (let i = 0; i < dust.length; i++) {
        const s = dust[i];
        const sx = cx + (s.x * width * 0.65) + cam.x * 0.08;
        const sy = cy + (s.y * height * 0.65) + cam.y * 0.08;
        const twinkle = s.a * (0.72 + 0.28 * Math.sin(t * 1.4 + i));
        ctx.fillStyle = `rgba(226, 232, 240, ${twinkle.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      const toScreen = (wx: number, wy: number) => ({
        x: cx + (wx + cam.x) * cam.zoom,
        y: cy + (wy + cam.y) * cam.zoom,
      });

      const connectedSet = new Set<number>();
      if (selectedIdx >= 0) {
        connectedSet.add(selectedIdx);
        for (const e of edges) {
          if (e.a === selectedIdx) connectedSet.add(e.b);
          if (e.b === selectedIdx) connectedSet.add(e.a);
        }
      }

      // Draw edges (skip completely off-screen segments for smooth frame rates)
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const na = nodes[e.a];
        const nb = nodes[e.b];
        if (!na || !nb) continue;
        const pa = toScreen(na.x, na.y);
        const pb = toScreen(nb.x, nb.y);
        if (
          (pa.x < -30 && pb.x < -30) ||
          (pa.x > width + 30 && pb.x > width + 30) ||
          (pa.y < -30 && pb.y < -30) ||
          (pa.y > height + 30 && pb.y > height + 30)
        ) {
          continue;
        }

        const isHighlighted = selectedIdx >= 0 && (e.a === selectedIdx || e.b === selectedIdx);

        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        if (isHighlighted) {
          ctx.strokeStyle = "rgba(94, 234, 212, 0.58)";
          ctx.lineWidth = 1.6;
        } else if (selectedIdx >= 0) {
          ctx.strokeStyle = "rgba(148, 163, 184, 0.09)";
          ctx.lineWidth = 0.8;
        } else {
          ctx.strokeStyle = "rgba(148, 163, 184, 0.19)";
          ctx.lineWidth = 0.9;
        }
        ctx.stroke();

        // Animated light pulse along edges connected to selected node
        if (isHighlighted) {
          const from = e.a === selectedIdx ? pa : pb;
          const to = e.a === selectedIdx ? pb : pa;
          const prog = (t * 0.55 + i * 0.23) % 1;
          const px = from.x + (to.x - from.x) * prog;
          const py = from.y + (to.y - from.y) * prog;
          const grad = ctx.createRadialGradient(px, py, 0, px, py, 9);
          grad.addColorStop(0, "rgba(124, 242, 224, 0.95)");
          grad.addColorStop(1, "rgba(94, 234, 212, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(px, py, 9, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Draw memory stars
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const p = toScreen(n.x, n.y);
        if (p.x < -40 || p.x > width + 40 || p.y < -40 || p.y > height + 40) continue;

        const isSelected = i === selectedIdx;
        const isNeighbor = selectedIdx >= 0 && connectedSet.has(i);
        const dim = selectedIdx >= 0 && !isNeighbor;
        const pulse = 1 + 0.08 * Math.sin(t * 2.1 + n.phase);
        const radius = n.r * Math.max(0.85, Math.min(1.5, cam.zoom * 0.9)) * (isSelected ? 1.35 : pulse);

        // Outer glow
        const glowR = radius * (isSelected ? 4.4 : 2.8);
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, glowR);
        grad.addColorStop(0, dim ? "rgba(148,163,184,0.18)" : `${n.color}66`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, glowR, 0, Math.PI * 2);
        ctx.fill();

        // Core star
        ctx.fillStyle = dim ? "rgba(148, 163, 184, 0.35)" : n.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fill();

        // Bright white center
        if (!dim) {
          ctx.fillStyle = "#F8FAFC";
          ctx.beginPath();
          ctx.arc(p.x, p.y, Math.max(1.2, radius * 0.42), 0, Math.PI * 2);
          ctx.fill();
        }

        // Selection ring
        if (isSelected) {
          ctx.strokeStyle = "rgba(94, 234, 212, 0.9)";
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(p.x, p.y, radius + 5.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Compact label for selected / pinned / zoomed-in stars
        if (isSelected || (cam.zoom >= 1.35 && !dim) || (n.item.pinned && !dim && nodes.length <= 40)) {
          const text = (n.item.summary || "").slice(0, 14) + ((n.item.summary || "").length > 14 ? "…" : "");
          ctx.font = `${isSelected ? 600 : 500} 11px system-ui, sans-serif`;
          ctx.textAlign = "center";
          ctx.fillStyle = isSelected ? "#F8FAFC" : "rgba(226, 232, 240, 0.78)";
          ctx.fillText(text, p.x, p.y + radius + 14);
        }
      }

      raf = window.requestAnimationFrame(render);
    };

    raf = window.requestAnimationFrame(render);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [active, nodes, edges, selectedIdx, dust]);

  const pickNodeAt = (clientX: number, clientY: number): MemoryItem | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const cam = cameraRef.current;
    const cx = rect.width * 0.5;
    const cy = rect.height * 0.52;

    let best: MemoryItem | null = null;
    let bestDist = 26;
    for (const n of nodes) {
      const sx = cx + (n.x + cam.x) * cam.zoom;
      const sy = cy + (n.y + cam.y) * cam.zoom;
      const d = Math.hypot(x - sx, y - sy);
      if (d < bestDist) {
        bestDist = d;
        best = n.item;
      }
    }
    return best;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      gestureRef.current.dragging = true;
      gestureRef.current.moved = false;
      gestureRef.current.startX = e.clientX;
      gestureRef.current.startY = e.clientY;
      gestureRef.current.camStartX = cameraRef.current.x;
      gestureRef.current.camStartY = cameraRef.current.y;
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      gestureRef.current.pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      gestureRef.current.pinchZoom = cameraRef.current.zoom;
      gestureRef.current.moved = true;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (gestureRef.current.pinchDist > 8) {
        const scale = dist / gestureRef.current.pinchDist;
        cameraRef.current.zoom = Math.max(0.45, Math.min(3.2, gestureRef.current.pinchZoom * scale));
      }
      gestureRef.current.moved = true;
      return;
    }

    if (gestureRef.current.dragging) {
      const dx = e.clientX - gestureRef.current.startX;
      const dy = e.clientY - gestureRef.current.startY;
      if (Math.hypot(dx, dy) > 6) {
        gestureRef.current.moved = true;
      }
      cameraRef.current.x = gestureRef.current.camStartX + dx / cameraRef.current.zoom;
      cameraRef.current.y = gestureRef.current.camStartY + dy / cameraRef.current.zoom;
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size === 0) {
      const wasTap = !gestureRef.current.moved;
      gestureRef.current.dragging = false;
      if (wasTap) {
        const hit = pickNodeAt(e.clientX, e.clientY);
        onSelect(hit);
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    adjustZoom(factor);
  };

  return (
    <div className="m-starfield-root" ref={stageRef}>
      <canvas
        ref={canvasRef}
        className="m-starfield-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
      />

      {/* Top HUD */}
      <div className="m-starfield-hud-top">
        <div className="m-starfield-title-block">
          <div className="m-starfield-kicker">MEMORY STARFIELD</div>
          <h2 className="m-starfield-title">
            记忆的星海<span style={{ color: "var(--accent)" }}>.</span>
          </h2>
          <div className="m-starfield-stats">
            <span>{nodes.length} 颗记忆星辰</span>
            <span>·</span>
            <span>{edges.length} 条语义连线</span>
          </div>
        </div>

        <div className="m-starfield-actions">
          <div className="m-view-seg" role="tablist" aria-label="记忆视图切换">
            <button role="tab" aria-selected={true} className="m-view-seg-btn active">
              <Sparkles size={13} /> 星海
            </button>
            <button role="tab" aria-selected={false} className="m-view-seg-btn" onClick={onSwitchToList}>
              <List size={13} /> 列表
            </button>
          </div>
          <button
            className="m-starfield-zoom-btn"
            style={{ width: 32, height: 32 }}
            onClick={onRefresh}
            title="刷新"
          >
            <RefreshCw size={14} className={loading ? "spin" : ""} />
          </button>
          <button
            className="btn-primary"
            style={{ padding: "5px 10px", minHeight: 32, fontSize: 12 }}
            onClick={onOpenAdd}
          >
            <Plus size={14} /> 记一条
          </button>
        </div>
      </div>

      {/* Empty Hint */}
      {!loading && nodes.length === 0 && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--ink-muted)",
            pointerEvents: "none",
            gap: 6,
          }}
        >
          <Sparkles size={28} color="var(--accent)" />
          <div>当前筛选下暂无记忆星辰</div>
        </div>
      )}

      {/* Zoom Controls */}
      <div className="m-starfield-zoom">
        <button className="m-starfield-zoom-btn" onClick={() => adjustZoom(1.25)} aria-label="放大">
          <Plus size={15} />
        </button>
        <button className="m-starfield-zoom-btn" onClick={() => adjustZoom(0.8)} aria-label="缩小">
          <Minus size={15} />
        </button>
        <button className="m-starfield-zoom-btn" onClick={resetCamera} aria-label="居中重置">
          <Crosshair size={15} />
        </button>
      </div>

      {/* Selected Memory Detail Sheet */}
      {selected && (
        <div className="m-starfield-sheet">
          <div
            style={{
              padding: "10px 12px",
              borderBottom: "1px solid var(--border-hairline)",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <span style={{ fontWeight: 600, fontSize: 13.5, flex: 1 }}>记忆详情</span>
            <button
              className="btn-ghost"
              style={{ minHeight: 30, padding: "4px 9px", fontSize: 12 }}
              onClick={() => onTogglePin(selected)}
            >
              <Pin size={13} color={selected.pinned ? "var(--accent)" : undefined} />
              {selected.pinned ? "取消置顶" : "置顶"}
            </button>
            <button
              className="btn-danger"
              style={{ minHeight: 30, padding: "4px 8px" }}
              onClick={() => onDelete(selected)}
            >
              <Trash2 size={13} />
            </button>
            <button
              className="btn-ghost"
              style={{ minHeight: 30, padding: "4px 8px" }}
              onClick={() => onSelect(null)}
              aria-label="关闭"
            >
              <X size={14} />
            </button>
          </div>
          <div className="scroll-y" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {selected.category && <span className="badge badge-accent">{selected.category}</span>}
              {selected.kind && <span className="badge">{KIND_LABELS[selected.kind] || selected.kind}</span>}
              {selected.created_at && (
                <span className="badge">{selected.created_at.replace("T", " ").slice(0, 16)}</span>
              )}
            </div>
            <div
              className="memory-detail-text"
              style={{
                background: "var(--bg-paper)",
                border: "1px solid var(--border-hairline)",
                borderRadius: 10,
                padding: 11,
                fontSize: 14,
                fontWeight: 600,
              }}
            >
              {selected.summary}
            </div>
            {selected.verbatim_quote && (
              <div
                className="memory-detail-text"
                style={{
                  background: "var(--bg-panel)",
                  border: "1px solid var(--border-hairline)",
                  borderRadius: 10,
                  padding: 11,
                  whiteSpace: "pre-wrap",
                  fontSize: 12.5,
                  color: "var(--ink-secondary)",
                }}
              >
                {selected.verbatim_quote}
              </div>
            )}
            {Array.isArray(selected.keywords) && selected.keywords.length > 0 && (
              <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                {selected.keywords.map((kw) => (
                  <span key={kw} className="badge badge-accent">
                    #{kw}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
