import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    registerSW({
      immediate: true,
    });

    // Periodically check for a new build (and on focus) so an installed
    // PWA never sits on stale code after a deploy.
    const checkForUpdate = () => {
      navigator.serviceWorker
        .getRegistration()
        .then((registration) => registration?.update().catch(() => {}))
        .catch(() => {});
    };
    window.setInterval(checkForUpdate, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkForUpdate();
    });
  } else {
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => Promise.all(registrations.map((reg) => reg.unregister())))
      .catch(() => {});
    if ('caches' in window) {
      window.caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((key) => key.includes('workbox') || key.includes('vite-pwa'))
              .map((key) => window.caches.delete(key))
          )
        )
        .catch(() => {});
    }
  }
}

createRoot(document.getElementById('root')!).render(<App />);
