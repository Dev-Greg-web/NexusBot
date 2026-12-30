import { useId } from 'react';

interface NexusLogoProps {
  className?: string;
}

export function NexusLogo({ className = 'h-7 w-7' }: NexusLogoProps) {
  const uid = useId().replace(/:/g, '');
  const gradId = `nx-core-grad-${uid}`;
  const glowId = `nx-core-glow-${uid}`;

  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="4" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22d3ee" />
          <stop offset="55%" stopColor="#6366f1" />
          <stop offset="100%" stopColor="#8b5cf6" />
        </linearGradient>
        <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.45" />
          <stop offset="65%" stopColor="#8b5cf6" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle cx="18" cy="18" r="16" fill={`url(#${glowId})`} />
      <rect x="2" y="2" width="32" height="32" rx="10" fill="#0b101b" fillOpacity="0.92" stroke={`url(#${gradId})`} strokeWidth="1.2" strokeOpacity="0.55" />

      <path
        d="M18 7.5L26.8 12.6V23.4L18 28.5L9.2 23.4V12.6L18 7.5Z"
        stroke={`url(#${gradId})`}
        strokeWidth="1.6"
        strokeLinejoin="round"
        fill={`url(#${gradId})`}
        fillOpacity="0.1"
      />

      <path
        d="M18 12.2L22.6 15V21L18 23.8L13.4 21V15L18 12.2Z"
        stroke="#e0f2fe"
        strokeOpacity="0.7"
        strokeWidth="1.15"
        strokeLinejoin="round"
      />

      <circle cx="18" cy="18" r="2.7" fill={`url(#${gradId})`} />
      <circle cx="18" cy="18" r="1.2" fill="#f8fafc" />
      <circle cx="18" cy="7.5" r="1.5" fill="#22d3ee" />
      <circle cx="26.8" cy="23.4" r="1.4" fill="#8b5cf6" />
      <circle cx="9.2" cy="23.4" r="1.4" fill="#38bdf8" />
    </svg>
  );
}
