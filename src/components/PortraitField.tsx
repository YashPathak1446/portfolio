'use client';

import { useEffect, useRef } from 'react';

// Point cloud from scripts/generate-portrait-points.py (format v3): flat [x, y, z, sd, ad, sl, al]
// ints. x/y 0..1000 in the bust's box; z (nearer), dot size and opacity 0..63. Size/opacity come
// in a dark-theme and a light-theme pair, because luminance shading inverts on a light background.
type PointFile = { v: number; aspect: number; rows: number; lift: number; points: number[] };

type Shade = 'dark' | 'light';
type Pair = { s: Float32Array; a: Float32Array };

type Cloud = {
  n: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  shades: Record<Shade, Pair>;
  s: Float32Array; // active theme's dot size
  a: Float32Array; // active theme's dot opacity
  ox: Float32Array; // eased cursor offset, px
  oy: Float32Array;
  aspect: number;
  rows: number;
  lift: number; // scan-line spacings the nearest surface rises by
};

const SRC = '/data/portrait-points.json';
const STRIDE = 7;
const Q = 63;
const SWAY = (15 * Math.PI) / 180; // ±15° about the vertical axis
const SWAY_PERIOD = 16000; // ms per full sway
const STATIC_ANGLE = (-7 * Math.PI) / 180; // reduced motion: a still three-quarter turn
const DEPTH = 0.45; // depth range as a fraction of figure width
const FILL_W = 0.92; // share of the column width the bust may use (sway needs a little room)
const FILL_H = 0.96;
const TOP = 0.02; // gap above the bust, fraction of canvas height
const WAVE_ROWS = 0.28; // wave amplitude in scan-line spacings
const WAVE_PERIOD = 6500;
const PUSH_RADIUS = 80; // px
const PUSH_STRENGTH = 18; // px at the cursor
const EASE = 0.12; // per-frame ease toward the push target
const FRAME_MS = 1000 / 60 - 1; // cap at ~60fps on high-refresh screens
const SMALL_SCREEN = 640; // below this canvas width, draw every other dot
const BINS = 8; // opacity buckets, one fill per bucket per frame

function toCloud(file: PointFile, thin: boolean, shade: Shade): Cloud {
  const step = thin ? 2 : 1;
  const total = file.points.length / STRIDE;
  const n = Math.ceil(total / step);
  const pair = (): Pair => ({ s: new Float32Array(n), a: new Float32Array(n) });
  const shades = { dark: pair(), light: pair() };
  const c: Cloud = {
    n,
    x: new Float32Array(n),
    y: new Float32Array(n),
    z: new Float32Array(n),
    shades,
    s: shades[shade].s,
    a: shades[shade].a,
    ox: new Float32Array(n),
    oy: new Float32Array(n),
    aspect: file.aspect,
    rows: file.rows,
    lift: file.lift,
  };
  // points are ordered along each scan line, so skipping alternate dots keeps every line
  for (let i = 0, j = 0; i < total; i += step, j++) {
    const k = i * STRIDE;
    c.x[j] = file.points[k] / 1000;
    c.y[j] = file.points[k + 1] / 1000;
    c.z[j] = file.points[k + 2] / Q;
    shades.dark.s[j] = file.points[k + 3] / Q;
    shades.dark.a[j] = file.points[k + 4] / Q;
    shades.light.s[j] = file.points[k + 5] / Q;
    shades.light.a[j] = file.points[k + 6] / Q;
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
    let minAlpha = 0.2;
    let shade: Shade = 'light';
    const pointer = { x: 0, y: 0, active: false };
    const bins: Path2D[] = [];

    function readTheme() {
      const css = getComputedStyle(document.documentElement);
      color = css.getPropertyValue('--signal').trim() || color;
      const m = parseFloat(css.getPropertyValue('--portrait-min'));
      if (Number.isFinite(m)) minAlpha = m;
      shade = css.getPropertyValue('--portrait-shade').trim() === 'dark' ? 'dark' : 'light';
      if (cloud) {
        cloud.s = cloud.shades[shade].s;
        cloud.a = cloud.shades[shade].a;
      }
    }

    function resize() {
      const rect = cv.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const wasThin = cloud ? cloud.n < (file?.points.length ?? 0) / STRIDE : null;
      w = rect.width;
      h = rect.height;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const thin = w < SMALL_SCREEN;
      if (file && thin !== wasThin) cloud = toCloud(file, thin, shade);
    }

    function draw(t: number) {
      ctx.clearRect(0, 0, w, h);
      if (!cloud) return;
      const c = cloud;

      // fill the column width, pinned to the top; the lifted rows need headroom above the bust
      const liftShare = c.lift / c.rows;
      const figH = Math.min((h * FILL_H) / (1 + liftShare), (w * FILL_W) / c.aspect);
      const figW = figH * c.aspect;
      const rowPx = figH / c.rows;
      const dotPx = rowPx / 2.4;
      const cx = w / 2;
      const cy = h * TOP + c.lift * rowPx + figH / 2;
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

        let Y = (c.y[i] - 0.5) * figH - c.lift * rowPx * c.z[i];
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

        const r = Math.max(0.6, dotPx * (0.16 + 0.5 * c.s[i]) * p);
        const bin = Math.min(BINS - 1, Math.floor(c.a[i] * BINS));
        bins[bin].moveTo(sx + r, sy);
        bins[bin].arc(sx, sy, r, 0, Math.PI * 2);
      }

      ctx.fillStyle = color;
      for (let i = 0; i < BINS; i++) {
        const a = (i + 0.5) / BINS;
        ctx.globalAlpha = minAlpha + (1 - minAlpha) * a;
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
        if (cancelled || data.v !== 3 || !Array.isArray(data.points)) return;
        file = data;
        cloud = toCloud(data, w < SMALL_SCREEN, shade);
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
