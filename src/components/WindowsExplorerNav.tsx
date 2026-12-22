import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useCloudSync } from '../context/CloudSyncContext';
import { usePlayer } from '../context/PlayerContext';
import { useGoogleDrive } from '../context/GoogleDriveContext';
import { onDrivePanelEvent } from '../services/drivePanelEvents';
import { loadCloudPlaylists, type CloudQueuePlaylist } from '../services/drivePanelsHelper';
import { DRIVE_FOLDER_TREE, formatStorageBytes, type DriveFolderKey } from '../services/driveSyncEngine';
import {
  getMountedDiskFolders,
  listDirectoryLevel,
  subscribeMountedDiskFolders,
  type DiskRootFolder,
} from '../services/explorerSessionStore';
import { WinFolderIcon, WinMusicFolderIcon } from './explorer/ExplorerIcons';

export type WindowsExplorerItemId =
  | 'this-pc'
  | 'downloads'
  | 'documents'
  | 'desktop'
  | 'pictures'
  | 'music'
  | '3d-objects'
  | 'videos'
  | 'drive-c'
  | 'drive-d';

export interface ExplorerSubfolderNode {
  key: string;
  label: string;
  targetFolder: WindowsExplorerItemId;
  subPath?: string;
  isMusic?: boolean;
  children?: ExplorerSubfolderNode[];
}

interface WindowsExplorerNavProps {
  collapsed?: boolean;
  activeId?: WindowsExplorerItemId | null;
  activeSub?: string | null;
  onSelect?: (id: WindowsExplorerItemId, sub?: string) => void;
}

const ThisPcIcon: React.FC = () => (
  <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true" className="w-9 h-9 shrink-0 drop-shadow-[0_2px_5px_rgba(0,0,0,0.65)]">
    <defs>
      <linearGradient id="w10-pc-bezel" x1="4" y1="6" x2="44" y2="34" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#5C6C7D" />
        <stop offset="0.4" stopColor="#263342" />
        <stop offset="1" stopColor="#0D141D" />
      </linearGradient>
      <linearGradient id="w10-pc-screen" x1="6" y1="8" x2="42" y2="31" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#053875" />
        <stop offset="0.42" stopColor="#0E7AE6" />
        <stop offset="0.78" stopColor="#16A3F5" />
        <stop offset="1" stopColor="#04224A" />
      </linearGradient>
      <radialGradient id="w10-pc-glow" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(27 18) rotate(130) scale(20 15)">
        <stop offset="0" stopColor="#9CE4FF" stopOpacity="0.92" />
        <stop offset="0.45" stopColor="#26A6FF" stopOpacity="0.48" />
        <stop offset="1" stopColor="#052C66" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="w10-pc-neck" x1="20" y1="33" x2="28" y2="39" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#6D7A87" />
        <stop offset="0.5" stopColor="#DCE4EC" />
        <stop offset="1" stopColor="#596470" />
      </linearGradient>
      <linearGradient id="w10-pc-base" x1="13" y1="38" x2="35" y2="41.5" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#A9B4C0" />
        <stop offset="0.5" stopColor="#E6EDF4" />
        <stop offset="1" stopColor="#778492" />
      </linearGradient>
    </defs>
    <ellipse cx="24" cy="42.2" rx="13.5" ry="1.9" fill="#000" fillOpacity="0.55" />
    <path d="M20.3 33h7.4l1.1 6h-9.6l1.1-6z" fill="url(#w10-pc-neck)" />
    <path d="M13 39.2c0-.85.68-1.5 1.55-1.5h18.9c.87 0 1.55.65 1.55 1.5v.9c0 .68-.55 1.25-1.25 1.25h-19.5c-.7 0-1.25-.57-1.25-1.25v-.9z" fill="url(#w10-pc-base)" />
    <path d="M14.2 38.4h19.6" stroke="#FFF" strokeWidth="0.7" strokeOpacity="0.8" />
    <rect x="3.8" y="6.2" width="40.4" height="27.4" rx="2.4" fill="url(#w10-pc-bezel)" stroke="#7EA4C7" strokeWidth="0.75" strokeOpacity="0.55" />
    <path d="M6 6.8h36" stroke="#D7E9FA" strokeWidth="0.65" strokeOpacity="0.45" />
    <rect x="5.8" y="8.2" width="36.4" height="23" rx="0.9" fill="#041529" />
    <rect x="6.3" y="8.7" width="35.4" height="22" rx="0.65" fill="url(#w10-pc-screen)" />
    <rect x="6.3" y="8.7" width="35.4" height="22" rx="0.65" fill="url(#w10-pc-glow)" />
    <path d="M22.3 13.7l6.2-1.15v6.45h-6.2V13.7zM29.5 12.35l8.2-1.5v8.15h-8.2v-6.65zM22.3 19.95h6.2v6.45l-6.2-1.15v-5.3zM29.5 19.95h8.2v8.15l-8.2-1.5v-6.65z" fill="#DFF6FF" fillOpacity="0.65" />
    <path d="M6.3 8.7h20.5L13 30.7H6.3V8.7z" fill="#FFF" fillOpacity="0.14" />
    <rect x="3.8" y="31.2" width="40.4" height="2.4" rx="0.9" fill="#18222E" />
    <circle cx="24" cy="32.4" r="1.4" fill="#38BDF8" fillOpacity="0.28" />
    <circle cx="24" cy="32.4" r="0.7" fill="#7CE3FF" />
  </svg>
);

const DownloadsIcon: React.FC = () => (
  <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true" className="w-9 h-9 shrink-0 drop-shadow-[0_2px_5px_rgba(0,0,0,0.65)]">
    <defs>
      <linearGradient id="w10-dl-arrow-l" x1="15" y1="6" x2="26" y2="33" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#8BF0FF" />
        <stop offset="0.45" stopColor="#1CA8FF" />
        <stop offset="1" stopColor="#0055C4" />
      </linearGradient>
      <linearGradient id="w10-dl-arrow-r" x1="24" y1="6" x2="36" y2="33" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#3BC5FF" />
        <stop offset="0.55" stopColor="#0C7CE0" />
        <stop offset="1" stopColor="#003D94" />
      </linearGradient>
      <linearGradient id="w10-dl-tray" x1="8" y1="30" x2="40" y2="42" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#2687E8" />
        <stop offset="0.5" stopColor="#0F63C7" />
        <stop offset="1" stopColor="#063B85" />
      </linearGradient>
      <radialGradient id="w10-dl-bounce" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(24 35.5) scale(10 4)">
        <stop offset="0" stopColor="#7AD8FF" stopOpacity="0.65" />
        <stop offset="1" stopColor="#0F63C7" stopOpacity="0" />
      </radialGradient>
    </defs>
    <ellipse cx="24" cy="42.2" rx="15.5" ry="1.9" fill="#000" fillOpacity="0.55" />
    <path d="M7.5 31.2c0-.85.68-1.55 1.55-1.55h2.2c.85 0 1.55.7 1.55 1.55V36h22.4v-4.8c0-.85.7-1.55 1.55-1.55h2.2c.87 0 1.55.7 1.55 1.55v6.9c0 1.75-1.4 3.15-3.15 3.15h-26.7c-1.75 0-3.15-1.4-3.15-3.15v-6.9z" fill="url(#w10-dl-tray)" stroke="#72D0FF" strokeWidth="0.7" strokeOpacity="0.65" />
    <rect x="11.5" y="34" width="25" height="4.5" rx="1" fill="url(#w10-dl-bounce)" />
    <path d="M10.8 36.2h26.4" stroke="#A6E4FF" strokeWidth="0.8" strokeOpacity="0.55" />
    <path d="M19.8 6.2h8.4c.72 0 1.3.58 1.3 1.3V19.6h5.55c1.12 0 1.68 1.36.88 2.16L24.92 32.75a1.3 1.3 0 0 1-1.84 0L12.07 21.76c-.8-.8-.24-2.16.88-2.16h5.55V7.5c0-.72.58-1.3 1.3-1.3z" fill="url(#w10-dl-arrow-l)" stroke="#BFF3FF" strokeWidth="0.65" strokeOpacity="0.75" />
    <path d="M24 6.2h4.2c.72 0 1.3.58 1.3 1.3V19.6h5.55c1.12 0 1.68 1.36.88 2.16L24 33.68V6.2z" fill="url(#w10-dl-arrow-r)" />
    <rect x="20.1" y="7.1" width="2.8" height="13.1" rx="0.9" fill="#FFF" fillOpacity="0.34" />
    <path d="M20.2 6.8h7.6" stroke="#FFFFFF" strokeWidth="0.75" strokeOpacity="0.75" strokeLinecap="round" />
  </svg>
);

const DocumentsIcon: React.FC = () => (
  <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true" className="w-9 h-9 shrink-0 drop-shadow-[0_2px_5px_rgba(0,0,0,0.6)]">
    <defs>
      <linearGradient id="w10-doc-back" x1="13" y1="8" x2="39" y2="43" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#DCE6F2" />
        <stop offset="1" stopColor="#94A8BE" />
      </linearGradient>
      <linearGradient id="w10-doc-sheet" x1="9" y1="5" x2="38" y2="43" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#FFFFFF" />
        <stop offset="0.6" stopColor="#F1F6FC" />
        <stop offset="1" stopColor="#CFDCEA" />
      </linearGradient>
      <linearGradient id="w10-doc-fold" x1="28.5" y1="5" x2="37.5" y2="14.5" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#F2F7FC" />
        <stop offset="1" stopColor="#9FB5CC" />
      </linearGradient>
      <linearGradient id="w10-doc-bar" x1="12.5" y1="13" x2="26.5" y2="16" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#0A75E3" />
        <stop offset="1" stopColor="#3CB7FF" />
      </linearGradient>
    </defs>
    <rect x="12.8" y="7.8" width="27.4" height="35.6" rx="1.8" fill="url(#w10-doc-back)" stroke="#8AA0B7" strokeWidth="0.55" strokeOpacity="0.65" />
    <path d="M9.3 5.2h19.6l9.1 9.1v26.9c0 1.15-.92 2.1-2.08 2.1H9.3c-1.15 0-2.08-.95-2.08-2.1V7.3c0-1.15.93-2.1 2.08-2.1z" fill="url(#w10-doc-sheet)" stroke="#9BB2C9" strokeWidth="0.65" />
    <path d="M28.6 14.3h9.4l-9.4 4.2v-4.2z" fill="#6F88A3" fillOpacity="0.28" />
    <path d="M28.9 5.2l9.1 9.1h-7c-1.15 0-2.1-.94-2.1-2.1v-7z" fill="url(#w10-doc-fold)" stroke="#8DA4BC" strokeWidth="0.5" />
    <rect x="12.4" y="12.8" width="13.4" height="3.1" rx="0.9" fill="url(#w10-doc-bar)" />
    <rect x="12.4" y="19.3" width="20.4" height="2" rx="0.8" fill="#167BE0" fillOpacity="0.92" />
    <rect x="12.4" y="23.9" width="20.4" height="1.9" rx="0.8" fill="#2A91EA" fillOpacity="0.82" />
    <rect x="12.4" y="28.5" width="15.2" height="1.9" rx="0.8" fill="#3E9EEF" fillOpacity="0.72" />
    <rect x="12.4" y="33.1" width="19.2" height="1.9" rx="0.8" fill="#6BB3F0" fillOpacity="0.72" />
    <rect x="12.4" y="37.6" width="11.5" height="1.7" rx="0.75" fill="#8CC4F5" fillOpacity="0.68" />
    <path d="M8.4 6.1h19.6" stroke="#FFFFFF" strokeWidth="0.8" strokeOpacity="0.9" />
  </svg>
);

const DesktopIcon: React.FC = () => (
  <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true" className="w-9 h-9 shrink-0 drop-shadow-[0_2px_5px_rgba(0,0,0,0.65)]">
    <defs>
      <linearGradient id="w10-desk-wall" x1="6" y1="8" x2="42" y2="31" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#083D80" />
        <stop offset="0.48" stopColor="#128AE8" />
        <stop offset="0.85" stopColor="#0AB0B0" />
        <stop offset="1" stopColor="#065E70" />
      </linearGradient>
      <linearGradient id="w10-desk-bezel" x1="4" y1="6.5" x2="44" y2="34" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#657382" />
        <stop offset="0.45" stopColor="#262E38" />
        <stop offset="1" stopColor="#0E1318" />
      </linearGradient>
      <linearGradient id="w10-desk-stand" x1="20" y1="33" x2="28" y2="41" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#778491" />
        <stop offset="0.5" stopColor="#DCE4EC" />
        <stop offset="1" stopColor="#5D6773" />
      </linearGradient>
    </defs>
    <ellipse cx="24" cy="42.2" rx="13.5" ry="1.9" fill="#000" fillOpacity="0.55" />
    <path d="M20.3 33.4h7.4l1.1 5.6h-9.6l1.1-5.6z" fill="url(#w10-desk-stand)" />
    <rect x="13" y="38.1" width="22" height="3.3" rx="1.3" fill="#9AA7B4" />
    <path d="M14.2 38.7h19.6" stroke="#FFFFFF" strokeWidth="0.7" strokeOpacity="0.75" />
    <rect x="3.8" y="6.4" width="40.4" height="27.2" rx="2.2" fill="url(#w10-desk-bezel)" stroke="#8192A3" strokeWidth="0.7" strokeOpacity="0.55" />
    <rect x="5.9" y="8.5" width="36.2" height="22.8" rx="0.8" fill="url(#w10-desk-wall)" />
    <path d="M5.9 27l10.2-9 7.8 6.4 7.2-5.4 11 7.8v4.5H5.9V27z" fill="#06284F" fillOpacity="0.48" />
    <path d="M16.1 18l3.1 2.7-3.4-0.8L16.1 18zM31.1 19l3.2 2.4-2.8-0.2L31.1 19z" fill="#9EE7FF" fillOpacity="0.35" />
    <rect x="8.3" y="10.8" width="4" height="3.4" rx="0.65" fill="#FFCE3A" />
    <rect x="8.3" y="15.8" width="4" height="3.4" rx="0.65" fill="#F2F8FF" />
    <rect x="8.3" y="20.8" width="4" height="3.4" rx="0.65" fill="#52E5FF" />
    <rect x="5.9" y="27.2" width="36.2" height="4.1" fill="#071321" fillOpacity="0.86" />
    <rect x="7.8" y="28.3" width="2.3" height="2" rx="0.35" fill="#3CC5FF" />
    <rect x="11.5" y="28.4" width="2.1" height="1.9" rx="0.35" fill="#FFFFFF" fillOpacity="0.9" />
    <rect x="14.9" y="28.4" width="2.1" height="1.9" rx="0.35" fill="#FFC83D" />
    <rect x="18.3" y="28.4" width="2.1" height="1.9" rx="0.35" fill="#3EE089" />
    <rect x="35" y="28.9" width="5.3" height="1" rx="0.5" fill="#E8F4FF" fillOpacity="0.65" />
    <path d="M5.9 8.5h18.5L11.2 31.3H5.9V8.5z" fill="#FFF" fillOpacity="0.12" />
  </svg>
);

const PicturesIcon: React.FC = () => (
  <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true" className="w-9 h-9 shrink-0 drop-shadow-[0_2px_5px_rgba(0,0,0,0.62)]">
    <defs>
      <linearGradient id="w10-pic-frame" x1="4" y1="8" x2="44" y2="41" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#FFFFFF" />
        <stop offset="0.65" stopColor="#E9EFF5" />
        <stop offset="1" stopColor="#B8C7D6" />
      </linearGradient>
      <linearGradient id="w10-pic-sky" x1="24" y1="10.5" x2="24" y2="29" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#0864CF" />
        <stop offset="0.55" stopColor="#3BB3FA" />
        <stop offset="0.88" stopColor="#BEEAFF" />
        <stop offset="1" stopColor="#FFE8BA" />
      </linearGradient>
      <radialGradient id="w10-pic-sun" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(15 17) scale(7.5)">
        <stop offset="0" stopColor="#FFFCE0" />
        <stop offset="0.48" stopColor="#FFD345" />
        <stop offset="1" stopColor="#FFA800" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="w10-pic-mtn1" x1="25" y1="19" x2="36" y2="38" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#2E968C" />
        <stop offset="1" stopColor="#124748" />
      </linearGradient>
      <linearGradient id="w10-pic-mtn2" x1="15" y1="19.5" x2="18" y2="38" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#42D172" />
        <stop offset="0.6" stopColor="#1FA352" />
        <stop offset="1" stopColor="#0E6334" />
      </linearGradient>
    </defs>
    <rect x="6" y="6.2" width="35" height="29" rx="2" transform="rotate(-4.5 6 6.2)" fill="#D3DEEA" stroke="#859BB0" strokeWidth="0.55" />
    <rect x="3.8" y="8.4" width="40.4" height="32.4" rx="2.4" fill="url(#w10-pic-frame)" stroke="#8BA1B6" strokeWidth="0.65" />
    <rect x="6.4" y="10.9" width="35.2" height="26.8" rx="0.9" fill="url(#w10-pic-sky)" />
    <circle cx="15" cy="17" r="7.5" fill="url(#w10-pic-sun)" />
    <circle cx="15" cy="17" r="3.45" fill="#FFF199" />
    <path d="M20.5 37.7l11-14.5 10.1 14.5H20.5z" fill="url(#w10-pic-mtn1)" />
    <path d="M31.5 23.2l10.1 14.5H32.2l-.7-14.5z" fill="#0B3234" fillOpacity="0.48" />
    <path d="M6.4 37.7l11.2-15.9 13.4 15.9H6.4z" fill="url(#w10-pic-mtn2)" />
    <path d="M17.6 21.8l13.4 15.9H18.1l-.5-15.9z" fill="#0B4F29" fillOpacity="0.44" />
    <path d="M6.4 10.9h17.5L10.2 37.7H6.4V10.9z" fill="#FFF" fillOpacity="0.16" />
  </svg>
);

const MusicIcon: React.FC = () => (
  <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true" className="w-9 h-9 shrink-0 drop-shadow-[0_2px_6px_rgba(0,0,0,0.68)]">
    <defs>
      <linearGradient id="w10-mus-body" x1="8" y1="7" x2="40" y2="41" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#8BF0FF" />
        <stop offset="0.32" stopColor="#1CA0FF" />
        <stop offset="0.7" stopColor="#0B5FD9" />
        <stop offset="1" stopColor="#07328C" />
      </linearGradient>
      <linearGradient id="w10-mus-beam" x1="17" y1="11" x2="40" y2="7" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#8AEBFF" />
        <stop offset="1" stopColor="#0B6EE0" />
      </linearGradient>
    </defs>
    <ellipse cx="14" cy="41.8" rx="6.2" ry="1.7" fill="#000" fillOpacity="0.55" />
    <ellipse cx="32.5" cy="38.8" rx="6.2" ry="1.7" fill="#000" fillOpacity="0.55" />
    <path d="M18.1 10.5l20.2-3.9c1-.2 1.9.58 1.9 1.6v23.2c0 3.1-3.15 5.65-7 5.65-3.48 0-6.3-2.08-6.3-4.65s2.82-4.65 6.3-4.65c1.38 0 2.66.33 3.7.9V13.7l-16.3 3.15v17.65c0 3.1-3.15 5.65-7 5.65-3.48 0-6.3-2.08-6.3-4.65s2.82-4.65 6.3-4.65c1.38 0 2.66.33 3.7.9V12.1c0-.77.54-1.44 1.3-1.6z" fill="url(#w10-mus-body)" stroke="#B0F0FF" strokeWidth="0.6" strokeOpacity="0.68" />
    <path d="M17.5 11.3l21.8-4.2v4.3l-21.8 4.2v-4.3z" fill="url(#w10-mus-beam)" />
    <ellipse cx="12.6" cy="33.8" rx="3.2" ry="1.4" transform="rotate(-14 12.6 33.8)" fill="#FFF" fillOpacity="0.46" />
    <ellipse cx="31.5" cy="30.8" rx="3.2" ry="1.4" transform="rotate(-14 31.5 30.8)" fill="#FFF" fillOpacity="0.46" />
    <path d="M18.6 12l19.4-3.75" stroke="#ECFAFF" strokeWidth="1.05" strokeLinecap="round" strokeOpacity="0.82" />
  </svg>
);

const Objects3DIcon: React.FC = () => (
  <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true" className="w-9 h-9 shrink-0 drop-shadow-[0_2px_6px_rgba(0,0,0,0.65)]">
    <defs>
      <linearGradient id="w10-3d-top" x1="8" y1="14" x2="40" y2="14" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#A9FCFF" />
        <stop offset="0.55" stopColor="#43E2F7" />
        <stop offset="1" stopColor="#16B7DB" />
      </linearGradient>
      <linearGradient id="w10-3d-left" x1="7" y1="15" x2="24" y2="43" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#1AC6E8" />
        <stop offset="0.55" stopColor="#0586B5" />
        <stop offset="1" stopColor="#00557D" />
      </linearGradient>
      <linearGradient id="w10-3d-right" x1="24" y1="24" x2="41" y2="39" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#0691BF" />
        <stop offset="0.6" stopColor="#005F8A" />
        <stop offset="1" stopColor="#003957" />
      </linearGradient>
    </defs>
    <ellipse cx="24" cy="43.2" rx="12" ry="2.1" fill="#000" fillOpacity="0.55" />
    <polygon points="24,4.6 41.4,14.5 24,24.4 6.6,14.5" fill="url(#w10-3d-top)" />
    <polygon points="6.6,14.5 24,24.4 24,43.4 6.6,33.5" fill="url(#w10-3d-left)" />
    <polygon points="41.4,14.5 24,24.4 24,43.4 41.4,33.5" fill="url(#w10-3d-right)" />
    <polygon points="24,4.6 32.8,9.5 24,24.4 15.2,9.5" fill="#FFF" fillOpacity="0.2" />
    <polygon points="6.6,14.5 16.5,20.2 13,37.2 6.6,33.5" fill="#63ECFF" fillOpacity="0.14" />
    <polyline points="6.6,14.5 24,24.4 41.4,14.5" stroke="#D1FCFF" strokeWidth="1.2" strokeOpacity="0.92" />
    <line x1="24" y1="24.4" x2="24" y2="43.4" stroke="#99F4FF" strokeWidth="1.05" strokeOpacity="0.78" />
    <polygon points="24,4.6 41.4,14.5 41.4,33.5 24,43.4 6.6,33.5 6.6,14.5" stroke="#B5FAFF" strokeWidth="0.65" strokeOpacity="0.58" />
  </svg>
);

const VideosIcon: React.FC = () => (
  <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true" className="w-9 h-9 shrink-0 drop-shadow-[0_2px_5px_rgba(0,0,0,0.68)]">
    <defs>
      <linearGradient id="w10-vid-body" x1="4" y1="8" x2="44" y2="40" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#5C6875" />
        <stop offset="0.45" stopColor="#2D3540" />
        <stop offset="1" stopColor="#14191F" />
      </linearGradient>
      <linearGradient id="w10-vid-frame" x1="12" y1="10" x2="36" y2="38" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#5AC8FF" />
        <stop offset="0.42" stopColor="#1384EB" />
        <stop offset="1" stopColor="#083F8F" />
      </linearGradient>
      <linearGradient id="w10-vid-sprocket" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#F2F6FA" />
        <stop offset="1" stopColor="#B6C4D4" />
      </linearGradient>
    </defs>
    <ellipse cx="24" cy="42.2" rx="16.2" ry="1.9" fill="#000" fillOpacity="0.55" />
    <rect x="3.8" y="7.8" width="40.4" height="32.4" rx="2.6" fill="url(#w10-vid-body)" stroke="#7A8A9C" strokeWidth="0.7" strokeOpacity="0.65" />
    <path d="M6 8.3h36" stroke="#C5D4E4" strokeWidth="0.6" strokeOpacity="0.45" />
    <rect x="11.8" y="10.4" width="24.4" height="27.2" rx="1.1" fill="url(#w10-vid-frame)" stroke="#92DCFF" strokeWidth="0.6" strokeOpacity="0.55" />
    <path d="M11.8 10.4h12.5L11.8 29V10.4z" fill="#FFF" fillOpacity="0.18" />
    <path d="M21 18l11.2 6.5L21 31V18z" fill="#021D42" fillOpacity="0.45" transform="translate(0.6 1)" />
    <path d="M20.5 17.3l11.2 6.7-11.2 6.7V17.3z" fill="#FFFFFF" />
    {[11.1, 17.85, 24.6, 31.35].map((y) => (
      <rect key={`l-${y}`} x="5.9" y={y} width="3.9" height="4.4" rx="0.85" fill="url(#w10-vid-sprocket)" stroke="#0E1318" strokeWidth="0.45" />
    ))}
    {[11.1, 17.85, 24.6, 31.35].map((y) => (
      <rect key={`r-${y}`} x="38.2" y={y} width="3.9" height="4.4" rx="0.85" fill="url(#w10-vid-sprocket)" stroke="#0E1318" strokeWidth="0.45" />
    ))}
  </svg>
);

const DriveCIcon: React.FC = () => (
  <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true" className="w-9 h-9 shrink-0 drop-shadow-[0_2px_5px_rgba(0,0,0,0.68)]">
    <defs>
      <linearGradient id="w10-dc-top" x1="10" y1="16" x2="38" y2="29" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#F8FAFC" />
        <stop offset="0.52" stopColor="#D1DAE4" />
        <stop offset="1" stopColor="#94A3B3" />
      </linearGradient>
      <linearGradient id="w10-dc-front" x1="4" y1="28.5" x2="44" y2="39" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#8E9AA8" />
        <stop offset="0.45" stopColor="#626D7A" />
        <stop offset="1" stopColor="#3E4752" />
      </linearGradient>
      <linearGradient id="w10-dc-slot" x1="8" y1="31.5" x2="30" y2="36" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#1B2128" />
        <stop offset="1" stopColor="#39424D" />
      </linearGradient>
      <radialGradient id="w10-dc-led" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(37.5 33.9) scale(5 3.5)">
        <stop offset="0" stopColor="#5CFF83" stopOpacity="0.6" />
        <stop offset="1" stopColor="#22C55E" stopOpacity="0" />
      </radialGradient>
    </defs>
    <ellipse cx="24" cy="40.8" rx="18.2" ry="2.2" fill="#000" fillOpacity="0.6" />
    <path d="M10.7 18.4c.35-1.16 1.42-1.95 2.63-1.95h21.34c1.21 0 2.28.79 2.63 1.95L43 29H5l5.7-10.6z" fill="url(#w10-dc-top)" stroke="#FFFFFF" strokeWidth="0.65" strokeOpacity="0.78" />
    <path d="M11.6 20h24.8l1.2 2.2H10.4L11.6 20z" fill="#FFF" fillOpacity="0.28" />
    <rect x="4.3" y="28.6" width="39.4" height="10.5" rx="1.9" fill="url(#w10-dc-front)" stroke="#DDE6F0" strokeWidth="0.55" strokeOpacity="0.5" />
    <line x1="6" y1="29.35" x2="42" y2="29.35" stroke="#FFFFFF" strokeWidth="0.8" strokeOpacity="0.55" />
    <rect x="7.4" y="31.7" width="24.2" height="4.4" rx="1.1" fill="url(#w10-dc-slot)" stroke="#14191F" strokeWidth="0.55" />
    <rect x="33.2" y="31.2" width="8.6" height="5.4" fill="url(#w10-dc-led)" />
    <rect x="34.5" y="32.7" width="6" height="2.4" rx="1.2" fill="#2CE35A" stroke="#B6FFCA" strokeWidth="0.5" />
    <g transform="translate(15.5, 3.8) scale(0.72)">
      <path d="M1 3.5L11 2v9H1V3.5z" fill="#00AEF7" />
      <path d="M12.2 1.8L23 0v11H12.2V1.8z" fill="#81C700" />
      <path d="M1 12.2h10v9L1 19.6v-7.4z" fill="#FFC107" />
      <path d="M12.2 12.2H23v11l-10.8-1.8v-9.2z" fill="#F95324" />
    </g>
  </svg>
);

const DriveDIcon: React.FC = () => (
  <svg width="36" height="36" viewBox="0 0 48 48" fill="none" aria-hidden="true" className="w-9 h-9 shrink-0 drop-shadow-[0_2px_5px_rgba(0,0,0,0.68)]">
    <defs>
      <linearGradient id="w10-dd-top" x1="10" y1="14" x2="38" y2="29" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#F5F8FB" />
        <stop offset="0.5" stopColor="#C8D3DF" />
        <stop offset="1" stopColor="#8E9DAD" />
      </linearGradient>
      <linearGradient id="w10-dd-front" x1="4" y1="28.5" x2="44" y2="39" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#8692A0" />
        <stop offset="0.45" stopColor="#5D6875" />
        <stop offset="1" stopColor="#3B444F" />
      </linearGradient>
      <linearGradient id="w10-dd-slot" x1="8" y1="31.5" x2="30" y2="36" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#1B2128" />
        <stop offset="1" stopColor="#38424D" />
      </linearGradient>
      <radialGradient id="w10-dd-led" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(37.5 33.9) scale(5 3.5)">
        <stop offset="0" stopColor="#65D6FF" stopOpacity="0.6" />
        <stop offset="1" stopColor="#0EA5E9" stopOpacity="0" />
      </radialGradient>
    </defs>
    <ellipse cx="24" cy="40.8" rx="18.2" ry="2.2" fill="#000" fillOpacity="0.6" />
    <path d="M10.7 17.5c.35-1.16 1.42-1.95 2.63-1.95h21.34c1.21 0 2.28.79 2.63 1.95L43 29H5l5.7-11.5z" fill="url(#w10-dd-top)" stroke="#FFFFFF" strokeWidth="0.65" strokeOpacity="0.78" />
    <line x1="13.5" y1="19.3" x2="34.5" y2="19.3" stroke="#7A8899" strokeWidth="1.2" strokeLinecap="round" strokeOpacity="0.6" />
    <line x1="11.8" y1="22.6" x2="36.2" y2="22.6" stroke="#FFFFFF" strokeWidth="0.9" strokeLinecap="round" strokeOpacity="0.58" />
    <line x1="10.2" y1="25.5" x2="37.8" y2="25.5" stroke="#7A8899" strokeWidth="0.85" strokeLinecap="round" strokeOpacity="0.45" />
    <rect x="4.3" y="28.6" width="39.4" height="10.5" rx="1.9" fill="url(#w10-dd-front)" stroke="#D9E2EC" strokeWidth="0.55" strokeOpacity="0.5" />
    <line x1="6" y1="29.35" x2="42" y2="29.35" stroke="#FFFFFF" strokeWidth="0.8" strokeOpacity="0.55" />
    <rect x="7.4" y="31.7" width="24.2" height="4.4" rx="1.1" fill="url(#w10-dd-slot)" stroke="#14191F" strokeWidth="0.55" />
    <rect x="33.2" y="31.2" width="8.6" height="5.4" fill="url(#w10-dd-led)" />
    <rect x="34.5" y="32.7" width="6" height="2.4" rx="1.2" fill="#32C5FF" stroke="#C2EEFF" strokeWidth="0.5" />
  </svg>
);

export const EXPLORER_ITEMS: ReadonlyArray<{
  id: WindowsExplorerItemId;
  label: string;
  Icon: React.FC;
}> = [
  { id: 'desktop', label: 'Escritorio', Icon: DesktopIcon },
  { id: 'this-pc', label: 'Este equipo', Icon: ThisPcIcon },
  { id: 'downloads', label: 'Descargas', Icon: DownloadsIcon },
  { id: 'documents', label: 'Documentos', Icon: DocumentsIcon },
  { id: 'pictures', label: 'Imágenes', Icon: PicturesIcon },
  { id: 'music', label: 'Música', Icon: MusicIcon },
  { id: '3d-objects', label: 'Objetos 3D', Icon: Objects3DIcon },
  { id: 'videos', label: 'Vídeos', Icon: VideosIcon },
  { id: 'drive-c', label: 'Disco local (C:)', Icon: DriveCIcon },
  { id: 'drive-d', label: 'Disco local (D:)', Icon: DriveDIcon },
];

function buildDriveFolderSubtree(parentKey: DriveFolderKey): ExplorerSubfolderNode[] {
  return DRIVE_FOLDER_TREE.filter((def) => def.parentKey === parentKey).map((def) => {
    const children = buildDriveFolderSubtree(def.key);
    return {
      key: `drive-c:drive-files/${def.key}`,
      label: def.name,
      targetFolder: 'drive-c' as WindowsExplorerItemId,
      subPath: `drive-files/${def.key}`,
      isMusic: def.key === 'media_music' || def.key === 'projects_audio',
      children: children.length > 0 ? children : undefined,
    };
  });
}

function buildDiskSubtree(
  folderId: string,
  files: DiskRootFolder['files'],
  currentPath: string,
  depth = 0
): ExplorerSubfolderNode[] {
  if (depth >= 4) return [];
  const level = listDirectoryLevel(files, currentPath);
  return level.folders.map((sub) => ({
    key: `drive-c:disk/${folderId}/${sub.path}`,
    label: sub.name,
    targetFolder: 'drive-c',
    subPath: `disk/${folderId}/${sub.path}`,
    isMusic: true,
    children:
      sub.subfolderCount > 0
        ? buildDiskSubtree(folderId, files, sub.path, depth + 1)
        : undefined,
  }));
}

export function getDefaultSubfoldersForItem(id: WindowsExplorerItemId): ExplorerSubfolderNode[] {
  switch (id) {
    case 'desktop':
      return [
        { key: 'desktop:shortcuts', label: 'Accesos directos', targetFolder: 'desktop', subPath: 'shortcuts' },
        { key: 'desktop:dj-projects', label: 'Proyectos DJ', targetFolder: 'desktop', subPath: 'dj-projects', isMusic: true },
        { key: 'desktop:temp', label: 'Temporales', targetFolder: 'desktop', subPath: 'temp' },
      ];
    case 'this-pc':
      return [
        { key: 'this-pc:downloads', label: 'Descargas', targetFolder: 'downloads' },
        { key: 'this-pc:documents', label: 'Documentos', targetFolder: 'documents' },
        { key: 'this-pc:desktop', label: 'Escritorio', targetFolder: 'desktop' },
        { key: 'this-pc:pictures', label: 'Imágenes', targetFolder: 'pictures' },
        { key: 'this-pc:music', label: 'Música', targetFolder: 'music', isMusic: true },
        { key: 'this-pc:3d-objects', label: 'Objetos 3D', targetFolder: '3d-objects' },
        { key: 'this-pc:videos', label: 'Vídeos', targetFolder: 'videos' },
        { key: 'this-pc:drive-c', label: 'Disco local (C:)', targetFolder: 'drive-c' },
        { key: 'this-pc:drive-d', label: 'Disco local (D:)', targetFolder: 'drive-d' },
      ];
    case 'downloads':
      return [
        { key: 'downloads:audio', label: 'Audios recientes', targetFolder: 'downloads', subPath: 'audio', isMusic: true },
        { key: 'downloads:folders', label: 'Carpetas y playlists', targetFolder: 'downloads', subPath: 'folders' },
        { key: 'downloads:today', label: 'Hoy', targetFolder: 'downloads', subPath: 'today' },
        { key: 'downloads:this-week', label: 'Esta semana', targetFolder: 'downloads', subPath: 'this-week' },
      ];
    case 'documents':
      return [
        { key: 'documents:exports', label: 'Listas exportadas', targetFolder: 'documents', subPath: 'exports' },
        { key: 'documents:lyrics', label: 'Letras y notas', targetFolder: 'documents', subPath: 'lyrics' },
        { key: 'documents:templates', label: 'Plantillas DJ', targetFolder: 'documents', subPath: 'templates' },
      ];
    case 'pictures':
      return [
        { key: 'pictures:covers', label: 'Portadas', targetFolder: 'pictures', subPath: 'covers' },
        { key: 'pictures:artists', label: 'Fotos de artistas', targetFolder: 'pictures', subPath: 'artists' },
        { key: 'pictures:wallpapers', label: 'Fondos', targetFolder: 'pictures', subPath: 'wallpapers' },
      ];
    case 'music':
      return [
        { key: 'music:by-artist', label: 'Artistas', targetFolder: 'music', subPath: 'by-artist', isMusic: true },
        { key: 'music:by-album', label: 'Álbumes', targetFolder: 'music', subPath: 'by-album', isMusic: true },
        { key: 'music:by-genre', label: 'Géneros', targetFolder: 'music', subPath: 'by-genre', isMusic: true },
        { key: 'music:catalog', label: 'Catálogo', targetFolder: 'music', subPath: 'catalog', isMusic: true },
        { key: 'music:playlists', label: 'Playlists', targetFolder: 'music', subPath: 'playlists', isMusic: true },
        { key: 'music:liked', label: 'Favoritas', targetFolder: 'music', subPath: 'liked', isMusic: true },
        { key: 'music:downloads', label: 'Descargas', targetFolder: 'music', subPath: 'downloads' },
        { key: 'music:history', label: 'Historial', targetFolder: 'music', subPath: 'history' },
        { key: 'music:dj-sets', label: 'Sets DJ', targetFolder: 'music', subPath: 'dj-sets', isMusic: true },
        { key: 'music:waveform', label: 'Forma de Onda', targetFolder: 'music', subPath: 'waveform' },
      ];
    case '3d-objects':
      return [
        { key: '3d-objects:visuals', label: 'Visuales', targetFolder: '3d-objects', subPath: 'visuals' },
        { key: '3d-objects:models', label: 'Modelos', targetFolder: '3d-objects', subPath: 'models' },
        { key: '3d-objects:scenes', label: 'Escenas', targetFolder: '3d-objects', subPath: 'scenes' },
      ];
    case 'videos':
      return [
        { key: 'videos:clips', label: 'Clips DJ', targetFolder: 'videos', subPath: 'clips' },
        { key: 'videos:recordings', label: 'Grabaciones', targetFolder: 'videos', subPath: 'recordings' },
        { key: 'videos:loops', label: 'Fondos animados', targetFolder: 'videos', subPath: 'loops' },
        { key: 'videos:projects-video', label: 'Proyectos Video', targetFolder: 'videos', subPath: 'projects-video' },
      ];
    case 'drive-c':
      return [
        {
          key: 'drive-c:library',
          label: 'Música guardada',
          targetFolder: 'drive-c',
          subPath: 'library',
          isMusic: true,
          children: [
            { key: 'drive-c:library/all', label: 'Todas las pistas', targetFolder: 'drive-c', subPath: 'library/all', isMusic: true },
            { key: 'drive-c:library/by-artist', label: 'Por artista', targetFolder: 'drive-c', subPath: 'library/by-artist', isMusic: true },
            { key: 'drive-c:library/by-genre', label: 'Por género', targetFolder: 'drive-c', subPath: 'library/by-genre', isMusic: true },
          ],
        },
        { key: 'drive-c:playlists', label: 'Playlists locales', targetFolder: 'drive-c', subPath: 'playlists', isMusic: true },
      ];
    case 'drive-d':
      return [
        { key: 'drive-d:backups', label: 'Respaldos', targetFolder: 'drive-d', subPath: 'backups' },
        { key: 'drive-d:archive', label: 'Archivo de audio', targetFolder: 'drive-d', subPath: 'archive', isMusic: true },
        { key: 'drive-d:exports', label: 'Mezclas exportadas', targetFolder: 'drive-d', subPath: 'exports', isMusic: true },
      ];
  }
}

export const WindowsExplorerNav: React.FC<WindowsExplorerNavProps> = ({
  collapsed = false,
  activeId,
  activeSub,
  onSelect,
}) => {
  const { localTracks, localPlaylists } = usePlayer();
  const { cloudUser } = useCloudSync();
  const drive = useGoogleDrive();
  const uid = cloudUser?.uid || 'local';
  const [selectedId, setSelectedId] = useState<WindowsExplorerItemId>('this-pc');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [mountedFolders, setMountedFolders] = useState<DiskRootFolder[]>(() => getMountedDiskFolders());
  const [cloudPlaylists, setCloudPlaylists] = useState<CloudQueuePlaylist[]>(() => loadCloudPlaylists(uid));

  useEffect(() => {
    setCloudPlaylists(loadCloudPlaylists(uid));
    return onDrivePanelEvent('playlists_changed', (payload) => {
      if (payload.uid === uid) {
        setCloudPlaylists(loadCloudPlaylists(uid));
      }
    });
  }, [uid]);

  const driveQuota = useMemo(() => {
    if (!drive.connected || !drive.accountStatus?.storageQuota) return null;
    const q = drive.accountStatus.storageQuota;
    const usage = Number(q.usage || 0) || 0;
    const limit = Number(q.limit || 0) || 0;
    const usageInDrive = Number(q.usageInDrive || 0) || 0;
    const usageInTrash = Number(q.usageInDriveTrash || 0) || 0;
    const percent = limit > 0 ? Math.min(100, Math.round((usage / limit) * 1000) / 10) : 0;
    return { usage, limit, usageInDrive, usageInTrash, percent };
  }, [drive.connected, drive.accountStatus?.storageQuota]);

  useEffect(() => {
    return subscribeMountedDiskFolders(() => {
      setMountedFolders([...getMountedDiskFolders()]);
    });
  }, []);

  const currentId = activeId !== undefined ? activeId : selectedId;
  const currentSub = activeSub || undefined;

  useEffect(() => {
    if (currentId === 'drive-c' && currentSub) {
      setExpandedKeys((prev) => {
        const next: Record<string, boolean> = { ...prev, 'drive-c': true };
        if (currentSub.startsWith('drive-files/')) {
          next['drive-c:drive-files'] = true;
        } else if (currentSub.startsWith('library/')) {
          next['drive-c:library'] = true;
        } else if (currentSub.startsWith('playlists/')) {
          next['drive-c:playlists'] = true;
        }
        return next;
      });
    }
  }, [currentId, currentSub]);

  const artistNames = useMemo(() => {
    const set = new Set<string>();
    for (const tr of localTracks) {
      const a = (tr.artist || '').trim();
      if (a) set.add(a);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es')).slice(0, 30);
  }, [localTracks]);

  const genreNames = useMemo(() => {
    const set = new Set<string>();
    for (const tr of localTracks) {
      const g = (tr.genre || '').trim();
      if (g) set.add(g);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es')).slice(0, 30);
  }, [localTracks]);

  const driveFilesSubtree = useMemo(() => buildDriveFolderSubtree('root'), []);

  const mountedDiskNodes = useMemo<ExplorerSubfolderNode[]>(
    () =>
      mountedFolders.map((mf) => ({
        key: `drive-c:disk/${mf.id}`,
        label: mf.name,
        targetFolder: 'drive-c' as WindowsExplorerItemId,
        subPath: `disk/${mf.id}`,
        isMusic: true,
        children: buildDiskSubtree(mf.id, mf.files, ''),
      })),
    [mountedFolders]
  );

  const treeByItem = useMemo(() => {
    const map: Record<WindowsExplorerItemId, ExplorerSubfolderNode[]> = {
      desktop: getDefaultSubfoldersForItem('desktop'),
      'this-pc': getDefaultSubfoldersForItem('this-pc'),
      downloads: getDefaultSubfoldersForItem('downloads'),
      documents: getDefaultSubfoldersForItem('documents'),
      pictures: getDefaultSubfoldersForItem('pictures'),
      music: getDefaultSubfoldersForItem('music').map((node) => {
        if (node.subPath === 'by-artist' && artistNames.length > 0) {
          return {
            ...node,
            children: artistNames.map((a) => ({
              key: `music:artist:${a}`,
              label: a,
              targetFolder: 'music',
              subPath: `artist:${a}`,
              isMusic: true,
            })),
          };
        }
        if (node.subPath === 'by-genre' && genreNames.length > 0) {
          return {
            ...node,
            children: genreNames.map((g) => ({
              key: `music:genre:${g}`,
              label: g,
              targetFolder: 'music',
              subPath: `genre:${g}`,
              isMusic: true,
            })),
          };
        }
        if (node.subPath === 'playlists') {
          const cloudNodes: ExplorerSubfolderNode[] = cloudPlaylists.map((cp) => ({
            key: `music:cloud-playlist:${cp.id}`,
            label: cp.name,
            targetFolder: 'music',
            subPath: `cloud-playlist:${cp.id}`,
            isMusic: true,
          }));
          const localNodes: ExplorerSubfolderNode[] = localPlaylists.map((pl) => ({
            key: `music:playlist:${pl.id}`,
            label: pl.name,
            targetFolder: 'music',
            subPath: `playlist:${pl.id}`,
            isMusic: true,
          }));
          const combined = [...cloudNodes, ...localNodes];
          if (combined.length > 0) {
            return {
              ...node,
              children: combined,
            };
          }
        }
        return node;
      }),
      '3d-objects': getDefaultSubfoldersForItem('3d-objects'),
      videos: getDefaultSubfoldersForItem('videos'),
      'drive-c': [
        {
          key: 'drive-c:drive-vault',
          label: 'Music Vault',
          targetFolder: 'drive-c',
          subPath: 'drive-vault',
          isMusic: true,
        },
        {
          key: 'drive-c:drive-sync',
          label: 'Cloud Sync',
          targetFolder: 'drive-c',
          subPath: 'drive-sync',
        },
        {
          key: 'drive-c:drive-queue',
          label: 'Playlist Queue Manager',
          targetFolder: 'drive-c',
          subPath: 'drive-queue',
          isMusic: true,
        },
        {
          key: 'drive-c:drive-files',
          label: 'Archivos y Carpetas',
          targetFolder: 'drive-c',
          subPath: 'drive-files',
          children: driveFilesSubtree,
        },
        {
          key: 'drive-c:drive-backups',
          label: 'Respaldos',
          targetFolder: 'drive-c',
          subPath: 'drive-backups',
        },
        {
          key: 'drive-c:drive-conflicts',
          label: 'Conflictos',
          targetFolder: 'drive-c',
          subPath: 'drive-conflicts',
        },
        {
          key: 'drive-c:drive-history',
          label: 'Historial',
          targetFolder: 'drive-c',
          subPath: 'drive-history',
        },
        {
          key: 'drive-c:library',
          label: 'Música guardada',
          targetFolder: 'drive-c',
          subPath: 'library',
          isMusic: true,
          children: [
            {
              key: 'drive-c:library/all',
              label: 'Todas las pistas',
              targetFolder: 'drive-c',
              subPath: 'library/all',
              isMusic: true,
            },
            {
              key: 'drive-c:library/by-artist',
              label: 'Por artista',
              targetFolder: 'drive-c',
              subPath: 'library/by-artist',
              isMusic: true,
              children: artistNames.map((a) => ({
                key: `drive-c:library/artist:${a}`,
                label: a,
                targetFolder: 'drive-c',
                subPath: `library/artist:${a}`,
                isMusic: true,
              })),
            },
            {
              key: 'drive-c:library/by-genre',
              label: 'Por género',
              targetFolder: 'drive-c',
              subPath: 'library/by-genre',
              isMusic: true,
              children: genreNames.map((g) => ({
                key: `drive-c:library/genre:${g}`,
                label: g,
                targetFolder: 'drive-c',
                subPath: `library/genre:${g}`,
                isMusic: true,
              })),
            },
          ],
        },
        {
          key: 'drive-c:playlists',
          label: 'Playlists locales',
          targetFolder: 'drive-c',
          subPath: 'playlists',
          isMusic: true,
          children: localPlaylists.map((pl) => ({
            key: `drive-c:playlists/${pl.id}`,
            label: pl.name,
            targetFolder: 'drive-c',
            subPath: `playlists/${pl.id}`,
            isMusic: true,
          })),
        },
        ...mountedDiskNodes,
      ],
      'drive-d': getDefaultSubfoldersForItem('drive-d'),
    };
    return map;
  }, [artistNames, cloudPlaylists, driveFilesSubtree, genreNames, localPlaylists, mountedDiskNodes]);

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const getDepthIndentClass = (depth: number): string => {
    if (depth <= 1) return 'pl-6';
    if (depth === 2) return 'pl-10';
    if (depth === 3) return 'pl-14';
    return 'pl-16';
  };

  const renderSubNodes = (nodes: ExplorerSubfolderNode[], depth: number) => (
    <div className="flex flex-col gap-0.5">
      {nodes.map((node) => {
        const hasChildren = Boolean(node.children && node.children.length > 0);
        const isExpanded = Boolean(expandedKeys[node.key]);
        const isNodeActive =
          currentId === node.targetFolder &&
          (node.subPath ? currentSub === node.subPath : !currentSub);

        return (
          <div key={node.key} className="flex flex-col min-w-0">
            <div
              className={`${getDepthIndentClass(depth)} flex items-center gap-1 pr-2 py-1 rounded-md transition-colors min-w-0 ${
                isNodeActive
                  ? 'bg-white/[0.11] ring-1 ring-white/[0.08] text-white'
                  : 'hover:bg-white/[0.06] text-[#d6d9df]'
              }`}
            >
              {hasChildren ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleExpand(node.key);
                  }}
                  aria-label={isExpanded ? `Contraer ${node.label}` : `Expandir ${node.label}`}
                  className="w-4 h-4 flex items-center justify-center text-[#9aa0a8] hover:text-white shrink-0 cursor-pointer"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
              ) : (
                <span className="w-4 shrink-0" />
              )}
              <button
                type="button"
                title={node.label}
                aria-current={isNodeActive ? 'true' : undefined}
                onClick={() => {
                  setSelectedId(node.targetFolder);
                  onSelect?.(node.targetFolder, node.subPath);
                }}
                className="flex items-center gap-2 flex-1 min-w-0 text-left text-[12.5px] font-medium text-inherit hover:text-white py-0.5 cursor-pointer"
              >
                {node.isMusic ? (
                  <WinMusicFolderIcon className="w-4 h-4 shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]" />
                ) : (
                  <WinFolderIcon className="w-4 h-4 shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.55)]" />
                )}
                <span className="truncate leading-tight">{node.label}</span>
              </button>
            </div>
            {hasChildren && isExpanded && node.children && renderSubNodes(node.children, depth + 1)}
          </div>
        );
      })}
    </div>
  );

  return (
    <nav
      aria-label="Explorador de archivos"
      className="flex flex-col gap-0.5 min-w-0 rounded-lg bg-[#060606] py-1 font-['Segoe_UI',system-ui,-apple-system,sans-serif]"
    >
      {EXPLORER_ITEMS.map(({ id, label, Icon }) => {
        const subNodes = treeByItem[id] || [];
        const hasSubs = subNodes.length > 0;
        const isExpanded = Boolean(expandedKeys[id]);
        const active = currentId === id && !currentSub;

        return (
          <div key={id} className="flex flex-col min-w-0">
            <div
              className={`flex items-center min-w-0 shrink-0 rounded-lg transition-colors duration-150 ${
                collapsed ? 'justify-center px-1' : 'pl-1 pr-2'
              } ${
                active
                  ? 'bg-white/[0.11] ring-1 ring-white/[0.08] text-white'
                  : 'hover:bg-white/[0.06] text-[#dde0e6]'
              }`}
            >
              {!collapsed && hasSubs && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleExpand(id);
                  }}
                  aria-label={isExpanded ? `Contraer ${label}` : `Expandir ${label}`}
                  aria-expanded={isExpanded}
                  className="w-5 h-5 flex items-center justify-center text-[#9aa0a8] hover:text-white shrink-0 cursor-pointer rounded"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                title={
                  id === 'drive-c' && driveQuota
                    ? `${label} — ${formatStorageBytes(driveQuota.usage)}${
                        driveQuota.limit > 0
                          ? ` / ${formatStorageBytes(driveQuota.limit)} (${driveQuota.percent}%)`
                          : ''
                      } · Archivos: ${formatStorageBytes(driveQuota.usageInDrive)} · Papelera: ${formatStorageBytes(
                        driveQuota.usageInTrash
                      )}`
                    : label
                }
                aria-current={active ? 'true' : undefined}
                onClick={() => {
                  setSelectedId(id);
                  onSelect?.(id);
                }}
                className={`flex items-center gap-2.5 flex-1 py-1.5 text-left text-[13.5px] font-medium text-inherit hover:text-white min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2899f5] rounded-lg cursor-pointer ${
                  collapsed ? 'justify-center px-0' : 'pr-1'
                }`}
              >
                <Icon />
                {!collapsed && (
                  id === 'drive-c' && driveQuota ? (
                    <span className="flex flex-col gap-1 min-w-0 flex-1">
                      <span className="truncate leading-tight">{label}</span>
                      {driveQuota.limit > 0 && (
                        <span
                          role="progressbar"
                          aria-label="Almacenamiento de Google Drive"
                          aria-valuenow={driveQuota.percent}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          className="block w-full h-1.5 rounded-full bg-white/[0.12] overflow-hidden"
                        >
                          <span
                            className={`block h-full rounded-full transition-all duration-300 ${
                              driveQuota.percent >= 90
                                ? 'bg-red-500'
                                : driveQuota.percent >= 75
                                ? 'bg-amber-500'
                                : 'bg-[#ff6b00]'
                            }`}
                            style={{ width: `${driveQuota.percent}%` }}
                          />
                        </span>
                      )}
                      <span className="flex items-center justify-between gap-1.5 text-[10.5px] leading-none text-[#a6acb8] font-mono-tabular truncate">
                        <span className="truncate">
                          {formatStorageBytes(driveQuota.usage)}
                          {driveQuota.limit > 0 ? ` / ${formatStorageBytes(driveQuota.limit)}` : ''}
                        </span>
                        {driveQuota.limit > 0 && (
                          <span className="shrink-0 text-[#d4d8df]">{driveQuota.percent}%</span>
                        )}
                      </span>
                    </span>
                  ) : (
                    <span className="truncate leading-tight">{label}</span>
                  )
                )}
              </button>
            </div>

            {!collapsed && hasSubs && isExpanded && (
              <div className="mt-0.5 mb-1">{renderSubNodes(subNodes, 1)}</div>
            )}
          </div>
        );
      })}
    </nav>
  );
};
