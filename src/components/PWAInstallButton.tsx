import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  showInstalledState?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  showInstalledState = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (!showIOSGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowIOSGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIOSGuide]);

  if (isInstalled) {
    if (!showInstalledState) return null;
    return (
      <div className="inline-flex items-center gap-2 text-sm text-[#9BF2FF]">
        <CheckCircle2 className="h-4 w-4 shrink-0" />
        <span>Installed as standalone WebAPK</span>
      </div>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          compact
            ? 'inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#9BF2FF]/40 bg-[#9BF2FF]/10 px-2.5 text-xs font-semibold text-[#9BF2FF] transition-colors hover:bg-[#9BF2FF]/20 whitespace-nowrap shrink-0'
            : 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#9BF2FF] px-4 text-sm font-semibold text-[#0B1117] transition-transform active:scale-[0.98] whitespace-nowrap shrink-0'
        }
      >
        <Download className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
        <span>{compact ? 'Install' : 'Install Crucible WebAPK'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={
            compact
              ? 'inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#223242] bg-[#131D26] px-2.5 text-xs font-medium text-[#E6EDF3] hover:border-[#9BF2FF]/50 whitespace-nowrap shrink-0'
              : 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#223242] bg-[#1A2734] px-4 text-sm font-medium text-[#E6EDF3] hover:border-[#9BF2FF]/50 whitespace-nowrap shrink-0'
          }
        >
          <Share className={compact ? 'h-3.5 w-3.5 text-[#9BF2FF]' : 'h-4 w-4 text-[#9BF2FF]'} />
          <span>Install on iOS</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Install on iOS Safari"
          >
            <div className="w-full max-w-sm rounded-2xl border border-[#223242] bg-[#131D26] p-5 shadow-2xl">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-base font-semibold text-[#E6EDF3]">
                  Add Crucible to Home Screen
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-[#8B9BB0] hover:bg-[#1A2734] hover:text-[#E6EDF3]"
                  aria-label="Close instructions"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm text-[#B6C3D4]">
                <li>1. Tap the Share icon in Safari&apos;s toolbar.</li>
                <li>2. Scroll down and tap Add to Home Screen.</li>
                <li>3. Launch Crucible from your Home Screen for standalone mode.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#9BF2FF] text-sm font-semibold text-[#0B1117]"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (showInstalledState) {
    return (
      <p className="text-xs text-[#8B9BB0]">
        Open in Android Chrome and use the browser menu &ldquo;Install app&rdquo; to install as a WebAPK.
      </p>
    );
  }

  return null;
};
