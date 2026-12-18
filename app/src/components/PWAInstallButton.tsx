import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isMacSafari, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-neutral-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-neutral-200 dark:text-neutral-900 dark:hover:bg-white focus-visible:outline-2 focus-visible:outline-neutral-400"
      >
        <Download className="h-4 w-4" />
        <span>Uygulamayı Yükle</span>
      </button>
    );
  }

  if (isIOS || isMacSafari) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-neutral-200 px-3 py-2 text-xs font-medium text-neutral-700 transition-colors hover:bg-neutral-100 dark:border-[#383838] dark:text-neutral-200 dark:hover:bg-[#2B2B2B] focus-visible:outline-2 focus-visible:outline-neutral-400"
        >
          <Share className="h-4 w-4" />
          <span>{isIOS ? 'Ana Ekrana Ekle' : "Dock'a Ekle"}</span>
        </button>

        {showGuide && (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-4 backdrop-blur-sm sm:items-center"
            onClick={() => setShowGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-neutral-200 bg-white p-6 shadow-xl dark:border-[#353535] dark:bg-[#242424]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-4">
                <h3 className="font-display text-base font-semibold text-neutral-900 dark:text-neutral-100">
                  {isIOS ? 'iPhone / iPad Kurulumu' : 'Mac Safari Kurulumu'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Kapat"
                  className="flex h-11 w-11 items-center justify-center rounded-xl text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-[#303030]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              {isIOS ? (
                <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                  <li>1. Safari alt çubuğundaki <strong>Paylaş</strong> simgesine dokunun.</li>
                  <li>2. Aşağı kaydırıp <strong>Ana Ekrana Ekle</strong> seçeneğini seçin.</li>
                  <li>3. Sağ üstten <strong>Ekle</strong> diyerek uygulamayı başlatın.</li>
                </ol>
              ) : (
                <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">
                  <li>1. Üst menüden <strong>Dosya</strong> &rarr; <strong>Dock&apos;a Ekle</strong> yolunu seçin.</li>
                  <li>2. Uygulama bağımsız bir macOS penceresi olarak açılacaktır.</li>
                </ol>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-6 min-h-[44px] w-full rounded-xl bg-neutral-900 py-2.5 text-sm font-medium text-white hover:bg-neutral-800 dark:bg-neutral-200 dark:text-neutral-900 dark:hover:bg-white"
              >
                Anladım
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
