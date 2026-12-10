// Spotlight "Beam" mark: a lamp (top left) throwing a beam onto a point (bottom
// right). The navy badge stays navy in both themes. At 16px and below the
// small lamp circle is dropped so the mark stays legible.
export const LOGO_NAVY = '#0E1526';
export const LOGO_AMBER = '#F2B544';
export const LOGO_LAMP = '#FFE6B0';

export const Logo = ({ size = 28, title, className = '' }) => {
  const small = size <= 16;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={`shrink-0 ${className}`}
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <rect width="64" height="64" rx="15" fill={LOGO_NAVY} />
      <path d="M16 16 L36 52 L52 36 Z" fill={LOGO_AMBER} opacity="0.32" />
      <circle cx="44" cy="44" r="11.3" fill={LOGO_AMBER} />
      {!small && <circle cx="16" cy="16" r="5" fill={LOGO_LAMP} />}
    </svg>
  );
};

// Logo plus the "Spotlight" wordmark (Sora 600).
export const LogoLockup = ({ size = 28, className = '' }) => (
  <span className={`inline-flex items-center gap-2.5 ${className}`}>
    <Logo size={size} />
    <span className="font-display text-[17px] font-semibold tracking-[-0.02em] text-ink">Spotlight</span>
  </span>
);

export default Logo;
