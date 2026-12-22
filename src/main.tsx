import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {
  applyAccessibilityToDocument,
  loadAccessibilityFromStorage,
} from './services/accessibilitySettings';
import { hydrateAutomixEditsFromIdb } from './services/automixEditState';
import { hydrateArtistPhotoMapFromIdb } from './services/artistProfilesStore';

applyAccessibilityToDocument(loadAccessibilityFromStorage());
void hydrateAutomixEditsFromIdb();
void hydrateArtistPhotoMapFromIdb();

createRoot(document.getElementById('root')!).render(<App />);

