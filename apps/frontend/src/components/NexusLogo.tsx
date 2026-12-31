import { useId } from 'react';

interface NexusLogoProps {
  className?: string;
}

export function NexusLogo({ className = 'h-7 w-7' }: NexusLogoProps) {
  const uid = useId().replace(/:/g, '');
  const gradId = `nx-node-grad-${uid}`;
  const borderGradId = `nx-node-border-${uid}`;
  const glowId = `nx-node-glow-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="NEXUS Logo"
      role="img"
    >
      <defs>
        <linearGradient id={gradId} x1="16" y1="16" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#10B981" />
        </linearGradient>
        <linearGradient id={borderGradId} x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2563EB" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#10B981" stopOpacity="0.65" />
        </linearGradient>
        <radialGradient id={glowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#2563EB" stopOpacity="0.22" />
          <stop offset="65%" stopColor="#10B981" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#0B1120" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect x="2" y="2" width="60" height="60" rx="14" fill="#0B1120" stroke={`url(#${borderGradId})`} strokeWidth="1.6" />
      <circle cx="32" cy="32" r="22" fill={`url(#${glowId})`} />

      <path
        d="M19 45V19L45 45V19"
        stroke={`url(#${gradId})`}
        strokeWidth="7.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      <circle cx="19" cy="19" r="3.4" fill="#0B1120" stroke="#60A5FA" strokeWidth="1.8" />
      <circle cx="19" cy="45" r="3.2" fill="#0B1120" stroke="#3B82F6" strokeWidth="1.8" />
      <circle cx="45" cy="19" r="3.4" fill="#0B1120" stroke="#34D399" strokeWidth="1.8" />
      <circle cx="45" cy="45" r="3.2" fill="#0B1120" stroke="#10B981" strokeWidth="1.8" />
      <circle cx="32" cy="32" r="2.6" fill="#F8FAFC" fillOpacity="0.95" />
    </svg>
  );
}
