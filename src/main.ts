import './ui/styles.css';
import { GameUI } from './ui/GameUI';

const root = document.getElementById('sml-game-app');
if (root) {
  const params = new URLSearchParams(window.location.search);
  const isEmbed = params.get('embed') === '1';
  new GameUI(root, isEmbed);

  // Register lightweight offline service worker in production standalone mode
  if ('serviceWorker' in navigator && !isEmbed && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Silently ignore registration failures in restricted browser contexts
      });
    });
  }
}
