import { useEffect, useState } from 'react';
import { requestPersistentStorage } from '../lib/db';
import {
  BeforeInstallPromptEvent,
  clearDeferredInstallPrompt,
  getDeferredInstallPrompt,
  subscribeInstallPrompt,
} from '../lib/pwaInstallCapture';

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(() => getDeferredInstallPrompt());
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    setDeferredPrompt(getDeferredInstallPrompt());
    const unsub = subscribeInstallPrompt((nextPrompt) => {
      setDeferredPrompt(nextPrompt);
    });

    const onAppInstalled = () => {
      setIsInstalled(true);
      clearDeferredInstallPrompt();
      void requestPersistentStorage();
    };

    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      unsub();
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const install = async () => {
    const activePrompt = deferredPrompt || getDeferredInstallPrompt();
    if (!activePrompt) return false;
    await activePrompt.prompt();
    const { outcome } = await activePrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      clearDeferredInstallPrompt();
      void requestPersistentStorage();
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}
