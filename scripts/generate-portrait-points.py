"""
generate-portrait-points: turn a photo of a person into a shaded scan-line point
cloud for the hero canvas (src/components/PortraitField.tsx).

One-time setup (keep the venv and source photos OUTSIDE the repo):

    py install 3.12
    py -V:3.12 -m venv ../portfolio-tools/.venv
    ../portfolio-tools/.venv/Scripts/python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
    ../portfolio-tools/.venv/Scripts/python -m pip install transformers "rembg[cpu]" numpy pillow

First run downloads two models to your user cache (~280 MB):
rembg's u2net_human_seg and depth-anything/Depth-Anything-V2-Small-hf.

Usage:

    ../portfolio-tools/.venv/Scripts/python scripts/generate-portrait-points.py PHOTO \
        --count 4000 --keep 0.5 --lift 6 --out public/data/portrait-points.json [--preview preview.png]

Output JSON (integers only, to stay small):
    { "v": 2, "aspect": w/h, "rows": R, "lift": L, "points": [x, y, z, s, a, ...] }
    x, y  0..1000  position in the bust's bounding box (y down)
    z     0..63    depth, 63 = nearest the viewer
    s     0..63    dot size (shading: light, depth, facing, feature edges)
    a     0..63    dot opacity (same inputs, faded toward the silhouette)
    lift           scan-line spacings the nearest surface rises by
Points are grouped by scan line, top to bottom, left to right.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps
from scipy import ndimage  # installed with rembg

WORK_EDGE = 1024          # long edge for segmentation + depth
ROW_GAP = 2.4             # scan lines sit this many dot-spacings apart
Q = 63                    # quantisation for z / s / a (6 bits compresses well)
EDGE_FADE = 0.035         # silhouette fade width, as a fraction of bust width
SIDE_PAD = 0.03           # horizontal padding around the bust, fraction of width
THEMES = {                # --paper, --signal and --portrait-min in globals.css
    "dark": ("#0e1116", (93, 202, 165), 0.12),
    "light": ("#f7f8fa", (29, 110, 90), 0.24),
}


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("photo", type=Path, help="source photo (keep it outside the repo)")
    p.add_argument("--out", type=Path, required=True, help="output JSON path")
    p.add_argument("--count", type=int, default=4000, help="target number of dots")
    p.add_argument("--keep", type=float, default=0.5,
                   help="fraction of the figure's height to keep from the top (0.5 = head to mid-chest)")
    p.add_argument("--lift", type=float, default=6.0,
                   help="scan-line spacings the nearest surface rises by (2.5 was the original)")
    p.add_argument("--depth", choices=["model", "luminance"], default="model")
    p.add_argument("--preview", type=Path, help="write a dark/light preview PNG here")
    p.add_argument("--seed", type=int, default=7)
    return p.parse_args()


def fit(img: Image.Image, edge: int) -> Image.Image:
    scale = edge / max(img.size)
    if scale >= 1:
        return img
    return img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)


def largest_component(mask: np.ndarray) -> np.ndarray:
    labels, n = ndimage.label(mask)
    if n <= 1:
        return mask
    sizes = ndimage.sum(mask, labels, range(1, n + 1))
    return labels == (int(np.argmax(sizes)) + 1)


def person_mask(img: Image.Image, session) -> np.ndarray:
    from rembg import remove

    alpha = np.asarray(remove(img, session=session, only_mask=True), dtype=np.float32) / 255
    mask = ndimage.binary_fill_holes(largest_component(alpha > 0.5))
    if mask.sum() < 500:
        sys.exit("error: no person found in the photo")
    return mask


def box_around(mask: np.ndarray, scale: float, pad: float, limit: tuple[int, int]) -> tuple[int, int, int, int]:
    ys, xs = np.nonzero(mask)
    p = pad * max(np.ptp(xs), np.ptp(ys)) * scale
    return (max(0, round(xs.min() * scale - p)), max(0, round(ys.min() * scale - p)),
            min(limit[0], round(xs.max() * scale + p)), min(limit[1], round(ys.max() * scale + p)))


def crop_to_bust(photo: Image.Image, session, keep: float) -> tuple[Image.Image, np.ndarray]:
    """Find the figure at low res, keep the top `keep` of it, then segment that bust at full detail."""
    small = fit(photo, WORK_EDGE)
    m = person_mask(small, session)
    ys = np.nonzero(m.any(axis=1))[0]
    cut = round(ys.min() + (ys.max() - ys.min()) * keep)
    m[cut:] = False
    s = photo.width / small.width
    x0, y0, x1, _ = box_around(m, s, 0.04, photo.size)
    crop = fit(photo.crop((x0, y0, x1, round(cut * s))), WORK_EDGE)  # no padding below the cut
    mask = person_mask(crop, session)

    # trim the sides and top to the bust itself
    ys = np.nonzero(mask.any(axis=1))[0]
    xs = np.nonzero(mask.any(axis=0))[0]
    pad = round(SIDE_PAD * np.ptp(xs))
    bx0, bx1 = max(0, xs.min() - pad), min(mask.shape[1], xs.max() + pad + 1)
    by0 = max(0, ys.min() - pad)
    return crop.crop((bx0, by0, bx1, crop.height)), mask[by0:, bx0:bx1]


def depth_map(img: Image.Image, mode: str) -> np.ndarray:
    if mode == "model":
        try:
            from transformers import pipeline

            est = pipeline("depth-estimation", model="depth-anything/Depth-Anything-V2-Small-hf", device="cpu")
            d = est(img)["predicted_depth"].squeeze().numpy()
            return np.asarray(Image.fromarray(d.astype(np.float32)).resize(img.size, Image.BICUBIC))
        except Exception as exc:  # heavy optional dependency; fall back rather than fail
            print(f"depth model unavailable ({exc}); using luminance", file=sys.stderr)
    return np.asarray(ImageOps.grayscale(img).filter(ImageFilter.GaussianBlur(6)), dtype=np.float32)


def normalise(values: np.ndarray, mask: np.ndarray, lo_pct: float = 2, hi_pct: float = 98) -> np.ndarray:
    lo, hi = np.percentile(values[mask], [lo_pct, hi_pct])
    return np.clip((values - lo) / max(hi - lo, 1e-6), 0, 1)


def shading(img: Image.Image, mask: np.ndarray, depth: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Per-pixel dot size and opacity, both 0..1."""
    width = mask.shape[1]
    raw = normalise(ndimage.gaussian_filter(np.asarray(ImageOps.grayscale(img), dtype=np.float32), 1.5), mask)
    # half global, half local contrast, so face and hair highlights register next to a bright sweater
    local = np.clip(0.5 + 2.5 * (raw - ndimage.gaussian_filter(raw, 0.06 * width)), 0, 1)
    lum = 0.5 * raw + 0.5 * local

    # surface facing from the depth gradient, scaled per photo
    gy, gx = np.gradient(ndimage.gaussian_filter(depth, 3))
    slope = np.hypot(gx, gy)
    face = 1 / np.sqrt(1 + (slope / max(float(np.percentile(slope[mask], 70)), 1e-6)) ** 2)

    # luminance edges: hairline, jaw, glasses frames, collar
    ly, lx = np.gradient(ndimage.gaussian_filter(lum, 1.2))
    edges = np.clip(np.hypot(lx, ly) / max(float(np.percentile(np.hypot(lx, ly)[mask], 92)), 1e-6), 0, 1)

    # soft fade over the last few percent of the silhouette instead of a hard cutoff
    dist = ndimage.distance_transform_edt(mask)
    fade = np.clip(dist / (EDGE_FADE * width), 0, 1)
    fade = fade * fade * (3 - 2 * fade)

    tone = 0.5 * lum + 0.25 * depth + 0.25 * face
    size = np.clip(0.3 + 0.55 * tone + 0.3 * edges, 0, 1) * np.sqrt(fade)
    alpha = np.clip(0.1 + 0.75 * tone + 0.35 * edges, 0, 1) * fade
    return size, alpha


def sample(mask, depth, size, alpha, spacing: float, rng) -> list[tuple[float, ...]]:
    h, w = mask.shape
    pts = []
    for row_y in np.arange(spacing * ROW_GAP / 2, h, spacing * ROW_GAP):
        y = int(row_y)
        for col_x in np.arange(spacing / 2, w, spacing):
            x = int(col_x)
            if not mask[y, x] or alpha[y, x] < 0.02:
                continue
            # thin dots in shadow and toward the edge so density follows the shading too
            if rng.random() > 0.35 + 0.65 * alpha[y, x]:
                continue
            pts.append((col_x / w, row_y / h, float(depth[y, x]), float(size[y, x]), float(alpha[y, x])))
    return pts


def sample_to_count(mask, depth, size, alpha, target: int, seed: int):
    lo, hi = 0.5, 60.0
    best = []
    for _ in range(30):
        mid = (lo + hi) / 2
        best = sample(mask, depth, size, alpha, mid, np.random.default_rng(seed))
        if abs(len(best) - target) <= target * 0.02:
            break
        lo, hi = (mid, hi) if len(best) > target else (lo, mid)
    return best


def render_preview(pts, aspect: float, rows: int, lift: float, path: Path) -> None:
    """Front-on frame (the centre of the sway), drawn with PortraitField's size/opacity mapping."""
    H, SS = 720, 3
    W = round(H * aspect * 1.08)
    row_px = 0.84 * H / max(rows, 1)
    dot_px = row_px / ROW_GAP
    panels = []
    for paper, accent, min_a in THEMES.values():
        im = Image.new("RGB", (W * SS, H * SS), paper)
        dr = ImageDraw.Draw(im, "RGBA")
        for x, y, z, s, a in pts:
            px = (0.04 + 0.92 * x) * W * SS
            py = ((0.12 + 0.84 * y) * H - lift * row_px * z) * SS
            r = max(0.5, dot_px * (0.12 + 0.4 * s)) * SS
            dr.ellipse((px - r, py - r, px + r, py + r), fill=(*accent, round(255 * (min_a + (1 - min_a) * a))))
        panels.append(im.resize((W, H), Image.LANCZOS))
    sheet = Image.new("RGB", (W * len(panels), H))
    for i, panel in enumerate(panels):
        sheet.paste(panel, (W * i, 0))
    sheet.save(path)


def main() -> None:
    args = parse_args()
    if not args.photo.is_file():
        sys.exit(f"error: {args.photo} not found")
    if not 0.2 <= args.keep <= 1.0:
        sys.exit("error: --keep must be between 0.2 and 1.0")
    if not 0 <= args.lift <= 20:
        sys.exit("error: --lift must be between 0 and 20")

    from rembg import new_session

    photo = ImageOps.exif_transpose(Image.open(args.photo)).convert("RGB")
    crop, mask = crop_to_bust(photo, new_session("u2net_human_seg"), args.keep)

    depth = normalise(depth_map(crop, args.depth), mask)
    size, alpha = shading(crop, mask, depth)
    pts = sample_to_count(mask, depth, size, alpha, args.count, args.seed)

    aspect = crop.width / crop.height
    rows = len({p[1] for p in pts})
    flat = [v for x, y, z, s, a in pts
            for v in (round(x * 1000), round(y * 1000), round(z * Q), round(s * Q), round(a * Q))]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({"v": 2, "aspect": round(aspect, 4), "rows": rows, "lift": args.lift,
                                    "points": flat}, separators=(",", ":")))
    print(f"{len(pts)} points, {rows} rows, {args.out.stat().st_size / 1024:.1f} KB -> {args.out}")

    if args.preview:
        render_preview([(x, y, z, s, a) for x, y, z, s, a in pts], aspect, rows, args.lift, args.preview)
        print(f"preview -> {args.preview}")


if __name__ == "__main__":
    main()
