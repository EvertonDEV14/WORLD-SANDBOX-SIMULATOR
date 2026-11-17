import './style.css';
import { App } from './app/App';

const root = document.getElementById('app');
if (root) new App(root).start();

// When the game runs from the desktop launcher (a small local server), tell it the window is
// still open; once the window closes, the launcher exits by itself.
if ((location.hostname === '127.0.0.1' || location.hostname === 'localhost') && location.protocol === 'http:') {
  const ping = (): void => {
    fetch('./__ping', { method: 'POST', cache: 'no-store' }).catch(() => {});
  };
  ping();
  window.setInterval(ping, 4000);
  window.addEventListener('pagehide', () => {
    try {
      navigator.sendBeacon('./__bye');
    } catch {
      /* ignore */
    }
  });
}
