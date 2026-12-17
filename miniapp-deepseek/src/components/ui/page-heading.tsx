import type { ReactNode } from 'react';

export function PageHeading({ eyebrow, title, description, actions }: {
  eyebrow: string; title: string; description: string; actions?: ReactNode;
}) {
  return (
    <header className="studio-page-heading">
      <div className="studio-heading-copy">
        <span className="studio-eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions && <div className="studio-heading-actions">{actions}</div>}
    </header>
  );
}

export function OrbitArt({ variant = 'links' }: { variant?: 'links' | 'encrypt' | 'parser' }) {
  return (
    <div className={`studio-orbit studio-orbit--${variant}`} aria-hidden="true">
      <div className="studio-orbit-glow" />
      <div className="studio-orbit-ring studio-orbit-ring--outer" />
      <div className="studio-orbit-ring studio-orbit-ring--inner" />
      <div className="studio-orbit-core">
        <svg viewBox="0 0 32 32" fill="none">
          {variant === 'encrypt' ? (
            <><rect x="7" y="14" width="18" height="14" rx="4" /><path d="M11 14V9a5 5 0 0 1 10 0v5M16 20v3" /></>
          ) : variant === 'parser' ? (
            <><path d="m16 3 4 9 9 4-9 4-4 9-4-9-9-4 9-4Z" /><path d="M26 2v6M23 5h6" /></>
          ) : (
            <><path d="m12 20 8-8M12 21l-2 2a5 5 0 0 1-7-7l5-5a5 5 0 0 1 7 0M20 11l2-2a5 5 0 0 1 7 7l-5 5a5 5 0 0 1-7 0" /></>
          )}
        </svg>
      </div>
      <span className="studio-orbit-dot studio-orbit-dot--one" />
      <span className="studio-orbit-dot studio-orbit-dot--two" />
      <span className="studio-orbit-spark">+</span>
    </div>
  );
}
