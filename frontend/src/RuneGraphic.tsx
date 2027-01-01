import { useEffect, useRef, useState } from 'react';
import init, { draw_curve, draw_mesh } from './rune/desk';

let runtime: Promise<unknown> | undefined;
function ready() {
  return runtime ??= init().catch(error => { runtime = undefined; throw error; });
}

// React retains the accessible labels and input handling. Rune draws in logical pixels.
export function RuneGraphic({ values, focus = 0 }: { values?: Float32Array; focus?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const element = canvas.current!;
    const ctx = element.getContext('2d');
    if (!ctx) return;
    let disposed = false;
    let frame = 0;
    const motion = matchMedia('(prefers-reduced-motion: no-preference)');
    const start = performance.now();
    function draw() {
      if (disposed || !ctx) return;
      const w = element.clientWidth;
      const h = element.clientHeight;
      if (!w || !h) return;
      const ratio = Math.min(devicePixelRatio, 3);
      const width = Math.round(w * ratio), height = Math.round(h * ratio);
      if (element.width !== width || element.height !== height) {
        element.width = width;
        element.height = height;
      }
      ctx.setTransform(width / w, 0, 0, height / h, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const elapsed = motion.matches ? (performance.now() - start) / 1000 : 1;
      try {
        if (values) draw_curve(ctx, w, h, values, focus, elapsed);
        else draw_mesh(ctx, w, h);
        setLoaded(true);
        if (values && elapsed < 0.32) frame = requestAnimationFrame(draw);
      } catch {
        setLoaded(false);
      }
    }
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      draw();
    });
    void ready().then(() => {
      if (disposed) return;
      observer.observe(element);
    }).catch(() => { if (!disposed) setLoaded(false); });
    return () => {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [values, focus]);
  return <>
    <canvas className={values ? 'plot-ink' : 'mesh'} ref={canvas}
      data-rune={loaded ? 'ready' : 'fallback'} aria-hidden="true" />
    {values && !loaded && <svg className="plot-backup" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline stroke="var(--accent)" strokeWidth="2" fill="none" vectorEffect="non-scaling-stroke"
        points={Array.from(values, (y,i) => (values.length === 1 ? 50 : i * 100 / (values.length - 1)) + ',' + (1-y) * 100).join(' ')} />
      <ellipse cx={values.length === 1 ? 50 : focus * 100 / (values.length - 1)} cy={(1-values[focus])*100} rx="1.2" ry="2.4" fill="var(--accent)" />
    </svg>}
  </>;
}
