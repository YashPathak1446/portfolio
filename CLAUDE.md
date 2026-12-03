# Portfolio: working rules

Yash Pathak's portfolio (Next.js App Router, MDX case studies, deployed on Vercel).

## Content

- Every claim on the site must trace to real code in this repo or to something Yash has told you. Never invent metrics, bullets, responsibilities or job details.
- Location is always "Bay Area, CA", never Irvine. UC Irvine appears only as education.
- Yash's writing is the strongest part of the site. Keep existing project and experience copy word for word unless he asks for a rewrite; layout changes must not touch copy. New copy is a draft for him to approve.

## Photos

- Never commit source photos. They live outside the repo in `../portfolio-photo-candidates/`; only processed images (EXIF/GPS stripped, resized) go in `public/`.
- Use `next/image` with real `sizes` and descriptive alt text. One or two photos on the site at most.

## Working

- Ask before reading, searching or changing anything outside this repo and `../portfolio-photo-candidates/`.
- Never push, open a PR, or merge without Yash's explicit go-ahead for that specific action. Approval for one doesn't carry over to the next.
- Windows/PowerShell: bracketed paths like `src/app/projects/[slug]` are wildcards there. Quote them, or use `-LiteralPath`.

## Workflow

- Propose a plan before building anything non-trivial, and wait for the OK.
- Work on a branch, with one commit per change.
- After each step: run `npm run build`, `npm run lint` and `npm run typecheck`. If anything visual changed, take screenshots at 1440px and 390px in both light and dark themes. Then stop for review before the next step.

## Commands

- `npm run build`, `npm run lint`, `npm run typecheck`
- Hero point cloud: `scripts/generate-portrait-points.py` (one-time Python setup is documented at the top of the script; the venv lives in `../portfolio-tools/`).
