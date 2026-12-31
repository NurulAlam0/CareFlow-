import Link from 'next/link';

export default function NotFound() {
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: '48px 24px' }}>
      <section style={{ textAlign: 'center', maxWidth: 440 }}>
        <p className="eyebrow">404</p>
        <h1 style={{ fontSize: 32, letterSpacing: '-.045em', margin: '10px 0 8px', color: 'var(--navy)' }}>
          Page not found
        </h1>
        <p style={{ fontSize: 14, color: 'var(--muted)', lineHeight: 1.65, margin: '0 0 24px' }}>
          The page you are looking for does not exist or may have moved.
        </p>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link href="/" className="primary-button">Return Home</Link>
          <Link href="/auth/login" className="secondary-button">Sign In</Link>
        </div>
      </section>
    </main>
  );
}
