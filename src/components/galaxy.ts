import { disk, randomStream, tau } from "./constellation";

// Only the faint, non-interactive dust is procedural. Memory points and links
// are rendered separately, using graph data for their geometry and hit areas.
let cache: { light: boolean; tile: HTMLCanvasElement } | undefined;
export function galaxyTexture(light = false) {
  if (cache?.light === light) return cache.tile;
  const tile = document.createElement("canvas");
  tile.width = 1080;
  tile.height = 840;
  const c = tile.getContext("2d")!;
  c.translate(540, 420);
  c.scale(1.2, 1.2);
  c.globalCompositeOperation = light ? "source-over" : "lighter";
  const rand = randomStream("edca-milky-way");
  const noise = () => (rand() + rand() + rand() + rand() - 2);
  const plume = (x: number, y: number, r: number, color: string, alpha: number) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(0.46, color + "67");
    g.addColorStop(1, color + "00");
    c.globalAlpha = alpha;
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
  };

  c.save();
  c.rotate(-0.28);
  c.scale(1, 0.64);
  plume(0, 0, 420, light ? "#bfdffd" : "#194483", 0.42);
  plume(-112, 0, 260, light ? "#aea4f6" : "#533bae", 0.26);
  plume(141, -5, 254, light ? "#69dce8" : "#136f94", 0.3);
  c.restore();
  const colors = light ? ["#27becd", "#5b92ee", "#9082e5", "#389bda"]
    : ["#5bcafa", "#768bff", "#9978fd", "#468eff"];
  for (let arm = 0; arm < 4; arm++) {
    const bright = arm % 2 === 0;
    const armColor = colors[arm];
    const offset = arm * tau / 4 + 1.32;
    for (let j = 0; j < 195; j++) {
      const r = 0.09 + rand() * 1.00;
      const angle = offset - r * 5.12 + 0.13 * Math.sin(r * 16 + arm) + noise() * 0.16;
      const p = disk(r, angle);
      plume(p.x, p.y, 8 + rand() * 46, armColor, (bright ? 0.11 : 0.053) * (1 - r * 0.71) * Math.min(1, r * 4.3));
    }
    for (let j = 0; j < 7600; j++) {
      const r = 0.056 + rand() * 1.08;
      const angle = offset - r * 5.12 + 0.13 * Math.sin(r * 16 + arm) + noise() * (j % 4 ? 0.32 : 1.4);
      const p = disk(r, angle);
      const size = 0.46 + rand() ** 5 * 1.5;
      c.fillStyle = light ? j % 4 ? "#ffffff" : "#578ecc" : j % 3 ? armColor : "#dfedff";
      c.globalAlpha = (bright ? 0.64 : 0.39) * (1 - r * 0.68) * Math.min(1, r * 4.1) * (0.2 + rand() * 0.8);
      c.fillRect(p.x + noise() * 12, p.y + noise() * 12, size, size);
    }
  }
  c.rotate(-0.28);
  c.scale(1, 0.64);
  plume(0, 0, 124, light ? "#f3fbff" : "#66bcff", light ? 0.42 : 0.26);
  plume(0, 0, 56, light ? "#fffffa" : "#8bd2ff", light ? 0.86 : 0.35);
  plume(0, 0, 22, light ? "#fffdf6" : "#d8eeff", 0.63);
  cache = { light, tile };
  return tile;
}

export function drawOrbits(c: CanvasRenderingContext2D, scale: number, light = false) {
  c.save();
  c.rotate(-0.28);
  c.lineWidth = 0.8 / scale;
  c.strokeStyle = light ? "#2679b653" : "#80caff32";
  c.setLineDash([2 / scale, 6 / scale]);
  c.beginPath();
  c.ellipse(0, 0, 365, 244, 0, 0, tau);
  c.stroke();
  c.setLineDash([]);
  c.strokeStyle = light ? "#2679b62b" : "#7bcafa1e";
  c.beginPath();
  c.ellipse(0, 0, 386, 259, 0, 0, tau);
  c.stroke();
  for (let i = 0; i < 180; i++) {
    const a = tau * i / 180;
    const l = i % 15 ? 3 : 8;
    c.strokeStyle = light ? i % 15 ? "#3678a837" : "#2872a799" : i % 15 ? "#8ebff12e" : "#9fccf572";
    c.beginPath();
    c.moveTo(386 * Math.cos(a), 259 * Math.sin(a));
    c.lineTo((386 + l) * Math.cos(a), (259 + l) * Math.sin(a));
    c.stroke();
    if (i % 30 === 0) {
      c.fillStyle = light ? "#49a2c4" : "#a5dcff";
      c.beginPath();
      c.arc(365 * Math.cos(a), 244 * Math.sin(a), 1.5 / scale, 0, tau);
      c.fill();
    }
  }
  c.restore();
}
