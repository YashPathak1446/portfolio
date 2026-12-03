'use client';

import { useSyncExternalStore } from 'react';

type Mode = 'light' | 'dark';

const DARK_QUERY = '(prefers-color-scheme: dark)';

// The theme lives on <html data-theme>, set before first paint by the inline script in
// layout.tsx. Without an explicit choice the system preference applies (see globals.css).
function readMode(): Mode {
  const set = document.documentElement.getAttribute('data-theme');
  if (set === 'light' || set === 'dark') return set;
  return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener('change', onChange);

  // keep other open tabs in step when the choice changes in one of them
  function onStorage(e: StorageEvent) {
    if (e.key !== 'theme' || (e.newValue !== 'light' && e.newValue !== 'dark')) return;
    document.documentElement.setAttribute('data-theme', e.newValue);
  }
  window.addEventListener('storage', onStorage);

  return () => {
    observer.disconnect();
    media.removeEventListener('change', onChange);
    window.removeEventListener('storage', onStorage);
  };
}

// The server can't know the theme, so it renders the toggle unresolved; it fades in once
// the client snapshot is read, and can never show the wrong position.
function serverMode(): Mode | null {
  return null;
}

export default function ThemeToggle() {
  const mode = useSyncExternalStore<Mode | null>(subscribe, readMode, serverMode);
  const dark = mode === 'dark';

  function toggle() {
    const next: Mode = readMode() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('theme', next);
    } catch {
      /* storage blocked (private mode): the choice still applies for this page view */
    }
  }

  return (
    <button
      type="button"
      className="switch"
      role="switch"
      aria-checked={dark}
      aria-label="Toggle dark mode"
      onClick={toggle}
      data-ready={mode !== null}
    >
      <span className="switch-track">
        <span className="switch-icon switch-sun" aria-hidden="true">
          <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <circle cx="8" cy="8" r="3.1" />
            <path d="M8 1v1.6M8 13.4V15M15 8h-1.6M2.6 8H1M12.9 3.1l-1.1 1.1M4.2 11.8l-1.1 1.1M12.9 12.9l-1.1-1.1M4.2 4.2L3.1 3.1" />
          </svg>
        </span>
        <span className="switch-icon switch-moon" aria-hidden="true">
          <svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
            <path d="M13.2 9.6A5.8 5.8 0 0 1 6.4 2.8a5.8 5.8 0 1 0 6.8 6.8Z" />
          </svg>
        </span>
        <span className="switch-thumb" aria-hidden="true" />
      </span>
    </button>
  );
}
