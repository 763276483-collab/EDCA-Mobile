import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Expand, Focus, Minus, Pause, Play, Plus, Shrink, Tags, Waypoints } from "lucide-react";
import { Sky, Star, kinds, tau } from "./constellation";
import { AppearanceContext } from "../appearance";
import { drawOrbits, galaxyTexture } from "./galaxy";
import type { MemoryItem } from "../api/mobileClient";

type Props = {
  sky: Sky;
  visible: Set<string>;
  selected?: string;
  active: boolean;
  immersive: boolean;
  onImmersive: () => void;
  onSelect: (m: MemoryItem | null) => void;
};
type Point = { x: number; y: number };
type Label = Point & { width: number; star: Star };
type ScreenStar = Point & { star: Star; r: number; color: string };
const fresh = { x: 0, y: 0, zoom: 1 };
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const glow = (c: CanvasRenderingContext2D, x: number, y: number, color: string, r: number) => {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color + "ec");
  g.addColorStop(0.22, color + "66");
  g.addColorStop(0.52, color + "1b");
  g.addColorStop(1, color + "00");
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
};
function dot(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, ring = false) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  if (ring) { c.strokeStyle = color; c.stroke(); }
  else { c.fillStyle = color; c.fill(); }
}

function labelNodes(c: CanvasRenderingContext2D, points: ScreenStar[], w: number, h: number, focus: string | null,
                    visible: Set<string>, zoom: number, light: boolean) {
  const labels: Label[] = [];
  const used = new Set<string>();
  const marked: Point[] = [];
  const ordered = focus ? [...points].sort((a, b) =>
    Number(b.star.id === focus) - Number(a.star.id === focus)) : points;
  const limit = clamp(Math.round(w * h / 50000 * Math.sqrt(zoom)), 3, 8);
  c.font = '500 12px "Inter Variable", "Microsoft YaHei UI", sans-serif';
  c.textBaseline = "middle";
  for (const p of ordered) {
    const { item, id } = p.star;
    const { color } = p;
    if (id !== focus && (!visible.has(id) || focus)) continue;
    if (!focus && marked.some(q => Math.hypot(q.x - p.x, q.y - p.y) < Math.min(w, h) * 0.25)) continue;
    const raw = [item.fusion?.topic, ...(item.keywords || []), ...(item.entities || [])]
      .find(t => t && t.trim().length > 1 && t.length <= 24 && !used.has(t.trim()) && !/[\\/\r\n]/.test(t));
    if (!raw) continue;
    const text = raw.length > 12 ? raw.slice(0, 11) + "…" : raw.trim();
    if (used.has(text)) continue;
    const width = Math.ceil(c.measureText(text).width) + 20;
    const dx = p.x >= w / 2 ? 1 : -1, dy = p.y >= h / 2 ? 1 : -1;
    for (const [u, v] of [[dx, dy], [dx, -dy], [-dx, dy], [-dx, -dy]]) {
      const y = Math.round(p.y + v * 29 - 12);
      const x = Math.round(p.x + u * 23 - (u < 0 ? width : 0));
      if (x < 7 || x + width > w - 7 || y < 8 || y + 24 > h - 6) continue;
      if (labels.some(l => Math.abs(l.y - y) < 58 && l.x < x + width + 36 && x < l.x + l.width + 36)) continue;
      if (points.some(q => q !== p && (q.star.rank > 2 || q.star.id === focus) &&
        q.x > x - 8 && q.x < x + width + 8 && q.y > y - 8 && q.y < y + 32)) continue;
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(p.x, p.y);
      c.lineTo(p.x + 16 * u, y + 12);
      c.lineTo(u > 0 ? x : x + width, y + 12);
      c.strokeStyle = color + "af";
      c.stroke();
      dot(c, p.x, p.y, p.r + 3.5, color + "cb", true);
      c.beginPath();
      if (c.roundRect) c.roundRect(x + 0.5, y + 0.5, width, 24, 6);
      else c.rect(x + 0.5, y + 0.5, width, 24);
      c.fillStyle = light ? "#ffffffef" : "#071321ec";
      c.fill();
      c.strokeStyle = color + "66";
      c.stroke();
      c.fillStyle = light ? "#12334d" : "#e9f6ff";
      c.fillText(text, x + 10, y + 12.5);
      labels.push({ x, y, width, star: p.star });
      marked.push(p);
      used.add(text);
      break;
    }
    if (labels.length >= limit) break;
  }
  return labels;
}

export function StarMap({ sky, visible, selected, active, immersive, onImmersive, onSelect }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const fx = useRef<HTMLCanvasElement>(null);
  const hits = useRef<{ points: ScreenStar[]; labels: Label[] }>({ points: [], labels: [] });
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{ start: Point; initial: typeof fresh; span: number; moved: boolean } | null>(null);
  const [bounds, setBounds] = useState({ w: 0, h: 0, dpr: 1 });
  const [cam, setCam] = useState(fresh);
  const [labels, setLabels] = useState(true);
  const [links, setLinks] = useState(true);
  const [paused, setPaused] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [inView, setInView] = useState(!document.hidden);
  const theme = React.useContext(AppearanceContext);
  const light = theme === "light";
  const texture = useMemo(() => active ? galaxyTexture(light) : null, [active, light]);
  const { w, h, dpr } = bounds;
  const focus = selected || null;
  const searching = visible.size < sky.stars.length;
  // A slightly steeper viewing angle fills portrait screens without cropping.
  const stretch = clamp(h / Math.max(w, 1) * 1.24, 0.87, light ? 1.52 : 1.33);
  const fit = Math.max(0.05, Math.min(w / 786, h / (566 * stretch)));
  const s = fit * cam.zoom;

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setBounds({
      w: el.clientWidth, h: el.clientHeight, dpr: Math.min(2, window.devicePixelRatio || 1),
    }));
    ro.observe(el);
    const visibility = () => setInView(!document.hidden);
    document.addEventListener("visibilitychange", visibility);
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const syncMotion = () => setPaused(motion.matches);
    motion.addEventListener("change", syncMotion);
    return () => {
      ro.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      motion.removeEventListener("change", syncMotion);
    };
  }, []);

  function zoomBy(factor: number, x = 0, y = 0) {
    setCam(prev => {
      const zoom = clamp(prev.zoom * factor, 0.5, 5);
      const ratio = zoom / prev.zoom;
      return { zoom, x: x + (prev.x - x) * ratio, y: y + (prev.y - y) * ratio };
    });
  }
  useEffect(() => {
    const el = base.current!;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2);
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  useEffect(() => {
    const star = selected && sky.byId.get(selected);
    if (!star) return;
    setCam(prev => {
      const x = star.x * s + prev.x, y = star.y * s * stretch + prev.y;
      if (Math.abs(x) < w / 2 - 18 && Math.abs(y) < h / 2 - 18) return prev;
      return { ...prev, x: -star.x * s, y: -star.y * s * stretch };
    });
  }, [selected, sky, w, h]); // Keep manual pan/zoom free after the initial selection.

  useLayoutEffect(() => {
    if (!active || !texture || !w || !h) return;
    const c = base.current!.getContext("2d")!;
    const motion = fx.current!.getContext("2d")!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    motion.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    motion.clearRect(0, 0, w, h);
    const ox = w / 2 + cam.x, oy = h / 2 + cam.y;
    c.save();
    c.translate(ox, oy);
    c.scale(s, s * stretch);
    c.globalAlpha = focus || searching ? 0.57 : 0.91;
    c.drawImage(texture, -450, -350, 900, 700);
    if (sky.stars.length) drawOrbits(c, s, light);
    c.restore();

    const family = focus ? (sky.links.get(focus) || []).slice(0, 18) : [];
    const near = new Set(family.flatMap(e => [e.source, e.target]));
    const pulses: Array<{ a: Point; b: Point; mid: Point; color: string }> = [];
    const project = (star: Star) => ({ x: ox + star.x * s, y: oy + star.y * s * stretch });
    if (links) for (const e of new Set([...sky.overview, ...family])) {
      const from = sky.byId.get(e.source), to = sky.byId.get(e.target);
      if (!from || !to) continue;
      const strong = family.includes(e);
      const a = project(from), b = project(to);
      if (Math.max(a.x, b.x) < -30 || Math.min(a.x, b.x) > w + 30 ||
          Math.max(a.y, b.y) < -30 || Math.min(a.y, b.y) > h + 30) continue;
      const mid = { x: (a.x + b.x) / 2 - (b.y - a.y) * 0.09, y: (a.y + b.y) / 2 + (b.x - a.x) * 0.09 };
      const shown = visible.has(from.id) && visible.has(to.id);
      const ink = light ? (e.kind === "fusion" ? "#0c897d" : "#327ab1") : kinds[from.kind].dark;
      c.globalAlpha = strong ? 0.94 : !shown || focus ? 0.048 :
        e.kind === "fusion" ? (light ? 0.37 : 0.62) : (light ? 0.22 : 0.15) + e.weight * 0.12;
      c.lineWidth = strong ? 1.6 : 0.85;
      c.strokeStyle = strong ? (light ? "#126e9a" : "#b4faff") : ink;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.quadraticCurveTo(mid.x, mid.y, b.x, b.y);
      c.stroke();
      if (strong || (!focus && shown && pulses.length < 8)) pulses.push({ a, b, mid, color: ink });
    }
    const points: ScreenStar[] = [];
    const density = Math.min(1, Math.sqrt(420 / Math.max(1, sky.stars.length)));
    const sparks: ScreenStar[] = [];
    for (const star of sky.stars) {
      const { id } = star;
      const color = kinds[star.kind][theme];
      const { x, y } = project(star);
      if (x < -28 || y < -28 || x > w + 28 || y > h + 28) continue;
      const isSelected = id === focus;
      const hit = visible.has(id);
      const bright = isSelected || near.has(id) || (hit && searching);
      c.globalAlpha = bright ? 1 : !hit ? 0.11 : focus ? 0.35 : 0.94;
      const r = Math.max(light ? 1.08 : 0.84, (star.r + (light ? 0.64 : 0) + (isSelected ? 2.3 : bright ? 1 : 0)) *
        clamp(Math.sqrt(s), 0.56, 1.65) * (isSelected ? 1 : density));
      if (hit || isSelected || near.has(id)) {
        const point = { x, y, star, r, color };
        points.push(point);
        if (sparks.length < 26 && (bright || !focus)) sparks.push(point);
        if (light) {
          if (bright || r > 2.1) dot(c, x, y, r + 2.6, color + "21");
          dot(c, x, y, r + 0.65, "#ffffffdd");
        } else if (r > 0.99) glow(c, x, y, color, r * (bright ? 6 : 4.4));
        if (!light && r > 3.6) {
          c.fillStyle = color + "7f";
          c.fillRect(x - r * 3, y - 0.45, r * 6, 0.9);
          c.fillRect(x - 0.45, y - r * 2.3, 0.9, r * 4.6);
        }
      }
      dot(c, x, y, r, color);
      if (!light || bright || r > 2.7) dot(c, x, y, r * (light ? 0.39 : 0.57), "#f8ffff");
      if (isSelected || near.has(id) || (star.item.pinned && hit)) {
        c.lineWidth = isSelected ? 2 : 1;
        dot(c, x, y, r + 4, color, true);
        if (isSelected) dot(c, x, y, r + 8, color + "71", true);
      }
    }
    c.globalAlpha = 1;
    const rendered = labels ? labelNodes(c, points, w, h, focus, visible, cam.zoom, light) : [];
    hits.current = { points, labels: rendered };

    // The full graph stays cached while only a small set of light pulses moves.
    if (paused || !inView || !points.length) return;
    let request = 0, last = -100;
    function animate(t: number) {
      request = requestAnimationFrame(animate);
      if (t - last < 1000 / 24 - 1) return;
      last = t;
      motion.clearRect(0, 0, w, h);
      for (const p of sparks) {
        motion.globalAlpha = (light ? 0.4 : 1) * (0.34 + 0.26 * Math.sin(t / 810 + p.star.phase));
        glow(motion, p.x, p.y, p.color, 6 * p.r);
      }
      pulses.forEach(({ a, b, mid, color }, i) => {
        const f = (t / 3300 + i * 0.38) % 1, g = 1 - f;
        const x = a.x * g * g + mid.x * 2 * g * f + b.x * f * f;
        const y = a.y * g * g + mid.y * 2 * g * f + b.y * f * f;
        motion.globalAlpha = Math.sin(f * Math.PI) * (focus ? 1 : 0.7);
        glow(motion, x, y, color, 6);
        dot(motion, x, y, 1.35, light ? color : "#ffffff");
      });
    }
    request = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(request);
  }, [w, h, dpr, cam, texture, active, stretch, s, sky, visible, focus, paused, inView, labels, links, searching, theme, light]);

  const hitAt = ({ x, y }: Point) => {
    const label = hits.current.labels.find(l => x >= l.x && x <= l.x + l.width && y >= l.y && y <= l.y + 24);
    if (label) return label.star;
    let closest: Star | null = null, dist = 16;
    for (const p of hits.current.points) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < dist) { dist = d; closest = p.star; }
    }
    return closest;
  };
  const pointer = (e: React.PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  // Rebase both after adding a second finger and when returning to one.
  // A pinch must never end in a tap opening a different memory.
  const geometry = () => {
    const [a, b] = Array.from(pointers.current.values());
    if (!b) return { start: a, span: 0 };
    return { start: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const release = (e: React.PointerEvent, cancelled: boolean) => {
    const g = gesture.current;
    if (!pointers.current.delete(e.pointerId)) return;
    if (pointers.current.size) {
      gesture.current = { ...geometry(), initial: cam, moved: true };
    } else {
      gesture.current = null;
      if (!cancelled && g && !g.moved) onSelect(hitAt(pointer(e))?.item || null);
    }
  };
  const size = { width: Math.round(w * dpr), height: Math.round(h * dpr) };
  const control = (title: string, action: () => void, icon: React.ReactNode, pressed?: boolean) =>
    <button type="button" aria-label={title} title={title} aria-pressed={pressed} onClick={action}>{icon}</button>;
  return <>
    <div className="sky-map" ref={box}>
      <canvas ref={base} {...size} aria-label="记忆星图，轻触查看详情，单指移动，双指缩放"
        onPointerDown={e => {
          if (e.button !== 0 || pointers.current.size >= 2) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pointers.current.set(e.pointerId, pointer(e));
          gesture.current = { ...geometry(), initial: cam, moved: pointers.current.size > 1 };
        }}
        onPointerMove={e => {
          const g = gesture.current;
          if (!g || !pointers.current.has(e.pointerId)) return;
          pointers.current.set(e.pointerId, pointer(e));
          const { start, span } = geometry();
          if (Math.hypot(start.x - g.start.x, start.y - g.start.y) > 5) g.moved = true;
          if (!g.moved) return;
          const zoom = clamp(g.initial.zoom * (g.span ? span / g.span : 1), 0.5, 5);
          const ratio = zoom / g.initial.zoom;
          setCam({ zoom, x: start.x - w / 2 + (g.initial.x - g.start.x + w / 2) * ratio,
            y: start.y - h / 2 + (g.initial.y - g.start.y + h / 2) * ratio });
        }}
        onPointerUp={e => release(e, false)}
        onPointerCancel={e => release(e, true)}
        onLostPointerCapture={e => release(e, true)} />
      <canvas ref={fx} {...size} aria-hidden="true" />
    </div>
    <div className="sky-controls" role="group" aria-label="星图控制">
      {control("缩小", () => zoomBy(1 / 1.2), <Minus />)}
      <button className="sky-percent" title="重置视角" onClick={() => setCam(fresh)}>{Math.round(cam.zoom * 100)}%</button>
      {control("放大", () => zoomBy(1.2), <Plus />)}
      {control("重置视角", () => setCam(fresh), <Focus />)}
      <i />
      {control("显示标签", () => setLabels(!labels), <Tags />, labels)}
      {control("显示关联", () => setLinks(!links), <Waypoints />, links)}
      {control(paused ? "继续动效" : "暂停动效", () => setPaused(!paused), paused ? <Play /> : <Pause />)}
      {control(immersive ? "退出全屏星图" : "全屏星图", onImmersive, immersive ? <Shrink /> : <Expand />)}
    </div>
  </>;
}
