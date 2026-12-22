import React, { useState } from 'react';
import { Check, Copy, Globe, Laptop, Monitor, Smartphone } from 'lucide-react';
import { ConnectionTestResult, testNtfyConnection } from '../lib/ntfy';

export const PlatformGuideTab: React.FC = () => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);

  const runConnectionTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await testNtfyConnection());
    } finally {
      setTesting(false);
    }
  };

  const copySnippet = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore
    }
  };

  const androidSnippet = `webView.settings.apply {
    javaScriptEnabled = true
    domStorageEnabled = true
    databaseEnabled = true
}
// Not: AES-256 için sayfayı HTTPS (GitHub Pages)
// veya WebViewAssetLoader ile yükleyin.`;

  const ghPagesSnippet = `# 1. GitHub Pages alt klasörü için derleme (örn: kullanici.github.io/lampoff-ai/)
VITE_BASE_PATH=/lampoff-ai/ npm run build

# 2. Özel alan adı veya kök dizin için:
npm run build

# 3. Oluşan dist/ klasörünü GitHub Pages'e yükleyin.`;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:px-6">
      <section className="rounded-xl border border-slate-500/20 bg-[#0A0F1D]/90 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Bağlantı testi <span className="font-mono text-[11px] font-normal text-slate-500">· sürüm 2.45</span>
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Bu cihaz mesaj sunucularına ulaşabiliyor mu, kontrol eder.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void runConnectionTest()}
            disabled={testing}
            className="min-h-[40px] rounded-xl bg-slate-100 px-4 text-xs font-semibold text-slate-950 hover:bg-white disabled:opacity-50"
          >
            {testing ? 'Test ediliyor...' : 'Bağlantıyı test et'}
          </button>
        </div>
        {testResult && (
          <div className="mt-3 space-y-2 font-mono text-xs">
            {testResult.servers.map((sv) => (
              <div key={sv.name}>
                <div className="text-slate-300">{sv.name}</div>
                <div className={sv.send === 'ok' ? 'text-emerald-400' : 'text-rose-400'}>
                  Gönderme: {sv.send === 'ok' ? 'çalışıyor' : sv.send}
                </div>
                <div className={sv.receive === 'ok' ? 'text-emerald-400' : 'text-rose-400'}>
                  Alma: {sv.receive === 'ok' ? 'çalışıyor' : sv.receive}
                </div>
              </div>
            ))}
            <div className="text-slate-500">
              {testResult.servers.some((sv) => sv.send === 'ok' && sv.receive === 'ok')
                ? 'En az bir sunucu çalışıyor, mesajlaşma bu cihazda çalışır.'
                : 'Hiçbir sunucuya ulaşılamıyor.'}{' '}
              ({testResult.ms} ms)
            </div>
          </div>
        )}
      </section>

      <div>
        <h2 className="font-display text-lg font-semibold text-slate-100">
          Cihazlar
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-slate-400">
          Her iki cihaz bir kez eşleşir (QR tarayarak veya kodu yapıştırarak). Mesajlar cihazda
          şifrelenir; LampOff sunucusu sadece okunamayan veri görür.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {/* Android */}
        <section className="rounded-xl border border-slate-800 bg-[#171A21] p-4">
          <div className="flex items-center gap-2.5">
            <Smartphone className="h-4 w-4 text-slate-300" />
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Android (APK WebView &amp; Chrome)
            </h3>
          </div>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-300">
            <li>
              <strong>WebView APK:</strong> Yayınladığınız HTTPS adresini (GitHub Pages) veya{' '}
              <span className="font-mono text-slate-200">WebViewAssetLoader</span> kullanın;
              böylece <span className="font-mono">crypto.subtle</span> her zaman çalışır.
            </li>
            <li>
              <strong>Titreşim &amp; Sesli Arama:</strong> WebView içinde kamera/mikrofon için{' '}
              <span className="font-mono text-slate-200">onPermissionRequest</span> iznini
              onaylayın; sesli görüşme P2P (DTLS-SRTP) olarak şifrelenir.
            </li>
          </ul>
          <div className="mt-3 rounded-lg border border-slate-800 bg-[#111318] p-3">
            <div className="flex items-center justify-between gap-2 pb-2">
              <span className="text-[11px] font-medium text-slate-400">Android WebView Ayarı</span>
              <button
                type="button"
                onClick={() => void copySnippet('android', androidSnippet)}
                className="inline-flex min-h-[28px] items-center gap-1 rounded-md px-2 text-[11px] text-slate-300 hover:bg-slate-800"
              >
                {copiedKey === 'android' ? (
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
            <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-slate-300">
              {androidSnippet}
            </pre>
          </div>
        </section>

        {/* iPhone / iPad */}
        <section className="rounded-xl border border-slate-800 bg-[#171A21] p-4">
          <div className="flex items-center gap-2.5">
            <Smartphone className="h-4 w-4 text-slate-300" />
            <h3 className="font-display text-sm font-semibold text-slate-100">
              iPhone &amp; iPad (Safari PWA)
            </h3>
          </div>
          <ol className="mt-3 space-y-2 text-xs leading-relaxed text-slate-300">
            <li>
              1. Yayınlanan adresi <strong>Safari</strong> ile açın ve{' '}
              <strong>Paylaş &rarr; Ana Ekrana Ekle</strong> yapın.
            </li>
            <li>
              2. Ayar simgesine hızlıca 3 kez dokunun, ilk seferde arkadaşınızla QR kodlarınızı eşleştirin.
            </li>
            <li>
              3. Uygulama arka plandan uyandığında son <strong>7 günlük</strong> mesajları
              otomatik eşitler.
            </li>
            <li>
              4. Çıkmak için sağ alttaki <strong>göz</strong> simgesine basın (ya da telefonu ters çevirin).
            </li>
          </ol>
        </section>

        {/* Mac */}
        <section className="rounded-xl border border-slate-800 bg-[#171A21] p-4">
          <div className="flex items-center gap-2.5">
            <Laptop className="h-4 w-4 text-slate-300" />
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Mac (Safari / Chrome)
            </h3>
          </div>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-300">
            <li>
              <strong>Safari:</strong> Üst menüden <em>Dosya &rarr; Dock&apos;a Ekle</em> ile
              bağımsız uygulama olarak kurun.
            </li>
            <li>
              <strong>Hızlı Gizleme:</strong> <span className="font-mono text-slate-200">Esc</span>{' '}
              tuşuna basın veya boş alana çift tıklayın.
            </li>
          </ul>
        </section>

        {/* Windows */}
        <section className="rounded-xl border border-slate-800 bg-[#171A21] p-4">
          <div className="flex items-center gap-2.5">
            <Monitor className="h-4 w-4 text-slate-300" />
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Windows (Edge / Chrome)
            </h3>
          </div>
          <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-300">
            <li>
              <strong>Kurulum:</strong> Üstteki <em>Uygulamayı Yükle</em> düğmesiyle masaüstü
              uygulaması olarak ekleyin.
            </li>
            <li>
              <strong>Anında Gizleme:</strong> <span className="font-mono text-slate-200">Esc</span>{' '}
              tuşu veya çift tıklama anında yapay zeka sohbetine döner.
            </li>
          </ul>
        </section>
      </div>

      {/* GitHub Pages Deployment */}
      <section className="rounded-xl border border-slate-800 bg-[#171A21] p-5">
        <div className="flex items-center gap-2.5">
          <Globe className="h-4 w-4 text-slate-300" />
          <h3 className="font-display text-sm font-semibold text-slate-100">
            GitHub Pages Üzerinde Ücretsiz Yayınlama
          </h3>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-slate-300">
          Ek sunucu gerektirmez; statik derleme çıktısını GitHub Pages&apos;e yüklediğinizde hem
          yapay zeka yüzü hem de şifreli sohbet tüm cihazlarda çalışır.
        </p>
        <div className="mt-3 rounded-lg border border-slate-800 bg-[#111318] p-3">
          <div className="flex items-center justify-between gap-2 pb-2">
            <span className="text-[11px] font-medium text-slate-400">Derleme Komutları</span>
            <button
              type="button"
              onClick={() => void copySnippet('gh', ghPagesSnippet)}
              className="inline-flex min-h-[28px] items-center gap-1 rounded-md px-2 text-[11px] text-slate-300 hover:bg-slate-800"
            >
              {copiedKey === 'gh' ? (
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
          <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-slate-300">
            {ghPagesSnippet}
          </pre>
        </div>
      </section>
    </div>
  );
};
