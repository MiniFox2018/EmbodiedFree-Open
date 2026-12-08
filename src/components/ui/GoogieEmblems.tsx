import React from 'react';

/**
 * Classic 1950s Googie 4-point asymmetrical atomic starburst emblem.
 */
export function AtomicStarburst({
  className = 'h-4 w-4',
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 1L14.3 9.7L23 12L14.3 14.3L12 23L9.7 14.3L1 12L9.7 9.7L12 1Z" />
    </svg>
  );
}

/**
 * Mid-century orbital atom swoosh badge for Googie Space-Age branding.
 */
export function GoogieOrbitAtom({
  className = 'h-5 w-5',
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <ellipse
        cx="16"
        cy="16"
        rx="13"
        ry="5.5"
        transform="rotate(-32 16 16)"
        stroke="currentColor"
        strokeWidth="2.2"
      />
      <ellipse
        cx="16"
        cy="16"
        rx="13"
        ry="5.5"
        transform="rotate(32 16 16)"
        stroke="currentColor"
        strokeWidth="2.2"
      />
      <circle cx="16" cy="16" r="3" fill="#FFB800" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="26.5" cy="9.5" r="2" fill="#FF5A26" />
    </svg>
  );
}
