import React, { useState } from 'react';
import { Disc3, ListMusic, Music2, User } from 'lucide-react';
import type { SpotifyImage } from '../types/spotify';

interface CoverArtProps {
  images?: SpotifyImage[] | null;
  alt: string;
  kind?: 'track' | 'album' | 'artist' | 'playlist' | 'user';
  className?: string;
  rounded?: 'sm' | 'md' | 'lg' | 'full';
}

export const CoverArt: React.FC<CoverArtProps> = ({
  images,
  alt,
  kind = 'album',
  className = 'w-full aspect-square',
  rounded = 'md',
}) => {
  const [failed, setFailed] = useState(false);
  const src = images && images.length > 0 ? images[0]?.url : undefined;

  const radiusClass =
    rounded === 'full'
      ? 'rounded-full'
      : rounded === 'lg'
      ? 'rounded-xl'
      : rounded === 'sm'
      ? 'rounded'
      : 'rounded-lg';

  const Icon =
    kind === 'artist' || kind === 'user'
      ? User
      : kind === 'playlist'
      ? ListMusic
      : kind === 'album'
      ? Disc3
      : Music2;

  if (!src || failed) {
    return (
      <div
        className={`${className} ${radiusClass} bg-gradient-to-br from-[#1d120a] via-[#0d0d0d] to-[#070707] border border-white/[0.06] flex items-center justify-center text-[#c4c4c4] shrink-0 select-none overflow-hidden`}
        aria-label={alt}
      >
        <Icon className="w-1/3 h-1/3 opacity-70" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} ${radiusClass} object-cover bg-[#0f0f0f] shrink-0`}
    />
  );
};
