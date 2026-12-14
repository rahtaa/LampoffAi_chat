import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  KeyRound,
  Link2,
  QrCode,
  Radio,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import {
  ChannelConfig,
  SessionCredentials,
  StoredEcdhKeyPair,
  buildAesQrString,
  createRandomAesChannelConfig,
  generateEcdhKeyPair,
  parseScannedQrPayload,
} from '../lib/crypto';
import { CyberQrScanner } from './CyberQrScanner';

interface ChannelConnectTabProps {
  activeChannel: ChannelConfig;
  activeCredentials: SessionCredentials | null;
  ownEcdh?: StoredEcdhKeyPair;
  onUpdateEcdhKeyPair: (pair: StoredEcdhKeyPair) => void;
  onSelectChannel: (config: ChannelConfig) => void;
  onOpenChat: () => void;
}

export const ChannelConnectTab: React.FC<ChannelConnectTabProps> = ({
  activeChannel,
  activeCredentials,
  ownEcdh,
  onUpdateEcdhKeyPair,
  onSelectChannel,
  onOpenChat,
}) => {
  const [subMode, setSubMode] = useState<'ecdh' | 'aes' | 'manual'>(() =>
    activeChannel.mode === 'aes-qr'
      ? 'aes'
      : activeChannel.mode === 'manual'
        ? 'manual'
        : 'ecdh'
  );

  const [scannerOpen, setScannerOpen] = useState(false);
  const [qrImageUrl, setQrImageUrl] = useState<string | null>(null);
  const [aesQrDraft, setAesQrDraft] = useState<{ config: ChannelConfig; qrString: string } | null>(
    null
  );
  const [pasteInput, setPasteInput] = useState('');
  const [manualTopic, setManualTopic] = useState(
    activeChannel.mode === 'manual' ? activeChannel.topicId || '' : ''
  );
  const [manualPass, setManualPass] = useState(
    activeChannel.mode === 'manual' ? activeChannel.passphrase || '' : ''
  );
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Ensure an ECDH P-256 identity keypair exists when entering ECDH mode
  useEffect(() => {
    if (!ownEcdh) {
      generateEcdhKeyPair()
        .then((pair) => onUpdateEcdhKeyPair(pair))
        .catch(() => {
          // Handled by Web Crypto availability notice
        });
    }
  }, [ownEcdh, onUpdateEcdhKeyPair]);

  // Render QR code for the active sub-mode (ECDH public key OR AES-GCM channel pack)
  const displayedQrString =
    subMode === 'ecdh'
      ? ownEcdh?.publicCode ?? null
      : subMode === 'aes'
        ? aesQrDraft?.qrString ?? buildAesQrString(activeChannel)
        : null;

  useEffect(() => {
    let cancelled = false;
    if (!displayedQrString) {
      setQrImageUrl(null);
      return;
    }

    QRCode.toDataURL(displayedQrString, {
      width: 240,
      margin: 2,
      color: {
        dark: '#22D3EE',
        light: '#050811',
      },
    })
      .then((url) => {
        if (!cancelled) setQrImageUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrImageUrl(null);
      });

    return () => {
      cancelled = true;
    };
  }, [displayedQrString]);

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(id);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore
    }
  };

  const applyScannedOrPastedPayload = (rawText: string) => {
    const parsed = parseScannedQrPayload(rawText);
    if (!parsed) {
      setFeedback({
        type: 'err',
        text: 'Geçersiz QR veya bağlantı dizgesi. LAMPOFF AES/ECDH kodu ya da kanal bağlantısı kullanın.',
      });
      return;
    }

    if (parsed.kind === 'aes-channel') {
      onSelectChannel({
        mode: 'aes-qr',
        label: `AES Kanal (${parsed.topicId.slice(0, 10)})`,
        topicId: parsed.topicId,
        rawAesKeyB64: parsed.rawAesKeyB64,
      });
      setSubMode('aes');
      setFeedback({
        type: 'ok',
        text: `AES-256-GCM kanalı bağlandı (${parsed.topicId}).`,
      });
      setPasteInput('');
      return;
    }

    if (parsed.kind === 'ecdh-peer') {
      onSelectChannel({
        mode: 'ecdh',
        label: 'P2P ECDH Kanalı',
        peerEcdhCode: parsed.peerCode,
      });
      setSubMode('ecdh');
      setFeedback({
        type: 'ok',
        text: 'ECDH P-256 açık anahtar alındı ve ortak AES-256-GCM oturumu türetildi.',
      });
      setPasteInput('');
      return;
    }

    if (parsed.kind === 'ntfy-url') {
      setSubMode('manual');
      setManualTopic(parsed.topicId);
      onSelectChannel({
        mode: 'manual',
        label: `Kanal ${parsed.topicId}`,
        topicId: parsed.topicId,
        passphrase: manualPass || parsed.topicId,
      });
      setFeedback({
        type: 'ok',
        text: `Kanal (${parsed.topicId}) bağlandı.`,
      });
      setPasteInput('');
    }
  };

  const handleGenerateAesChannel = async () => {
    try {
      const created = await createRandomAesChannelConfig();
      setAesQrDraft(created);
      onSelectChannel(created.config);
      setFeedback({
        type: 'ok',
        text: 'Yeni 256-bit AES-GCM kanalı oluşturuldu. Karşı cihazdan QR kodu taratın.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Kanal oluşturulamadı.',
      });
    }
  };

  const handleRegenerateEcdh = async () => {
    try {
      const nextPair = await generateEcdhKeyPair();
      onUpdateEcdhKeyPair(nextPair);
      setFeedback({
        type: 'ok',
        text: 'Yeni ECDH P-256 anahtar çifti üretildi. Açık anahtar QR kodunuz güncellendi.',
      });
    } catch (err: unknown) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Anahtar üretilemedi.',
      });
    }
  };

  const handleManualConnect = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTopic = manualTopic.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (cleanTopic.length < 4) {
      setFeedback({ type: 'err', text: 'Kanal adı en az 4 karakter olmalıdır.' });
      return;
    }
    onSelectChannel({
      mode: 'manual',
      label: `Kanal ${cleanTopic}`,
      topicId: cleanTopic,
      passphrase: manualPass.trim() || cleanTopic,
    });
    setFeedback({ type: 'ok', text: `${cleanTopic} kanalına bağlanıldı.` });
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 sm:px-6">
      {/* Active Channel Summary + Universal Scanner CTA */}
      <div className="rounded-xl border border-cyan-500/25 bg-[#0A0F1D]/95 p-4 shadow-[0_0_24px_-12px_rgba(34,211,238,0.4)]">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-cyan-400">
              <Radio className="h-3.5 w-3.5 shrink-0" />
              <span className="font-medium">Aktif Şifreli Hat</span>
            </div>
            <div className="mt-1 truncate font-display text-base font-semibold text-slate-100">
              {activeCredentials ? activeCredentials.label : activeChannel.label}
            </div>
            {activeCredentials && (
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-slate-400">
                <span>
                  Topic: <span className="text-slate-200">{activeCredentials.topicId}</span>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Parmak İzi:{' '}
                  <span className="text-cyan-300 tabular-nums">{activeCredentials.fingerprint}</span>
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl bg-cyan-400 px-4 text-xs font-semibold text-slate-950 shadow-[0_0_18px_-3px_rgba(34,211,238,0.6)] transition-all hover:bg-cyan-300"
            >
              <ScanLine className="h-4 w-4" />
              <span>QR Kod Tara</span>
            </button>
            <button
              type="button"
              onClick={onOpenChat}
              className="flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-cyan-500/30 bg-[#050811] px-3.5 text-xs font-medium text-cyan-200 hover:border-cyan-400/60"
            >
              <span>Sohbete Dön</span>
            </button>
          </div>
        </div>

        {/* Quick Mode Switch: Instant Zero-Code vs Custom */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-cyan-500/15 pt-3 text-xs">
          <span className="text-slate-400">
            Kodsuz varsayılan ortak kanala dönmek için:
          </span>
          <button
            type="button"
            onClick={() => {
              onSelectChannel({ mode: 'direct', label: 'Otomatik Ortak Kanal' });
              setFeedback({ type: 'ok', text: 'Kodsuz otomatik ortak kanala geçildi.' });
            }}
            disabled={activeChannel.mode === 'direct'}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-cyan-500/25 bg-[#050811] px-3 text-xs font-medium text-cyan-300 hover:border-cyan-400/50 disabled:opacity-45"
          >
            <Zap className="h-3.5 w-3.5" />
            <span>
              {activeChannel.mode === 'direct' ? 'Şu An Otomatik Kanalda' : 'Otomatik Kanala Geç'}
            </span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs ${
            feedback.type === 'ok'
              ? 'border-cyan-500/35 bg-cyan-950/35 text-cyan-200'
              : 'border-rose-500/40 bg-rose-950/35 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Segmented Protocol Selector */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-cyan-500/20 bg-[#0A0F1D] p-1">
        <button
          type="button"
          onClick={() => setSubMode('ecdh')}
          className={`min-h-[40px] rounded-lg px-2 text-xs font-medium transition-colors ${
            subMode === 'ecdh'
              ? 'bg-cyan-500/15 text-cyan-200'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          P2P ECDH (P-256)
        </button>
        <button
          type="button"
          onClick={() => setSubMode('aes')}
          className={`min-h-[40px] rounded-lg px-2 text-xs font-medium transition-colors ${
            subMode === 'aes'
              ? 'bg-cyan-500/15 text-cyan-200'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          AES-GCM QR
        </button>
        <button
          type="button"
          onClick={() => setSubMode('manual')}
          className={`min-h-[40px] rounded-lg px-2 text-xs font-medium transition-colors ${
            subMode === 'manual'
              ? 'bg-cyan-500/15 text-cyan-200'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          Elle Kanal
        </button>
      </div>

      {/* Mode 1: P2P ECDH Key Exchange */}
      {subMode === 'ecdh' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col items-center justify-between rounded-xl border border-cyan-500/25 bg-[#0A0F1D]/90 p-5 text-center">
            <div className="w-full">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-300">
                  <ShieldCheck className="h-4 w-4" />
                  <span>Senin ECDH Açık Anahtarın</span>
                </span>
                <button
                  type="button"
                  onClick={() => void handleRegenerateEcdh()}
                  title="Yeni ECDH anahtar çifti üret"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-cyan-500/10 hover:text-cyan-300"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-1 text-left text-[11px] text-slate-400">
                İki cihaz birbirinin açık anahtarını taradığında gizli anahtar hiç paylaşılmadan
                ortak AES-256-GCM oturumu türetilir.
              </p>
            </div>

            {qrImageUrl ? (
              <div className="my-4 rounded-xl border border-cyan-400/35 bg-[#050811] p-3 shadow-[0_0_24px_-8px_rgba(34,211,238,0.45)]">
                <img
                  src={qrImageUrl}
                  alt="ECDH Açık Anahtar QR"
                  className="h-44 w-44 rounded-lg"
                  referrerPolicy="no-referrer"
                />
              </div>
            ) : (
              <div className="my-4 flex h-48 w-48 items-center justify-center rounded-xl border border-cyan-500/20 bg-[#050811] text-xs text-slate-500">
                QR hazırlanıyor...
              </div>
            )}

            {ownEcdh && (
              <div className="flex w-full items-center justify-between gap-2 rounded-lg border border-cyan-500/15 bg-[#050811] px-3 py-2">
                <span className="truncate font-mono text-[11px] text-slate-300">
                  Kimlik: <span className="text-cyan-300">{ownEcdh.shortId}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void copyText('ecdh-pub', ownEcdh.publicCode)}
                  className="inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-md px-2 text-[11px] text-cyan-300 hover:bg-cyan-500/10"
                >
                  {copiedKey === 'ecdh-pub' ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      <span>Kopyalandı</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Kopyala</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-fuchsia-500/25 bg-[#0A0F1D]/90 p-5">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Karşı Tarafın Anahtarını Bağla
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Arkadaşınızın ekranındaki ECDH QR kodunu kamerayla tarayın veya kopyalanan{' '}
                <span className="font-mono text-fuchsia-300">LAMPOFF:ECDH:v1:...</span> dizgesini
                aşağıya yapıştırın.
              </p>

              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-fuchsia-400/40 bg-fuchsia-500/15 px-4 text-xs font-semibold text-fuchsia-200 transition-colors hover:bg-fuchsia-500/25"
              >
                <ScanLine className="h-4 w-4 text-fuchsia-300" />
                <span>Karşı Tarafın QR&apos;ını Tara</span>
              </button>
            </div>

            <div className="mt-5 space-y-2 border-t border-fuchsia-500/15 pt-4">
              <label htmlFor="paste-ecdh" className="block text-[11px] text-slate-400">
                Veya bağlantı dizgesini yapıştırın
              </label>
              <div className="flex gap-2">
                <input
                  id="paste-ecdh"
                  type="text"
                  value={pasteInput}
                  onChange={(e) => setPasteInput(e.target.value)}
                  placeholder="LAMPOFF:ECDH:v1:..."
                  className="min-h-[44px] flex-1 rounded-xl border border-cyan-500/25 bg-[#050811] px-3 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => applyScannedOrPastedPayload(pasteInput)}
                  disabled={!pasteInput.trim()}
                  className="min-h-[44px] rounded-xl bg-slate-100 px-4 text-xs font-semibold text-slate-950 hover:bg-white disabled:opacity-40"
                >
                  Bağlan
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mode 2: AES-256-GCM Direct Channel QR */}
      {subMode === 'aes' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col items-center justify-between rounded-xl border border-cyan-500/25 bg-[#0A0F1D]/90 p-5 text-center">
            <div className="w-full text-left">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-300">
                  <QrCode className="h-4 w-4" />
                  <span>Tek Seferlik AES-256-GCM Kanal QR</span>
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                Rastgele bir kanal ve 256-bit AES-GCM anahtarı üretir. Diğer cihaz bu QR&apos;ı
                tek taramayla doğrudan bağlanır.
              </p>
            </div>

            {qrImageUrl ? (
              <div className="my-4 rounded-xl border border-cyan-400/35 bg-[#050811] p-3 shadow-[0_0_24px_-8px_rgba(34,211,238,0.45)]">
                <img
                  src={qrImageUrl}
                  alt="AES Kanal QR"
                  className="h-44 w-44 rounded-lg"
                  referrerPolicy="no-referrer"
                />
              </div>
            ) : (
              <div className="my-4 flex h-48 w-48 flex-col items-center justify-center rounded-xl border border-dashed border-cyan-500/25 bg-[#050811] px-4 text-xs text-slate-500">
                <KeyRound className="mb-2 h-6 w-6 text-cyan-500/50" />
                <span>Henüz özel AES-GCM kanalı üretilmedi</span>
              </div>
            )}

            <div className="flex w-full flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleGenerateAesChannel()}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-cyan-400 px-3 text-xs font-semibold text-slate-950 hover:bg-cyan-300"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>Yeni AES Kanalı Üret</span>
              </button>
              {displayedQrString && (
                <button
                  type="button"
                  onClick={() => void copyText('aes-pack', displayedQrString)}
                  className="flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-cyan-500/30 bg-[#050811] px-3 text-xs text-cyan-200 hover:bg-cyan-500/10"
                >
                  {copiedKey === 'aes-pack' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-xl border border-cyan-500/25 bg-[#0A0F1D]/90 p-5">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-100">
                AES Kanal QR&apos;ını Tara veya Yapıştır
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                Diğer cihazda üretilen kanal QR kodunu okutarak anında şifreli sohbete katılın.
              </p>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-4 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/25"
              >
                <ScanLine className="h-4 w-4 text-cyan-300" />
                <span>Kamera / Görsel ile Tara</span>
              </button>
            </div>

            <div className="mt-5 space-y-2 border-t border-cyan-500/15 pt-4">
              <label htmlFor="paste-aes" className="block text-[11px] text-slate-400">
                Veya AES kanal dizgesini yapıştırın
              </label>
              <div className="flex gap-2">
                <input
                  id="paste-aes"
                  type="text"
                  value={pasteInput}
                  onChange={(e) => setPasteInput(e.target.value)}
                  placeholder="LAMPOFF:AES:v1:..."
                  className="min-h-[44px] flex-1 rounded-xl border border-cyan-500/25 bg-[#050811] px-3 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => applyScannedOrPastedPayload(pasteInput)}
                  disabled={!pasteInput.trim()}
                  className="min-h-[44px] rounded-xl bg-slate-100 px-4 text-xs font-semibold text-slate-950 hover:bg-white disabled:opacity-40"
                >
                  Katıl
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mode 3: Manual ntfy.sh Channel */}
      {subMode === 'manual' && (
        <form
          onSubmit={handleManualConnect}
          className="space-y-4 rounded-xl border border-cyan-500/25 bg-[#0A0F1D]/90 p-5"
        >
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-cyan-400" />
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Özel Kanala Bağlan
            </h3>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">
            Kendi belirlediğiniz bir <span className="font-mono text-cyan-300">kanal</span> konu
            adını ve isteğe bağlı AES-256-GCM şifreleme parolasını girerek bağlanın.
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="manual-topic" className="block text-xs font-medium text-slate-300">
                Kanal Adı
              </label>
              <input
                id="manual-topic"
                type="text"
                value={manualTopic}
                onChange={(e) => setManualTopic(e.target.value)}
                placeholder="örn: gece-kanali-842"
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-cyan-500/25 bg-[#050811] px-3.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="manual-pass" className="block text-xs font-medium text-slate-300">
                AES-GCM Parolası (İsteğe bağlı)
              </label>
              <input
                id="manual-pass"
                type="password"
                value={manualPass}
                onChange={(e) => setManualPass(e.target.value)}
                placeholder="Ortak şifreleme parolası"
                className="mt-1.5 min-h-[44px] w-full rounded-xl border border-cyan-500/25 bg-[#050811] px-3.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-cyan-400 px-5 text-xs font-semibold text-slate-950 hover:bg-cyan-300"
            >
              Kanala Bağlan
            </button>
          </div>
        </form>
      )}

      {scannerOpen && (
        <CyberQrScanner
          onDetected={(raw) => {
            setScannerOpen(false);
            applyScannedOrPastedPayload(raw);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
};
