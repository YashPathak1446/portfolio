'use client';

import { useEffect, useRef } from 'react';

// Point cloud from scripts/generate-portrait-points.py: flat [x, y, z, b] ints,
// x/y 0..1000 in the figure's box, z/b 0..255 (z = nearer, b = facing the viewer).
type PointFile = { v: number; aspect: number; rows: number; points: number[] };

type Cloud = {
  n: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  b: Float32Array;
  ox: Float32Array; // eased cursor offset, px
  oy: Float32Array;
  aspect: number;
  rows: number;
};

const SRC = '/data/portrait-points.json';
const SWAY = (15 * Math.PI) / 180; // ±15° about the vertical axis
const SWAY_PERIOD = 16000; // ms per full sway
const STATIC_ANGLE = (-7 * Math.PI) / 180; // reduced motion: a still three-quarter turn
const DEPTH = 0.45; // depth range as a fraction of figure width
const LIFT_ROWS = 2.5; // matches the generator preview
const WAVE_ROWS = 0.28; // wave amplitude in scan-line spacings
const WAVE_PERIOD = 6500;
const PUSH_RADIUS = 80; // px
const PUSH_STRENGTH = 18; // px at the cursor
const EASE = 0.12; // per-frame ease toward the push target
const FRAME_MS = 1000 / 60 - 1; // cap at ~60fps on high-refresh screens
const SMALL_SCREEN = 640; // below this canvas width, draw every other dot
const BINS = 6; // alpha buckets, one fill per bucket per frame

function toCloud(file: PointFile, thin: boolean): Cloud {
  const step = thin ? 2 : 1;
  const total = file.points.length / 4;
  const n = Math.ceil(total / step);
  const c: Cloud = {
    n,
    x: new Float32Array(n),
    y: new Float32Array(n),
    z: new Float32Array(n),
    b: new Float32Array(n),
    ox: new Float32Array(n),
    oy: new Float32Array(n),
    aspect: file.aspect,
    rows: file.rows,
  };
  // points are ordered along each scan line, so skipping alternate dots keeps every line
  for (let i = 0, j = 0; i < total; i += step, j++) {
    const k = i * 4;
    c.x[j] = file.points[k] / 1000;
    c.y[j] = file.points[k + 1] / 1000;
    c.z[j] = file.points[k + 2] / 255;
    c.b[j] = file.points[k + 3] / 255;
  }
  return c;
}

export default function PortraitField() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const c2d = canvas?.getContext('2d');
    if (!canvas || !c2d) return;
    const cv: HTMLCanvasElement = canvas;
    const ctx: CanvasRenderingContext2D = c2d;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const schemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
    let reduced = motionQuery.matches;

    let file: PointFile | null = null;
    let cloud: Cloud | null = null;
    let w = 0;
    let h = 0;
    let raf = 0;
    let onScreen = true;
    let elapsed = 0; // animation time, frozen while paused so nothing jumps on resume
    let last = 0;
    let color = '#1d6e5a';
    const pointer = { x: 0, y: 0, active: false };
    const bins: Path2D[] = [];

    function readTheme() {
      color = getComputedStyle(document.documentElement).getPropertyValue('--signal').trim() || color;
    }

    function resize() {
      const rect = cv.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const wasThin = cloud ? cloud.n < (file?.points.length ?? 0) / 4 : null;
      w = rect.width;
      h = rect.height;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const thin = w < SMALL_SCREEN;
      if (file && thin !== wasThin) cloud = toCloud(file, thin);
    }

    function draw(t: number) {
      ctx.clearRect(0, 0, w, h);
      if (!cloud) return;
      const c = cloud;

      // fit the figure, leaving room for the sway to swing the shoulders
      const figH = Math.min(h * 0.9, (w * 0.94) / c.aspect);
      const figW = figH * c.aspect;
      const cx = w / 2;
      const cy = h / 2;
      const rowPx = figH / c.rows;
      const dotPx = rowPx / 2.4;
      const depth = figW * DEPTH;
      const cam = figW * 3; // perspective distance

      const angle = reduced ? STATIC_ANGLE : SWAY * Math.sin((t / SWAY_PERIOD) * Math.PI * 2);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const wavePhase = (t / WAVE_PERIOD) * Math.PI * 2;
      const wave = reduced ? 0 : rowPx * WAVE_ROWS;
      const push = pointer.active && !reduced;

      for (let i = 0; i < BINS; i++) bins[i] = new Path2D();

      for (let i = 0; i < c.n; i++) {
        const X = (c.x[i] - 0.5) * figW;
        const Z = (c.z[i] - 0.5) * depth;
        const rx = X * cos + Z * sin;
        const rz = -X * sin + Z * cos;
        const p = cam / (cam - rz);

        let Y = (c.y[i] - 0.5) * figH - LIFT_ROWS * rowPx * c.z[i];
        Y += wave * Math.sin(c.x[i] * 9 - wavePhase + c.y[i] * 4);

        let sx = cx + rx * p;
        let sy = cy + Y * p;

        let tx = 0;
        let ty = 0;
        if (push) {
          const dx = sx - pointer.x;
          const dy = sy - pointer.y;
          const d = Math.hypot(dx, dy);
          if (d < PUSH_RADIUS && d > 0.001) {
            const f = (1 - d / PUSH_RADIUS) ** 2 * PUSH_STRENGTH;
            tx = (dx / d) * f;
            ty = (dy / d) * f;
          }
        }
        c.ox[i] += (tx - c.ox[i]) * EASE;
        c.oy[i] += (ty - c.oy[i]) * EASE;
        sx += c.ox[i];
        sy += c.oy[i];

        const b = c.b[i];
        const r = Math.max(0.55, dotPx * (0.16 + 0.26 * b) * p);
        const bin = Math.min(BINS - 1, Math.floor(b * BINS));
        bins[bin].moveTo(sx + r, sy);
        bins[bin].arc(sx, sy, r, 0, Math.PI * 2);
      }

      ctx.fillStyle = color;
      for (let i = 0; i < BINS; i++) {
        const b = (i + 0.5) / BINS;
        ctx.globalAlpha = 0.14 + 0.86 * b ** 1.5;
        ctx.fill(bins[i]);
      }
      ctx.globalAlpha = 1;
    }

    function frame(now: number) {
      raf = requestAnimationFrame(frame);
      const dt = now - last;
      if (dt < FRAME_MS) return;
      // clamp so a long gap between frames can't fast-forward the sway
      elapsed += Math.min(dt, 50);
      last = now;
      draw(elapsed);
    }

    function running() {
      return !reduced && onScreen && !document.hidden && cloud !== null;
    }

    function sync() {
      if (running()) {
        if (!raf) {
          last = performance.now();
          raf = requestAnimationFrame(frame);
        }
      } else {
        cancelAnimationFrame(raf);
        raf = 0;
        draw(elapsed);
      }
    }

    function onMove(e: PointerEvent) {
      const rect = cv.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.active = true;
    }
    function onLeave() {
      pointer.active = false;
    }
    function onTheme() {
      readTheme();
      if (!raf) draw(elapsed);
    }
    function onMotion() {
      reduced = motionQuery.matches;
      sync();
    }

    const ro = new ResizeObserver(() => {
      resize();
      if (!raf) draw(elapsed);
    });
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting;
      sync();
    });
    const mo = new MutationObserver(onTheme);

    let cancelled = false;
    fetch(SRC)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<PointFile>;
      })
      .then((data) => {
        if (cancelled || data.v !== 1 || !Array.isArray(data.points)) return;
        file = data;
        cloud = toCloud(data, w < SMALL_SCREEN);
        sync();
      })
      .catch(() => {
        // decorative only: without the points the hero just shows its text
      });

    readTheme();
    resize();
    ro.observe(cv);
    io.observe(cv);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    schemeQuery.addEventListener('change', onTheme);
    motionQuery.addEventListener('change', onMotion);
    document.addEventListener('visibilitychange', sync);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerleave', onLeave);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      mo.disconnect();
      schemeQuery.removeEventListener('change', onTheme);
      motionQuery.removeEventListener('change', onMotion);
      document.removeEventListener('visibilitychange', sync);
      cv.removeEventListener('pointermove', onMove);
      cv.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return (
    <div className="portrait-field" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
