import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { useT } from '../prefs';

export default function PwaManager() {
  const t = useT();
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    const onBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    const ua = window.navigator.userAgent;
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;

    if (isIos && !isStandalone) {
      setShowIosHint(true);
    }

    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') setDeferredPrompt(null);
  };

  if (dismissed || (!deferredPrompt && !showIosHint)) return null;

  return (
    <div
      className="no-print animate-fade-in"
      style={{
        position: 'fixed',
        bottom: '1.25rem',
        right: '1.25rem',
        zIndex: 45,
        maxWidth: 340,
        background: 'var(--text-heading)',
        color: '#ffffff',
        borderRadius: 14,
        padding: '0.8rem 0.95rem',
        boxShadow: '0 12px 28px rgba(0,0,0,0.24)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '0.75rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', minWidth: 0 }}>
        <img
          src="/logo-mark.png"
          alt="BlueNova"
          style={{ width: 36, height: 36, borderRadius: 9, background: '#fff', padding: 2, objectFit: 'contain', flexShrink: 0 }}
        />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '0.8rem', fontWeight: 700 }}>{t('Install BlueNova App')}</div>
          {deferredPrompt ? (
            <div style={{ fontSize: '0.72rem', opacity: 0.8 }}>{t('Add to your desktop or home screen')}</div>
          ) : (
            <div style={{ fontSize: '0.72rem', opacity: 0.8, display: 'flex', alignItems: 'center', gap: 4 }}>
              <Smartphone size={12} /> {t('Tap Share → Add to Home Screen')}
            </div>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        {deferredPrompt && (
          <button
            type="button"
            onClick={handleInstall}
            className="btn-action btn-blue btn-sm"
            style={{ fontSize: '0.75rem', padding: '0.35rem 0.65rem' }}
          >
            <Download size={13} /> {t('Install')}
          </button>
        )}
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label={t('Dismiss')}
          style={{ background: 'transparent', border: 'none', color: '#fff', opacity: 0.7, cursor: 'pointer', padding: 4 }}
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
