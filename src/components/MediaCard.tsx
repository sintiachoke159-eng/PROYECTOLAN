import React from 'react';
import { Play } from 'lucide-react';
import type { SpotifyImage } from '../types/spotify';
import { CoverArt } from './CoverArt';

interface MediaCardProps {
  title: string;
  subtitle: string;
  images?: SpotifyImage[] | null;
  kind: 'album' | 'artist' | 'playlist';
  onClick: () => void;
  onQuickPlay?: () => void;
}

export const MediaCard: React.FC<MediaCardProps> = ({
  title,
  subtitle,
  images,
  kind,
  onClick,
  onQuickPlay,
}) => {
  return (
    <article
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
      className="group p-3.5 rounded-xl bg-[#0d0d0d] hover:bg-[#161616] transition-colors duration-150 cursor-pointer flex flex-col min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00]"
    >
      <div className="relative mb-3">
        <CoverArt
          images={images}
          alt={title}
          kind={kind}
          rounded={kind === 'artist' ? 'full' : 'md'}
          className="w-full aspect-square shadow-lg shadow-black/40"
        />
        {onQuickPlay && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickPlay();
            }}
            aria-label={`Reproducir ${title}`}
            className="w-11 h-11 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black flex items-center justify-center shadow-xl shadow-black/60 absolute right-2 bottom-2 opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 hover:scale-105"
          >
            <Play className="w-5 h-5 fill-black ml-0.5" />
          </button>
        )}
      </div>
      <h3 className="text-[15px] font-semibold text-white truncate">{title}</h3>
      <p className="text-xs text-[#c4c4c4] truncate mt-1">{subtitle}</p>
    </article>
  );
};
