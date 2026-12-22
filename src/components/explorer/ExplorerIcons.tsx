import React from 'react';

interface IconProps {
  className?: string;
}

export const WinFolderIcon: React.FC<IconProps> = ({ className = 'w-6 h-6 shrink-0' }) => (
  <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
    <defs>
      <linearGradient id="wf-back" x1="4" y1="10" x2="44" y2="38" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#F5BA36" />
        <stop offset="1" stopColor="#D69214" />
      </linearGradient>
      <linearGradient id="wf-front" x1="4" y1="18" x2="44" y2="40" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#FFE17D" />
        <stop offset="0.35" stopColor="#FCCB4A" />
        <stop offset="1" stopColor="#E6A922" />
      </linearGradient>
    </defs>
    <path
      d="M4 11.5C4 10.12 5.12 9 6.5 9h12.2c.83 0 1.62.35 2.18.96L23.5 13H41.5c1.38 0 2.5 1.12 2.5 2.5V36c0 1.66-1.34 3-3 3H7c-1.66 0-3-1.34-3-3V11.5z"
      fill="url(#wf-back)"
    />
    <path
      d="M4 18.5c0-1.1.9-2 2-2h36c1.1 0 2 .9 2 2V36.5c0 1.66-1.34 3-3 3H7c-1.66 0-3-1.34-3-3v-18z"
      fill="url(#wf-front)"
    />
    <path d="M5 17.5h38" stroke="#FFF4C2" strokeWidth="1.2" strokeOpacity="0.8" />
  </svg>
);

export const WinMusicFolderIcon: React.FC<IconProps> = ({ className = 'w-6 h-6 shrink-0' }) => (
  <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
    <defs>
      <linearGradient id="wmf-back" x1="4" y1="10" x2="44" y2="38" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#F5BA36" />
        <stop offset="1" stopColor="#D69214" />
      </linearGradient>
      <linearGradient id="wmf-front" x1="4" y1="18" x2="44" y2="40" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#FFE17D" />
        <stop offset="0.35" stopColor="#FCCB4A" />
        <stop offset="1" stopColor="#E6A922" />
      </linearGradient>
    </defs>
    <path
      d="M4 11.5C4 10.12 5.12 9 6.5 9h12.2c.83 0 1.62.35 2.18.96L23.5 13H41.5c1.38 0 2.5 1.12 2.5 2.5V36c0 1.66-1.34 3-3 3H7c-1.66 0-3-1.34-3-3V11.5z"
      fill="url(#wmf-back)"
    />
    <path
      d="M4 18.5c0-1.1.9-2 2-2h36c1.1 0 2 .9 2 2V36.5c0 1.66-1.34 3-3 3H7c-1.66 0-3-1.34-3-3v-18z"
      fill="url(#wmf-front)"
    />
    <path d="M5 17.5h38" stroke="#FFF4C2" strokeWidth="1.2" strokeOpacity="0.8" />
    <path
      d="M20.5 22.8l9.5-1.8v9.8c0 1.45-1.45 2.6-3.25 2.6-1.65 0-3-1-3-2.2s1.35-2.2 3-2.2c.65 0 1.25.15 1.75.4v-5.6l-6.5 1.25v7.55c0 1.45-1.45 2.6-3.25 2.6-1.65 0-3-1-3-2.2s1.35-2.2 3-2.2c.65 0 1.25.15 1.75.4v-8.4z"
      fill="#0A66C2"
    />
  </svg>
);

export const WinAudioFileIcon: React.FC<IconProps> = ({ className = 'w-6 h-6 shrink-0' }) => (
  <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
    <defs>
      <linearGradient id="waf-sheet" x1="10" y1="5" x2="38" y2="43" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#26313D" />
        <stop offset="1" stopColor="#141920" />
      </linearGradient>
      <linearGradient id="waf-note" x1="16" y1="16" x2="32" y2="35" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#65C7FF" />
        <stop offset="1" stopColor="#0E7BD9" />
      </linearGradient>
    </defs>
    <path
      d="M10.5 5.5h18l9 9v26c0 1.1-.9 2-2 2h-25c-1.1 0-2-.9-2-2v-33c0-1.1.9-2 2-2z"
      fill="url(#waf-sheet)"
      stroke="#4B5B6E"
      strokeWidth="0.9"
    />
    <path d="M28.5 5.5l9 9h-7c-1.1 0-2-.9-2-2v-7z" fill="#3B4959" />
    <path
      d="M21 20.5l10.5-2.1v11.3c0 1.65-1.65 3-3.7 3-1.85 0-3.35-1.1-3.35-2.45s1.5-2.45 3.35-2.45c.75 0 1.45.18 2 .48v-6.6l-7.1 1.45v8.72c0 1.65-1.65 3-3.7 3-1.85 0-3.35-1.1-3.35-2.45s1.5-2.45 3.35-2.45c.75 0 1.45.18 2 .48v-9.83z"
      fill="url(#waf-note)"
    />
  </svg>
);

export const WinDriveBadgeIcon: React.FC<IconProps> = ({ className = 'w-6 h-6 shrink-0' }) => (
  <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
    <path d="M10.5 18.5c.35-1.15 1.4-1.95 2.6-1.95h21.8c1.2 0 2.25.8 2.6 1.95L43 29H5l5.5-10.5z" fill="#C9D2DC" />
    <rect x="4.5" y="28.6" width="39" height="10.4" rx="1.8" fill="#6F7984" />
    <rect x="7.5" y="31.8" width="24" height="4.2" rx="1" fill="#313942" />
    <rect x="34.5" y="32.7" width="6" height="2.4" rx="1.2" fill="#34D358" />
    <g transform="translate(15.5, 4) scale(0.72)">
      <path d="M1 3.5L11 2v9H1V3.5z" fill="#00A4EF" />
      <path d="M12.2 1.8L23 0v11H12.2V1.8z" fill="#7FBA00" />
      <path d="M1 12.2h10v9L1 19.6v-7.4z" fill="#FFB900" />
      <path d="M12.2 12.2H23v11l-10.8-1.8v-9.2z" fill="#F25022" />
    </g>
  </svg>
);

export const WinEditorDesktopIcon: React.FC<IconProps> = ({ className = 'w-16 h-16 shrink-0' }) => (
  <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
    <defs>
      <linearGradient id="wed-body" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#1F242D" />
        <stop offset="0.55" stopColor="#111318" />
        <stop offset="1" stopColor="#090A0E" />
      </linearGradient>
      <linearGradient id="wed-header" x1="8" y1="6" x2="56" y2="18" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#2D3442" />
        <stop offset="1" stopColor="#1A1F28" />
      </linearGradient>
      <linearGradient id="wed-orange" x1="12" y1="22" x2="48" y2="34" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#FF9A3C" />
        <stop offset="1" stopColor="#FF5A00" />
      </linearGradient>
      <linearGradient id="wed-blue" x1="18" y1="36" x2="52" y2="48" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#7DD3FC" />
        <stop offset="1" stopColor="#0EA5E9" />
      </linearGradient>
      <linearGradient id="wed-playhead" x1="33" y1="16" x2="33" y2="52" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#FFFFFF" />
        <stop offset="1" stopColor="#FF6B00" />
      </linearGradient>
    </defs>
    {/* Ground shadow */}
    <ellipse cx="32" cy="58.5" rx="22" ry="2.6" fill="#000000" fillOpacity="0.55" />
    {/* Main rounded app icon tile */}
    <rect
      x="6"
      y="6"
      width="52"
      height="50"
      rx="11"
      fill="url(#wed-body)"
      stroke="#3F4859"
      strokeWidth="1.2"
    />
    {/* Top subtle glass rim */}
    <path d="M17 7.2h30c5.5 0 9.8 4.2 9.8 9.6v1.2H7.2v-1.2c0-5.4 4.3-9.6 9.8-9.6z" fill="url(#wed-header)" />
    {/* Top bar window indicator dots */}
    <circle cx="14.5" cy="13" r="1.8" fill="#FF6B00" />
    <circle cx="20.5" cy="13" r="1.8" fill="#FACC15" fillOpacity="0.85" />
    <circle cx="26.5" cy="13" r="1.8" fill="#38BDF8" fillOpacity="0.85" />
    {/* Deck A lane track (orange waveform) */}
    <rect x="11" y="21.5" width="42" height="12.5" rx="3" fill="#FFFFFF" fillOpacity="0.05" stroke="#FF6B00" strokeOpacity="0.3" strokeWidth="0.8" />
    <rect x="14" y="26.5" width="2.2" height="2.6" rx="1.1" fill="url(#wed-orange)" />
    <rect x="17.8" y="24.2" width="2.2" height="7.2" rx="1.1" fill="url(#wed-orange)" />
    <rect x="21.6" y="25.2" width="2.2" height="5.2" rx="1.1" fill="url(#wed-orange)" />
    <rect x="25.4" y="23.4" width="2.2" height="8.8" rx="1.1" fill="url(#wed-orange)" />
    <rect x="29.2" y="24.8" width="2.2" height="6" rx="1.1" fill="url(#wed-orange)" />
    <rect x="33" y="25.8" width="2.2" height="4" rx="1.1" fill="url(#wed-orange)" fillOpacity="0.7" />
    <rect x="36.8" y="24.4" width="2.2" height="6.8" rx="1.1" fill="url(#wed-orange)" fillOpacity="0.45" />
    <rect x="40.6" y="26" width="2.2" height="3.6" rx="1.1" fill="url(#wed-orange)" fillOpacity="0.3" />
    {/* Deck B lane track (blue waveform) */}
    <rect x="11" y="37" width="42" height="12.5" rx="3" fill="#FFFFFF" fillOpacity="0.05" stroke="#38BDF8" strokeOpacity="0.3" strokeWidth="0.8" />
    <rect x="22.5" y="42" width="2.2" height="2.5" rx="1.1" fill="url(#wed-blue)" fillOpacity="0.35" />
    <rect x="26.3" y="40.6" width="2.2" height="5.4" rx="1.1" fill="url(#wed-blue)" fillOpacity="0.6" />
    <rect x="30.1" y="39.5" width="2.2" height="7.5" rx="1.1" fill="url(#wed-blue)" />
    <rect x="33.9" y="38.8" width="2.2" height="9" rx="1.1" fill="url(#wed-blue)" />
    <rect x="37.7" y="40.2" width="2.2" height="6.2" rx="1.1" fill="url(#wed-blue)" />
    <rect x="41.5" y="39.2" width="2.2" height="8.2" rx="1.1" fill="url(#wed-blue)" />
    <rect x="45.3" y="40.9" width="2.2" height="4.8" rx="1.1" fill="url(#wed-blue)" />
    <rect x="49.1" y="42" width="2.2" height="2.5" rx="1.1" fill="url(#wed-blue)" fillOpacity="0.85" />
    {/* Crisp vertical playhead cursor */}
    <polygon points="29.6,18.2 35.6,18.2 32.6,21.8" fill="#FFFFFF" />
    <line x1="32.6" y1="21" x2="32.6" y2="51.2" stroke="url(#wed-playhead)" strokeWidth="1.6" strokeLinecap="round" />
    {/* Subtle outer specular highlight */}
    <rect x="6.6" y="6.6" width="50.8" height="48.8" rx="10.4" stroke="#FFFFFF" strokeOpacity="0.1" strokeWidth="0.8" />
    {/* Small Windows shortcut badge in bottom-left */}
    <g transform="translate(8, 44)">
      <rect x="0" y="0" width="12" height="12" rx="2.5" fill="#FFFFFF" stroke="#1E293B" strokeWidth="0.8" />
      <path d="M3 8.8c0-2.6 1.7-4.1 4.4-4.1V3l2.7 2.5L7.4 8V6.3c-1.8 0-2.9.8-3.4 2.5H3z" fill="#0078D7" />
    </g>
  </svg>
);

export const WinEqualizerDesktopIcon: React.FC<IconProps> = ({ className = 'w-16 h-16 shrink-0' }) => (
  <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
    <defs>
      <linearGradient id="weq-body" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#1F242D" />
        <stop offset="0.55" stopColor="#111318" />
        <stop offset="1" stopColor="#090A0E" />
      </linearGradient>
      <linearGradient id="weq-header" x1="8" y1="6" x2="56" y2="18" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#2D3442" />
        <stop offset="1" stopColor="#1A1F28" />
      </linearGradient>
      <linearGradient id="weq-fill" x1="0" y1="48" x2="0" y2="18" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#22C55E" />
        <stop offset="0.52" stopColor="#FACC15" />
        <stop offset="1" stopColor="#FF6B00" />
      </linearGradient>
    </defs>
    <ellipse cx="32" cy="58.5" rx="22" ry="2.6" fill="#000000" fillOpacity="0.55" />
    <rect x="6" y="6" width="52" height="50" rx="11" fill="url(#weq-body)" stroke="#3F4859" strokeWidth="1.2" />
    <path d="M17 7.2h30c5.5 0 9.8 4.2 9.8 9.6v1.2H7.2v-1.2c0-5.4 4.3-9.6 9.8-9.6z" fill="url(#weq-header)" />
    <circle cx="14.5" cy="13" r="1.8" fill="#FF6B00" />
    <circle cx="20.5" cy="13" r="1.8" fill="#FACC15" fillOpacity="0.85" />
    <circle cx="26.5" cy="13" r="1.8" fill="#22C55E" fillOpacity="0.85" />
    {/* 5 equalizer fader tracks */}
    <rect x="14.8" y="20" width="3.4" height="29" rx="1.7" fill="#FFFFFF" fillOpacity="0.1" />
    <rect x="22.8" y="20" width="3.4" height="29" rx="1.7" fill="#FFFFFF" fillOpacity="0.1" />
    <rect x="30.8" y="20" width="3.4" height="29" rx="1.7" fill="#FFFFFF" fillOpacity="0.1" />
    <rect x="38.8" y="20" width="3.4" height="29" rx="1.7" fill="#FFFFFF" fillOpacity="0.1" />
    <rect x="46.8" y="20" width="3.4" height="29" rx="1.7" fill="#FFFFFF" fillOpacity="0.1" />
    {/* Active equalizer levels */}
    <rect x="14.8" y="34" width="3.4" height="15" rx="1.7" fill="url(#weq-fill)" />
    <rect x="22.8" y="26" width="3.4" height="23" rx="1.7" fill="url(#weq-fill)" />
    <rect x="30.8" y="37" width="3.4" height="12" rx="1.7" fill="url(#weq-fill)" />
    <rect x="38.8" y="23" width="3.4" height="26" rx="1.7" fill="url(#weq-fill)" />
    <rect x="46.8" y="31" width="3.4" height="18" rx="1.7" fill="url(#weq-fill)" />
    {/* Tactile slider knobs */}
    <rect x="12.5" y="32" width="8" height="4.2" rx="1.5" fill="#F8FAFC" stroke="#0F172A" strokeWidth="0.9" />
    <rect x="20.5" y="24" width="8" height="4.2" rx="1.5" fill="#F8FAFC" stroke="#0F172A" strokeWidth="0.9" />
    <rect x="28.5" y="35" width="8" height="4.2" rx="1.5" fill="#F8FAFC" stroke="#0F172A" strokeWidth="0.9" />
    <rect x="36.5" y="21" width="8" height="4.2" rx="1.5" fill="#F8FAFC" stroke="#0F172A" strokeWidth="0.9" />
    <rect x="44.5" y="29" width="8" height="4.2" rx="1.5" fill="#F8FAFC" stroke="#0F172A" strokeWidth="0.9" />
    <rect x="6.6" y="6.6" width="50.8" height="48.8" rx="10.4" stroke="#FFFFFF" strokeOpacity="0.1" strokeWidth="0.8" />
    <g transform="translate(8, 44)">
      <rect x="0" y="0" width="12" height="12" rx="2.5" fill="#FFFFFF" stroke="#1E293B" strokeWidth="0.8" />
      <path d="M3 8.8c0-2.6 1.7-4.1 4.4-4.1V3l2.7 2.5L7.4 8V6.3c-1.8 0-2.9.8-3.4 2.5H3z" fill="#0078D7" />
    </g>
  </svg>
);

export const WinLiveMusicDesktopIcon: React.FC<IconProps> = ({ className = 'w-16 h-16 shrink-0' }) => (
  <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
    <defs>
      <linearGradient id="wlm-body" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#261822" />
        <stop offset="0.55" stopColor="#140D13" />
        <stop offset="1" stopColor="#09080B" />
      </linearGradient>
      <linearGradient id="wlm-glow" x1="16" y1="16" x2="48" y2="48" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#FF8A2B" />
        <stop offset="1" stopColor="#EF4444" />
      </linearGradient>
      <radialGradient id="wlm-halo" cx="50%" cy="50%" r="50%">
        <stop offset="0" stopColor="#FF6B00" stopOpacity="0.48" />
        <stop offset="1" stopColor="#FF6B00" stopOpacity="0" />
      </radialGradient>
    </defs>
    <ellipse cx="32" cy="58.5" rx="22" ry="2.6" fill="#000000" fillOpacity="0.55" />
    <rect x="6" y="6" width="52" height="50" rx="11" fill="url(#wlm-body)" stroke="#5A3342" strokeWidth="1.2" />
    <circle cx="32" cy="31" r="20" fill="url(#wlm-halo)" />
    {/* Outer live broadcast waves */}
    <path d="M18.2 21.5a16.8 16.8 0 0 0 0 19" stroke="#FF8A2B" strokeWidth="2.1" strokeLinecap="round" strokeOpacity="0.55" />
    <path d="M45.8 21.5a16.8 16.8 0 0 1 0 19" stroke="#FF8A2B" strokeWidth="2.1" strokeLinecap="round" strokeOpacity="0.55" />
    <path d="M22.2 24.8a11.5 11.5 0 0 0 0 12.4" stroke="#FACC15" strokeWidth="2.1" strokeLinecap="round" strokeOpacity="0.85" />
    <path d="M41.8 24.8a11.5 11.5 0 0 1 0 12.4" stroke="#FACC15" strokeWidth="2.1" strokeLinecap="round" strokeOpacity="0.85" />
    {/* Center glowing disc */}
    <circle cx="32" cy="31" r="9.2" fill="url(#wlm-glow)" stroke="#FFF7ED" strokeOpacity="0.6" strokeWidth="1" />
    {/* Play triangle inside center disc */}
    <path d="M29.8 26.8l7.2 4.2-7.2 4.2v-8.4z" fill="#FFFFFF" />
    {/* Live dot badge */}
    <rect x="37" y="10.5" width="16.5" height="7.5" rx="3.75" fill="#EF4444" stroke="#09080B" strokeWidth="0.9" />
    <circle cx="41" cy="14.25" r="1.6" fill="#FFFFFF" />
    <rect x="44.2" y="13.1" width="6.8" height="2.3" rx="1.15" fill="#FFFFFF" />
    <rect x="6.6" y="6.6" width="50.8" height="48.8" rx="10.4" stroke="#FFFFFF" strokeOpacity="0.1" strokeWidth="0.8" />
    <g transform="translate(8, 44)">
      <rect x="0" y="0" width="12" height="12" rx="2.5" fill="#FFFFFF" stroke="#1E293B" strokeWidth="0.8" />
      <path d="M3 8.8c0-2.6 1.7-4.1 4.4-4.1V3l2.7 2.5L7.4 8V6.3c-1.8 0-2.9.8-3.4 2.5H3z" fill="#0078D7" />
    </g>
  </svg>
);

export const WinPeakAnalyzerDesktopIcon: React.FC<IconProps> = ({ className = 'w-16 h-16 shrink-0' }) => (
  <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
    <defs>
      <linearGradient id="wpa-body" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#162127" />
        <stop offset="0.55" stopColor="#0D1418" />
        <stop offset="1" stopColor="#080C0F" />
      </linearGradient>
      <linearGradient id="wpa-bar" x1="0" y1="49" x2="0" y2="18" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#10B981" />
        <stop offset="0.58" stopColor="#FACC15" />
        <stop offset="0.88" stopColor="#FF6B00" />
        <stop offset="1" stopColor="#EF4444" />
      </linearGradient>
    </defs>
    <ellipse cx="32" cy="58.5" rx="22" ry="2.6" fill="#000000" fillOpacity="0.55" />
    <rect x="6" y="6" width="52" height="50" rx="11" fill="url(#wpa-body)" stroke="#2F4D54" strokeWidth="1.2" />
    {/* Screen bezel */}
    <rect x="11" y="13" width="42" height="36" rx="4.5" fill="#060A0C" stroke="#263B40" strokeWidth="1" />
    {/* Subtle measurement grid */}
    <line x1="11" y1="21" x2="53" y2="21" stroke="#EF4444" strokeOpacity="0.38" strokeWidth="0.9" strokeDasharray="2 2" />
    <line x1="11" y1="30" x2="53" y2="30" stroke="#94A3B8" strokeOpacity="0.18" strokeWidth="0.8" />
    <line x1="11" y1="39" x2="53" y2="39" stroke="#94A3B8" strokeOpacity="0.18" strokeWidth="0.8" />
    {/* Peak meter columns */}
    <rect x="14.5" y="34" width="3.8" height="12.5" rx="1" fill="url(#wpa-bar)" />
    <rect x="20.1" y="27" width="3.8" height="19.5" rx="1" fill="url(#wpa-bar)" />
    <rect x="25.7" y="22.5" width="3.8" height="24" rx="1" fill="url(#wpa-bar)" />
    <rect x="31.3" y="18.2" width="3.8" height="28.3" rx="1" fill="url(#wpa-bar)" />
    <rect x="36.9" y="25" width="3.8" height="21.5" rx="1" fill="url(#wpa-bar)" />
    <rect x="42.5" y="31" width="3.8" height="15.5" rx="1" fill="url(#wpa-bar)" />
    {/* Peak-hold white caps */}
    <rect x="14.5" y="31" width="3.8" height="1.5" rx="0.7" fill="#FFFFFF" />
    <rect x="20.1" y="23.5" width="3.8" height="1.5" rx="0.7" fill="#FFFFFF" />
    <rect x="25.7" y="19.8" width="3.8" height="1.5" rx="0.7" fill="#FFFFFF" />
    <rect x="31.3" y="15.5" width="3.8" height="1.6" rx="0.7" fill="#EF4444" />
    <rect x="36.9" y="22.2" width="3.8" height="1.5" rx="0.7" fill="#FFFFFF" />
    <rect x="42.5" y="27.5" width="3.8" height="1.5" rx="0.7" fill="#FFFFFF" />
    {/* Clipping indicator LED */}
    <circle cx="49" cy="17" r="1.8" fill="#EF4444" />
    <rect x="6.6" y="6.6" width="50.8" height="48.8" rx="10.4" stroke="#FFFFFF" strokeOpacity="0.1" strokeWidth="0.8" />
    <g transform="translate(8, 44)">
      <rect x="0" y="0" width="12" height="12" rx="2.5" fill="#FFFFFF" stroke="#1E293B" strokeWidth="0.8" />
      <path d="M3 8.8c0-2.6 1.7-4.1 4.4-4.1V3l2.7 2.5L7.4 8V6.3c-1.8 0-2.9.8-3.4 2.5H3z" fill="#0078D7" />
    </g>
  </svg>
);
