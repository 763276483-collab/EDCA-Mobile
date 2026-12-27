import { useEffect, useRef, useState } from "react";
import { binary } from "./data";
export async function engine() {
  const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  lib.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
    import.meta.url,
  ).href;
  return lib;
}
export function Paper({
  id,
  page,
  ready,
}: {
  id: string;
  page: number;
  ready: (s: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [error, set] = useState("");
  useEffect(() => {
    let dead = false,
      task: any;
    let resize: ResizeObserver | undefined;
    async function draw() {
      const lib = await engine(),
        data = await binary(id);
      if (dead) return;
      task = lib.getDocument({ data, isEvalSupported: false });
      const doc = await task.promise,
        p = await doc.getPage(page);
      if (dead) return;
      const el = root.current!,
        scale =
          Math.max(300, el.clientWidth) / p.getViewport({ scale: 1 }).width;
      const viewport = p.getViewport({ scale });
      const c = document.createElement("canvas"),
        layer = document.createElement("div");
      c.width = viewport.width * 2;
      c.height = viewport.height * 2;
      layer.className = "studyText";
      layer.style.setProperty("--scale-factor", String(scale));
      layer.style.width = viewport.width + "px";
      layer.style.height = viewport.height + "px";
      el.replaceChildren(c, layer);
      resize = new ResizeObserver(() => {
        layer.style.transform =
          "scale(" + el.clientWidth / viewport.width + ")";
      });
      resize.observe(el);
      const src = await p.getTextContent();
      await Promise.all([
        p.render({
          canvasContext: c.getContext("2d")!,
          viewport,
          transform: [2, 0, 0, 2, 0, 0],
        }).promise,
        new lib.TextLayer({
          container: layer,
          textContentSource: src,
          viewport,
        }).render(),
      ]);
      if (!dead)
        ready(src.items.map((i: any) => ("str" in i ? i.str : "")).join(" "));
    }
    draw().catch((e) => {
      if (!dead) set(String(e));
    });
    return () => {
      dead = true;
      resize?.disconnect();
      task?.destroy();
    };
  }, [id, page]);
  return (
    <>
      {error}
      <div className="studyPaper" ref={root} />
    </>
  );
}
