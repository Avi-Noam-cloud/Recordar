import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, isMacSafari, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 rounded-full font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact
            ? 'h-9 px-3.5 text-xs bg-[#E7ECE4] dark:bg-[#262B28] text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#DCE3D8] dark:hover:bg-[#313733]'
            : 'h-10 px-4 text-sm bg-[#E7ECE4] dark:bg-[#262B28] text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#DCE3D8] dark:hover:bg-[#313733]'
        }`}
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS || isMacSafari) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-full font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            compact
              ? 'h-9 px-3.5 text-xs bg-[#E7ECE4] dark:bg-[#262B28] text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#DCE3D8] dark:hover:bg-[#313733]'
              : 'h-10 px-4 text-sm bg-[#E7ECE4] dark:bg-[#262B28] text-[#1F2220] dark:text-[#E6EAE7] hover:bg-[#DCE3D8] dark:hover:bg-[#313733]'
          }`}
        >
          <Smartphone className="h-4 w-4 shrink-0" />
          <span>{isIOS ? 'Add to Home' : 'Add to Dock'}</span>
        </button>

        {showGuide && (
          <div
            onClick={() => setShowGuide(false)}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#1B1E1C] border-t sm:border border-[#E2E6DF] dark:border-[#2C312E] p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
            >
              <div className="sm:hidden w-10 h-1 rounded-full bg-[#D2D8CF] dark:bg-[#3A403C] mx-auto -mt-2 mb-4" />
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-[#1F2220] dark:text-[#E6EAE7]">
                  {isIOS ? 'Install on iPhone or iPad' : 'Install on Mac Dock'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Close install instructions"
                  className="flex h-11 w-11 -mr-2 items-center justify-center rounded-full text-[#5B615D] hover:bg-[#EFF2EC] dark:text-[#A3AAA5] dark:hover:bg-[#272B28] cursor-pointer"
                >
                  <X className="h-4.5 w-4.5" />
                </button>
              </div>
              <p className="mt-3 text-sm text-[#5B615D] dark:text-[#A3AAA5] leading-relaxed">
                {isIOS ? (
                  <>
                    1. Tap the <strong>Share</strong> button in Safari.
                    <br />
                    2. Scroll down and tap <strong>Add to Home Screen</strong>.
                  </>
                ) : (
                  <>
                    1. Open the <strong>File</strong> menu in Safari (or click Share in the address bar).
                    <br />
                    2. Choose <strong>Add to Dock</strong> to launch Recordar like a native Mac app.
                  </>
                )}
              </p>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-5 w-full h-12 rounded-full bg-[#1F2220] dark:bg-[#E6EAE7] text-sm font-medium text-white dark:text-[#111312] active:scale-[0.98] transition-transform cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] inset-x-4 sm:inset-x-auto sm:left-4 z-50 flex items-center justify-center sm:justify-start gap-2 rounded-full bg-[#3C2F1E] text-[#FDECC8] px-4 py-2.5 text-xs font-medium shadow-md"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">Offline — local audio cached; sync resumes when online</span>
    </div>
  );
};
