import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="hero">
      <p className="eyebrow">404</p>
      <h1>No entry at that key.</h1>
      <p>
        That page isn&apos;t in the index. <Link href="/">Back to the start</Link>.
      </p>
    </main>
  );
}
