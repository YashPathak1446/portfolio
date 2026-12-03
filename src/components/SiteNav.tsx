'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import ThemeToggle from '@/components/ThemeToggle';
import { GITHUB_URL } from '@/lib/site';

const LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: '/#work', label: 'Work' },
  { href: '/#experience', label: 'Experience' },
  { href: '/#about', label: 'About' },
  { href: '/#resume', label: 'Résumé' },
  { href: '/#contact', label: 'Contact' },
];

// Desktop: the links sit inline. Phones: they collapse behind a "Menu" disclosure so the
// header stays one line; the theme toggle stays visible either way.
export default function SiteNav() {
  const [open, setOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    }
    function onPointer(e: PointerEvent) {
      if (!navRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <nav ref={navRef} className="site-nav" aria-label="Primary">
      <button
        ref={buttonRef}
        type="button"
        className="nav-toggle"
        aria-expanded={open}
        aria-controls="site-nav-links"
        onClick={() => setOpen((o) => !o)}
      >
        {open ? 'Close' : 'Menu'}
      </button>
      <ul id="site-nav-links" className="nav-links" data-open={open}>
        {LINKS.map(({ href, label }) => (
          <li key={href}>
            <Link href={href} onClick={close}>
              {label}
            </Link>
          </li>
        ))}
        <li>
          <a href={GITHUB_URL} onClick={close}>
            GitHub
          </a>
        </li>
      </ul>
      <ThemeToggle />
    </nav>
  );
}
