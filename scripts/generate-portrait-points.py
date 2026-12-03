"""
generate-portrait-points: turn a photo of a person into a scan-line point cloud
for the hero canvas (src/components/PortraitField.tsx).

One-time setup (keep the venv and source photos OUTSIDE the repo):

    py install 3.12
    py -V:3.12 -m venv ../portfolio-tools/.venv
    ../portfolio-tools/.venv/Scripts/python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
    ../portfolio-tools/.venv/Scripts/python -m pip install transformers "rembg[cpu]" numpy pillow

First run downloads two models to your user cache (~280 MB):
rembg's u2net_human_seg and depth-anything/Depth-Anything-V2-Small-hf.

Usage:

    ../portfolio-tools/.venv/Scripts/python scripts/generate-portrait-points.py PHOTO \
        --count 4000 --out public/data/portrait-points.json [--preview preview.png]

Output JSON (integers only, to stay small):
    { "v": 1, "aspect": w/h, "rows": R, "points": [x, y, z, b, x, y, z, b, ...] }
    x, y  0..1000  position in the figure's bounding box (y down)
    z     0..255   depth, 255 = nearest the viewer
    b     0..255   brightness, highest where the surface faces the viewer
Points are grouped by scan line, top to bottom, left to right.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

WORK_EDGE = 1024          # long edge for segmentation + depth
ROW_GAP = 2.4             # scan lines sit this many dot-spacings apart
LIFT_ROWS = 2.5           # nearest surface lifts its scan line this many line-spacings
EDGE_BAND = 3             # px of silhouette that is always kept
THEMES = {                # mirrors --paper / --ink in globals.css
    "light": ("#f7f8fa", (20, 24, 31)),
    "dark": ("#0e1116", (238, 241, 245)),
}


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("photo", type=Path, help="source photo (keep it outside the repo)")
    p.add_argument("--out", type=Path, required=True, help="output JSON path")
    p.add_argument("--count", type=int, default=4000, help="target number of dots")
    p.add_argument("--keep", type=float, default=1.0,
                   help="fraction of the figure's height to keep from the top (0.6 = head to waist)")
    p.add_argument("--depth", choices=["model", "luminance"], default="model")
    p.add_argument("--preview", type=Path, help="write a light/dark preview PNG here")
    p.add_argument("--seed", type=int, default=7)
    return p.parse_args()


def fit(img: Image.Image, edge: int) -> Image.Image:
    scale = edge / max(img.size)
    if scale >= 1:
        return img
    return img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)


def largest_component(mask: np.ndarray) -> np.ndarray:
    from scipy import ndimage  # installed with rembg

    labels, n = ndimage.label(mask)
    if n <= 1:
        return mask
    sizes = ndimage.sum(mask, labels, range(1, n + 1))
    return labels == (int(np.argmax(sizes)) + 1)


def person_mask(img: Image.Image, session) -> np.ndarray:
    from rembg import remove

    alpha = np.asarray(remove(img, session=session, only_mask=True), dtype=np.float32) / 255
    mask = largest_component(alpha > 0.5)
    if mask.sum() < 500:
        sys.exit("error: no person found in the photo")
    return mask


def crop_to_figure(photo: Image.Image, session) -> tuple[Image.Image, np.ndarray]:
    """Segment once at low res to find the figure, then again on a tight full-res crop."""
    small = fit(photo, WORK_EDGE)
    ys, xs = np.nonzero(person_mask(small, session))
    s = photo.width / small.width
    pad = 0.04 * max(np.ptp(xs), np.ptp(ys)) * s
    box = (max(0, xs.min() * s - pad), max(0, ys.min() * s - pad),
           min(photo.width, xs.max() * s + pad), min(photo.height, ys.max() * s + pad))
    crop = fit(photo.crop(tuple(round(v) for v in box)), WORK_EDGE)
    return crop, person_mask(crop, session)


def depth_map(img: Image.Image, mode: str) -> np.ndarray:
    if mode == "model":
        try:
            from transformers import pipeline

            est = pipeline("depth-estimation", model="depth-anything/Depth-Anything-V2-Small-hf", device="cpu")
            d = est(img)["predicted_depth"].squeeze().numpy()
            d = np.asarray(Image.fromarray(d.astype(np.float32)).resize(img.size, Image.BICUBIC))
            return d  # relative inverse depth: larger = nearer
        except Exception as exc:  # heavy optional dependency; fall back rather than fail
            print(f"depth model unavailable ({exc}); using luminance", file=sys.stderr)
    return np.asarray(ImageOps.grayscale(img).filter(ImageFilter.GaussianBlur(6)), dtype=np.float32)


def normalise(values: np.ndarray, mask: np.ndarray) -> np.ndarray:
    lo, hi = np.percentile(values[mask], [2, 98])
    return np.clip((values - lo) / max(hi - lo, 1e-6), 0, 1)


def facing(depth: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Normal z-component of the depth surface: 1 facing the viewer, ->0 at grazing angles.
    Gradients are scaled per photo so a typical slope maps to ~45 degrees."""
    from scipy import ndimage

    gy, gx = np.gradient(ndimage.gaussian_filter(depth, 3))
    mag = np.hypot(gx, gy)
    k = 1 / max(float(np.percentile(mag[mask], 70)), 1e-6)
    return 1 / np.sqrt(1 + (k * mag) ** 2)


def sample(mask, depth, face, spacing: float, rng) -> list[tuple[float, float, float, float]]:
    from scipy import ndimage

    h, w = mask.shape
    edge = mask & ~ndimage.binary_erosion(mask, iterations=EDGE_BAND)
    pts = []
    row_step = spacing * ROW_GAP
    for row_y in np.arange(row_step / 2, h, row_step):
        y = int(row_y)
        for col_x in np.arange(spacing / 2, w, spacing):
            x = int(col_x)
            if not mask[y, x]:
                continue
            b = 0.25 + 0.75 * face[y, x]
            # thin dots where the surface turns away; silhouette always stays
            if not edge[y, x] and rng.random() > 0.35 + 0.65 * face[y, x]:
                continue
            pts.append((col_x / w, row_y / h, float(depth[y, x]), b))
    return pts


def sample_to_count(mask, depth, face, target: int, seed: int):
    lo, hi = 0.5, 60.0
    best = []
    for _ in range(30):
        mid = (lo + hi) / 2
        pts = sample(mask, depth, face, mid, np.random.default_rng(seed))
        best = pts
        if abs(len(pts) - target) <= target * 0.02:
            break
        lo, hi = (mid, hi) if len(pts) > target else (lo, mid)
    return best


def render_preview(pts, aspect: float, rows: int, path: Path) -> None:
    H, SS = 640, 3  # supersample for smooth dots
    W = round(H * aspect)
    row_px = 0.84 * H / max(rows, 1)          # scan-line spacing on screen
    dot_px = row_px / ROW_GAP                 # dot spacing along a line
    panels = []
    for paper, ink in THEMES.values():
        im = Image.new("RGB", (W * SS, H * SS), paper)
        dr = ImageDraw.Draw(im, "RGBA")
        for x, y, z, b in pts:
            # same projection the canvas uses at rest: rows lift with depth
            px = (0.08 + 0.84 * x) * W * SS
            py = ((0.1 + 0.84 * y) * H - LIFT_ROWS * row_px * z) * SS
            r = dot_px * (0.14 + 0.24 * b) * SS
            dr.ellipse((px - r, py - r, px + r, py + r), fill=(*ink, round(255 * (0.12 + 0.88 * b ** 1.5))))
        panels.append(im.resize((W, H), Image.LANCZOS))
    sheet = Image.new("RGB", (W * 2, H))
    sheet.paste(panels[0], (0, 0))
    sheet.paste(panels[1], (W, 0))
    sheet.save(path)


def main() -> None:
    args = parse_args()
    if not args.photo.is_file():
        sys.exit(f"error: {args.photo} not found")
    if not 0.2 <= args.keep <= 1.0:
        sys.exit("error: --keep must be between 0.2 and 1.0")

    from rembg import new_session

    photo = ImageOps.exif_transpose(Image.open(args.photo)).convert("RGB")
    crop, mask = crop_to_figure(photo, new_session("u2net_human_seg"))

    if args.keep < 1.0:
        ys = np.nonzero(mask.any(axis=1))[0]
        cut = round(ys.min() + (ys.max() - ys.min()) * args.keep)
        crop, mask = crop.crop((0, 0, crop.width, cut)), mask[:cut]

    depth = normalise(depth_map(crop, args.depth), mask)
    face = facing(depth, mask)
    pts = sample_to_count(mask, depth, face, args.count, args.seed)

    aspect = crop.width / crop.height
    rows = len({p[1] for p in pts})
    flat = [v for x, y, z, b in pts for v in (round(x * 1000), round(y * 1000), round(z * 255), round(b * 255))]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({"v": 1, "aspect": round(aspect, 4), "rows": rows, "points": flat},
                                   separators=(",", ":")))
    print(f"{len(pts)} points, {args.out.stat().st_size / 1024:.1f} KB -> {args.out}")

    if args.preview:
        render_preview(pts, aspect, rows, args.preview)
        print(f"preview -> {args.preview}")


if __name__ == "__main__":
    main()
