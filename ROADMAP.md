# Portfolio roadmap

Grounded in what recruiters actually do: under 30 seconds on a first visit,
60%+ on mobile, and the most common failure is a site that goes stale.

## Functional

- [x] **1. Contact section with a real CTA.** Prominent, above the footer, with
      copy-to-clipboard email. The site's whole job is to get a reply.
- [x] **2. Résumé section.** `public/resume.pdf` in place, with a rendered
      first-page preview, download and open-in-browser actions, and a nav link.
- [x] **3. Repo + demo links on the project cards.** Stretched-link pattern so
      the card stays clickable. `demoLabel` frontmatter names each demo type
      accurately (Fabflix is a "Walkthrough", not a live app).
- [x] **4. Live GitHub activity.** Five most recently pushed non-fork repos,
      fetched at build time with hourly revalidation. Returns `[]` on failure
      so the section degrades away rather than breaking the build.
      *Follow-up: add `GITHUB_TOKEN` in Vercel to lift the 60/hr per-IP limit.*
- [x] **5. SEO plumbing.** JSON-LD `Person` schema, `sitemap.ts`, `robots.ts`,
      shared constants in `src/lib/site.ts`.
      *Still open: per-project OpenGraph images.*

## Non-functional

- [x] **6. Theme toggle.** Pill switch with sun/moon icons and a sliding
      thumb, `role="switch"` + `aria-checked`, fades in once hydrated so it
      can't flash the wrong state.
- [x] **7. Section division.** Numbered headings with a display-size title on
      a heavy rule. Numbers derive from what actually renders, so an absent
      GitHub feed can't leave a gap. Contact is an inverted block to close
      the page.
- [ ] **8. Mobile design pass.** Currently only verified for "doesn't
      overflow." 60% of recruiters are on phones; it deserves real attention.

## Content still owed

- [ ] Rerun the antibiotic notebook with the split before augmentation, then
      correct the resume figures
- [ ] Capture the JobScout terminal run / before-after tailoring diff
      (the `{/* TODO */}` in `jobscout.mdx`)
- [ ] Commit the JobScout benchmark script so the cache speedup is verifiable
- [ ] Rewrite hero and About copy in my own voice
- [ ] Regenerate `public/images/resume-preview.jpg` whenever resume.pdf changes:
      `pdftoppm -png -r 150 -f 1 -l 1 public/resume.pdf /tmp/rp`
- [ ] Add descriptions to GitHub repos — `portfolio`,
      `antibiotic-resistance-prediction`, `Web-Application`, `Spotify-Browser`
      have none, so they render bare in the activity feed

## Decisions pending

- **Fifth project → layout decision.** The four featured projects stay a 2×2
  grid (a carousel would hide half of them behind clicks). If a fifth project
  is added (3D object reconstruction, pending an audit), decide between a fifth
  featured card, which breaks the 2×2, and an "Other projects" row beneath the
  grid. The "Also built" index in `page.tsx` already renders non-featured
  projects as a row, so the second option needs only `featured: false`.

## Paused

- **Résumé: add Accenture.** Paused until there is defined Accenture work to
  describe (expected early 2027). When it resumes:
  - The source of truth is the JobScout master,
    `jobscout/data/master_resumes/yash_pathak.tex`. The copy under
    `Documents/Claude/Projects/AI Red Teaming Engineer/` is an older version
    (no Portfolio link, Next.js/MDX or Vercel).
  - Locate the `.tex` that `public/resume.pdf` was built from. It is a condensed
    one-page edit, not either copy above. Adding Accenture will likely need a
    cut elsewhere to stay on one page. Then replace `public/resume.pdf` and
    regenerate `public/images/resume-preview.jpg`.
  - Reconcile end dates: the master lists Outlier AI (June 2024 -- Current) and
    tutor.com (July 2023 -- Current), while `content/experience.json` ends both
    in June 2025.
- **Possible fifth project: 3D object reconstruction.** Paused pending an audit
  of the project. Adding it triggers the layout decision under
  "Decisions pending".

## Deliberately parked

- **Embedding field hero.** Replaced by the point-cloud portrait
  (`PortraitField`). `EmbeddingField.tsx` stays in the repo, unused.