import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { SpotifyTrack } from '../types/spotify';

interface CreatePlaylistModalProps {
  open: boolean;
  initialTrack?: SpotifyTrack | null;
  onClose: () => void;
}

export const CreatePlaylistModal: React.FC<CreatePlaylistModalProps> = ({
  open,
  initialTrack,
  onClose,
}) => {
  const { prefs, t, createUserPlaylist, navigate } = useAuth();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    const created = await createUserPlaylist(
      name.trim(),
      description.trim(),
      isPublic,
      initialTrack?.uri
    );
    setSubmitting(false);
    if (created) {
      setName('');
      setDescription('');
      onClose();
      navigate({ name: 'playlist', id: created.id });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t.library.createPlaylist}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-[#0d0d0d] border border-white/10 p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <h2 className="font-display text-xl font-bold text-white">{t.library.createPlaylist}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.cancel}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#c4c4c4] hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {initialTrack && (
          <p className="text-xs text-[#c4c4c4] mb-4">
            {prefs.language === 'es' ? 'Se añadirá automáticamente:' : 'Will automatically add:'}{' '}
            <span className="text-white font-medium">{initialTrack.name}</span>
          </p>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#d4d4d4] mb-1.5">
              {prefs.language === 'es' ? 'Nombre de la playlist' : 'Playlist name'}
            </label>
            <input
              type="text"
              required
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={prefs.language === 'es' ? 'Ej. Sesiones nocturnas' : 'e.g. Late Night Mix'}
              className="w-full h-11 px-3.5 rounded-lg bg-[#161616] text-sm text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#d4d4d4] mb-1.5">
              {prefs.language === 'es' ? 'Descripción (opcional)' : 'Description (optional)'}
            </label>
            <textarea
              rows={3}
              maxLength={300}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                prefs.language === 'es'
                  ? 'Describe el ambiente o género de esta lista...'
                  : 'Describe the mood or genre...'
              }
              className="w-full p-3 rounded-lg bg-[#161616] text-sm text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none resize-none"
            />
          </div>

          <label className="flex items-center gap-2.5 text-sm text-[#d4d4d4] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
              className="w-4 h-4 accent-[#ff6b00] rounded"
            />
            <span>{prefs.language === 'es' ? 'Playlist pública en tu perfil' : 'Public playlist on profile'}</span>
          </label>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-full border border-white/15 text-sm font-semibold text-white hover:bg-white/10 transition-colors"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              disabled={submitting || !name.trim()}
              className="h-10 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-sm font-bold disabled:opacity-50 transition-colors"
            >
              {submitting ? t.common.loading : t.common.create}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
