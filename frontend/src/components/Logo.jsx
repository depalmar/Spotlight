import { useId } from 'react';

// Spotlight "Beam" mark (docs/brand/spotlight-beam-mark.svg, drawn from the
// full illustration in docs/brand/spotlight-beam.jpg): a lamp at the top left
// throwing a two-tone amber beam to the bottom right, on the navy badge. The
// badge stays navy in both themes. Legible from 16 px up.
export const LOGO_NAVY = '#0E1526';
export const LOGO_SLATE = '#3B4A6B';
export const LOGO_AMBER = '#F5A524';
export const LOGO_LIGHT = '#FFC145';

export const Logo = ({ size = 28, title, className = '' }) => {
  // Each instance needs its own clip id (several logos can be on one page).
  const clip = `beam-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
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
      <defs><clipPath id={clip}><rect width="64" height="64" rx="15" /></clipPath></defs>
      <g clipPath={`url(#${clip})`}>
        <rect width="64" height="64" fill={LOGO_NAVY} />
        <polygon points="13,31 31,13 64,38 64,64 38,64" fill={LOGO_SLATE} />
        <polygon points="17,32 32,17 64,45 64,64 45,64" fill={LOGO_AMBER} />
        <polygon points="22,32 32,22 64,55 64,64 55,64" fill={LOGO_LIGHT} />
        <polygon points="5,15 15,5 27,17 17,27" fill={LOGO_SLATE} />
        <circle cx="23" cy="23" r="9.5" fill={LOGO_LIGHT} stroke={LOGO_SLATE} strokeWidth="3.5" />
      </g>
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
