'use client';

import { Fragment, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import type { Role } from '@/lib/experience';

export type ExperienceItem = Role & { span: string };

const NARROW = '(max-width: 44rem)';

function subscribeNarrow(onChange: () => void): () => void {
  const media = window.matchMedia(NARROW);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

// One DOM for both layouts: each company is a button followed by its panel. On wide
// screens CSS puts the buttons in a column beside the open panel and only one panel is
// open at a time (tab-like, arrows move and select). On phones the same markup stacks as
// an accordion. Every panel is server-rendered; closed ones are `hidden`, so the full
// text is in the HTML for search engines and print.
export default function ExperienceTabs({ items }: { items: ExperienceItem[] }) {
  const id = useId();
  const narrow = useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
  const [open, setOpen] = useState<number[]>([0]);
  const heads = useRef<(HTMLButtonElement | null)[]>([]);

  // wide layout always shows exactly one panel: the most recently opened, else the first
  const shown = narrow ? open : [open.length ? open[open.length - 1] : 0];

  function activate(i: number) {
    if (!narrow) {
      setOpen([i]);
      return;
    }
    setOpen((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]));
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const last = items.length - 1;
    const next =
      e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (i === last ? 0 : i + 1)
      : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? (i === 0 ? last : i - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    heads.current[next]?.focus();
    if (!narrow) setOpen([next]);
  }

  return (
    <div className="xp" style={{ '--xp-rows': items.length } as CSSProperties}>
      {items.map((r, i) => {
        const isOpen = shown.includes(i);
        const headId = `${id}-head-${i}`;
        const panelId = `${id}-panel-${i}`;
        return (
          <Fragment key={`${r.org}-${r.start}`}>
            <button
              ref={(el) => {
                heads.current[i] = el;
              }}
              id={headId}
              type="button"
              className="xp-head"
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => activate(i)}
              onKeyDown={(e) => onKeyDown(e, i)}
              style={{ '--xp-row': i + 1 } as CSSProperties}
            >
              <span>{r.short ?? r.org}</span>
              <span className="xp-chevron" aria-hidden="true" />
            </button>
            <div id={panelId} className="xp-panel role" role="region" aria-labelledby={headId} hidden={!isOpen}>
              <div className="role-when">
                {r.span}
                <span className="role-where">{r.location}</span>
              </div>
              <div>
                <h3>
                  {r.role} <span className="role-org">· {r.org}</span>
                </h3>
                {r.summary && <p>{r.summary}</p>}
                {r.bullets && r.bullets.length > 0 && (
                  <ul className="role-bullets">
                    {r.bullets.map((b) => (
                      <li key={b}>{b}</li>
                    ))}
                  </ul>
                )}
                {r.highlight && <p className="role-highlight">{r.highlight}</p>}
                {r.stack.length > 0 && (
                  <ul className="stack">
                    {r.stack.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
