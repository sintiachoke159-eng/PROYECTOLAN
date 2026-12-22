import type { Language } from '../types/spotify';

export interface TranslationDictionary {
  nav: {
    home: string;
    search: string;
    explore: string;
    library: string;
    likedSongs: string;
    albums: string;
    artists: string;
    playlists: string;
    history: string;
    downloads: string;
    analyze: string;
    admin: string;
    collapseSidebar: string;
    expandSidebar: string;
  };
  topbar: {
    back: string;
    forward: string;
    searchPlaceholder: string;
    connect: string;
    connectCookie: string;
    connecting: string;
    disconnect: string;
    profile: string;
    settings: string;
  };
  home: {
    eyebrow: string;
    heroTitle: string;
    heroSubtitle: string;
    connectCta: string;
    notConfiguredTitle: string;
    notConfiguredBody: string;
    redirectUriLabel: string;
    copied: string;
    copy: string;
    greetingMorning: string;
    greetingAfternoon: string;
    greetingEvening: string;
    topTracks: string;
    topArtists: string;
    recentPlaylists: string;
    recentlyPlayed: string;
    newReleases: string;
    smartMixes: string;
    connectToLoad: string;
  };
  search: {
    title: string;
    placeholder: string;
    all: string;
    tracks: string;
    artists: string;
    albums: string;
    playlists: string;
    browseGenres: string;
    emptyPrompt: string;
    noResults: string;
  };
  library: {
    title: string;
    createPlaylist: string;
    filterPlaceholder: string;
    emptyConnect: string;
    emptyItems: string;
  };
  player: {
    chooseTrack: string;
    idleSubtitle: string;
    shuffle: string;
    previous: string;
    play: string;
    pause: string;
    next: string;
    repeat: string;
    devices: string;
    noDevices: string;
    webPlayerReady: string;
    premiumRequiredNote: string;
    volume: string;
    saveFavorite: string;
    removeFavorite: string;
  };
  common: {
    loading: string;
    retry: string;
    save: string;
    cancel: string;
    create: string;
    exportJson: string;
    exportCsv: string;
    followers: string;
    tracksCount: string;
    follow: string;
    following: string;
    saveAlbum: string;
    savedAlbum: string;
    playAll: string;
    addToPlaylist: string;
    openInSpotify: string;
  };
}

export const translations: Record<Language, TranslationDictionary> = {
  es: {
    nav: {
      home: 'Google Drive',
      search: 'Buscar',
      explore: 'Explorar',
      library: 'Tu biblioteca',
      likedSongs: 'Canciones favoritas',
      albums: 'Álbumes',
      artists: 'Artistas',
      playlists: 'Playlists',
      history: 'Historial',
      downloads: 'Audio local',
      analyze: 'Análisis y Similares',
      admin: 'Panel Admin',
      collapseSidebar: 'Contraer menú',
      expandSidebar: 'Expandir menú',
    },
    topbar: {
      back: 'Atrás',
      forward: 'Adelante',
      searchPlaceholder: '¿Qué quieres escuchar?',
      connect: 'SINCRONIZAR CON GOOGLE DRIVE',
      connectCookie: 'Google Drive',
      connecting: 'Conectando...',
      disconnect: 'Desconectar',
      profile: 'Perfil',
      settings: 'Configuración',
    },
    home: {
      eyebrow: 'DRCK EVENTO · CABINA DJ Y EVENTOS',
      heroTitle: 'La pista responde a tu mezcla.',
      heroSubtitle:
        'Sube tus audios locales, mezcla sin cortes con BPM sync, moldea el sonido con el ecualizador en vivo y lanza el modo fiesta a pantalla completa.',
      connectCta: 'ABRIR GOOGLE DRIVE',
      notConfiguredTitle: 'Sincronización con Google Drive',
      notConfiguredBody:
        'Spotify ha sido eliminado de forma permanente. Conecta tu cuenta de Google en la sección de Google Drive para sincronizar y reproducir tu biblioteca musical.',
      redirectUriLabel: 'Redirect URI autorizada',
      copied: 'Copiada',
      copy: 'Copiar',
      greetingMorning: 'Buenos días',
      greetingAfternoon: 'Buenas tardes',
      greetingEvening: 'Buenas noches',
      topTracks: 'Lo más escuchado por ti',
      topArtists: 'Tus artistas favoritos',
      recentPlaylists: 'Tus playlists recientes',
      recentlyPlayed: 'Escuchado recientemente',
      newReleases: 'Nuevos lanzamientos',
      smartMixes: 'Mezclas inteligentes personalizadas',
      connectToLoad: 'Conecta Google Drive o añade archivos locales para cargar tu música.',
    },
    search: {
      title: 'Buscar en tu biblioteca',
      placeholder: 'Canciones, artistas, álbumes o playlists...',
      all: 'Todo',
      tracks: 'Canciones',
      artists: 'Artistas',
      albums: 'Álbumes',
      playlists: 'Playlists',
      browseGenres: 'Explorar por género y ambiente',
      emptyPrompt: 'Escribe en la barra superior para buscar pistas en tu biblioteca local y Google Drive.',
      noResults: 'No se encontraron resultados para tu búsqueda.',
    },
    library: {
      title: 'Tu biblioteca',
      createPlaylist: 'Nueva playlist',
      filterPlaceholder: 'Filtrar en tu colección...',
      emptyConnect: 'Conecta Google Drive o añade audio local para acceder a tus playlists y canciones guardadas.',
      emptyItems: 'No hay elementos en esta sección todavía.',
    },
    player: {
      chooseTrack: 'Elige una canción',
      idleSubtitle: 'Sin reproducción activa',
      shuffle: 'Aleatorio',
      previous: 'Anterior',
      play: 'Reproducir',
      pause: 'Pausar',
      next: 'Siguiente',
      repeat: 'Repetir',
      devices: 'Dispositivos',
      noDevices: 'No hay dispositivos de reproducción activos en este momento.',
      webPlayerReady: 'DRCK EVENTO Web Player disponible',
      premiumRequiredNote: 'Reproduce tus pistas locales y archivos sincronizados desde Google Drive.',
      volume: 'Volumen',
      saveFavorite: 'Guardar en Canciones favoritas',
      removeFavorite: 'Quitar de Canciones favoritas',
    },
    common: {
      loading: 'Cargando biblioteca...',
      retry: 'Reintentar',
      save: 'Guardar',
      cancel: 'Cancelar',
      create: 'Crear',
      exportJson: 'Exportar JSON',
      exportCsv: 'Exportar CSV',
      followers: 'seguidores',
      tracksCount: 'canciones',
      follow: 'Seguir',
      following: 'Siguiendo',
      saveAlbum: 'Guardar álbum',
      savedAlbum: 'Guardado',
      playAll: 'Reproducir',
      addToPlaylist: 'Añadir a playlist',
      openInSpotify: 'Abrir en Drive',
    },
  },
  en: {
    nav: {
      home: 'Google Drive',
      search: 'Search',
      explore: 'Explore',
      library: 'Your Library',
      likedSongs: 'Liked Songs',
      albums: 'Albums',
      artists: 'Artists',
      playlists: 'Playlists',
      history: 'History',
      downloads: 'Local Audio',
      analyze: 'Analyze & Similar',
      admin: 'Admin Panel',
      collapseSidebar: 'Collapse sidebar',
      expandSidebar: 'Expand sidebar',
    },
    topbar: {
      back: 'Back',
      forward: 'Forward',
      searchPlaceholder: 'What do you want to listen to?',
      connect: 'SYNC WITH GOOGLE DRIVE',
      connectCookie: 'Google Drive',
      connecting: 'Connecting...',
      disconnect: 'Disconnect',
      profile: 'Profile',
      settings: 'Settings',
    },
    home: {
      eyebrow: 'DRCK EVENTO · DJ BOOTH & EVENTS',
      heroTitle: 'The floor moves to your mix.',
      heroSubtitle:
        'Upload your local tracks, mix seamlessly with BPM sync, sculpt your sound with the live equalizer, and launch fullscreen party mode.',
      connectCta: 'OPEN GOOGLE DRIVE',
      notConfiguredTitle: 'Google Drive synchronization',
      notConfiguredBody:
        'Spotify has been permanently removed. Connect your Google account in Google Drive to sync and play your music library.',
      redirectUriLabel: 'Authorized Redirect URI',
      copied: 'Copied',
      copy: 'Copy',
      greetingMorning: 'Good morning',
      greetingAfternoon: 'Good afternoon',
      greetingEvening: 'Good evening',
      topTracks: 'Your top tracks',
      topArtists: 'Your top artists',
      recentPlaylists: 'Recent playlists',
      recentlyPlayed: 'Recently played',
      newReleases: 'New releases',
      smartMixes: 'Smart personalized mixes',
      connectToLoad: 'Connect Google Drive or add local files to load your music.',
    },
    search: {
      title: 'Search your library',
      placeholder: 'Tracks, artists, albums, or playlists...',
      all: 'All',
      tracks: 'Tracks',
      artists: 'Artists',
      albums: 'Albums',
      playlists: 'Playlists',
      browseGenres: 'Browse by genre & mood',
      emptyPrompt: 'Type in the top search bar to find tracks in your local library and Google Drive.',
      noResults: 'No results matched your search.',
    },
    library: {
      title: 'Your Library',
      createPlaylist: 'New playlist',
      filterPlaceholder: 'Filter your collection...',
      emptyConnect: 'Connect Google Drive or add local audio to view your playlists and saved songs.',
      emptyItems: 'Nothing saved in this section yet.',
    },
    player: {
      chooseTrack: 'Choose a track',
      idleSubtitle: 'No active playback',
      shuffle: 'Shuffle',
      previous: 'Previous',
      play: 'Play',
      pause: 'Pause',
      next: 'Next',
      repeat: 'Repeat',
      devices: 'Devices',
      noDevices: 'No active playback devices found.',
      webPlayerReady: 'DRCK EVENTO Web Player ready',
      premiumRequiredNote: 'Play your local tracks and files synchronized from Google Drive.',
      volume: 'Volume',
      saveFavorite: 'Save to Liked Songs',
      removeFavorite: 'Remove from Liked Songs',
    },
    common: {
      loading: 'Loading library...',
      retry: 'Retry',
      save: 'Save',
      cancel: 'Cancel',
      create: 'Create',
      exportJson: 'Export JSON',
      exportCsv: 'Export CSV',
      followers: 'followers',
      tracksCount: 'tracks',
      follow: 'Follow',
      following: 'Following',
      saveAlbum: 'Save album',
      savedAlbum: 'Saved',
      playAll: 'Play',
      addToPlaylist: 'Add to playlist',
      openInSpotify: 'Open in Drive',
    },
  },
};
