import { toast } from './ui.js';

/**
 * Progressive web app plumbing: service worker registration and the install
 * prompt. Everything degrades to "nothing happens" on unsupported browsers.
 */

let deferredPrompt = null;

function setInstallState(text) {
  for (const node of document.querySelectorAll('[data-install-state]')) {
    node.textContent = text;
  }
}

function isStandalone() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    /** iOS Safari */ window.navigator.standalone === true
  );
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // Service workers need a secure context: HTTPS, or a loopback address
  // (localhost, 127.0.0.1) during local development.
  if (!window.isSecureContext) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((error) => {
      console.warn('[OpenMeet] Service worker registration failed', error);
    });
  });
}

function bindInstallButton() {
  const buttons = document.querySelectorAll('[data-install-app]');
  if (buttons.length === 0) return;

  if (isStandalone()) setInstallState('Installed — you are using the app window');

  for (const button of buttons) {
    button.addEventListener('click', async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        try {
          const choice = await deferredPrompt.userChoice;
          setInstallState(
            choice?.outcome === 'accepted'
              ? 'Installed'
              : 'Dismissed — try again from the browser menu',
          );
        } catch {
          setInstallState('Install prompt closed');
        }
        deferredPrompt = null;
        return;
      }

      if (isStandalone()) {
        setInstallState('Already installed');
        toast('OpenMeet is already installed on this device.', 'info');
        return;
      }

      toast('Use your browser menu → “Install app” or “Add to Home Screen”.', 'info');
      setInstallState('Use your browser menu to install');
    });
  }
}

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredPrompt = event;
  setInstallState('Ready to install — click to add it');
});

window.addEventListener('appinstalled', () => {
  deferredPrompt = null;
  setInstallState('Installed');
  toast('OpenMeet installed. It will open offline too.', 'success');
});

registerServiceWorker();
bindInstallButton();
