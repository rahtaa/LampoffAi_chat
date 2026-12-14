import React, { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ImageUp, RefreshCw, ScanLine, X } from 'lucide-react';

interface CyberQrScannerProps {
  onDetected: (rawValue: string) => void;
  onClose: () => void;
}

export const CyberQrScanner: React.FC<CyberQrScannerProps> = ({ onDetected, onClose }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const handledRef = useRef<boolean>(false);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraState, setCameraState] = useState<'starting' | 'active' | 'error'>('starting');
  const [statusMessage, setStatusMessage] = useState<string>('Kamera başlatılıyor...');

  useEffect(() => {
    let cancelled = false;
    handledRef.current = false;

    const stopCurrentStream = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };

    const startCamera = async () => {
      stopCurrentStream();
      setCameraState('starting');
      setStatusMessage('Optik tarayıcı başlatılıyor...');

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setCameraState('error');
        setStatusMessage(
          'Bu tarayıcıda canlı kamera erişimi kullanılamıyor. Aşağıdan görsel yükleyerek QR tarayabilirsiniz.'
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (!video) return;

        video.srcObject = stream;
        await video.play();

        setCameraState('active');
        setStatusMessage('QR kodu çerçeve içine hizalayın');

        const scanFrame = () => {
          if (cancelled || handledRef.current) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (v && c && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
            c.width = v.videoWidth;
            c.height = v.videoHeight;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imageData = ctx.getImageData(0, 0, c.width, c.height);
              const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
                inversionAttempts: 'attemptBoth',
              });
              if (decoded && decoded.data) {
                handledRef.current = true;
                stopCurrentStream();
                onDetected(decoded.data);
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };

        rafRef.current = requestAnimationFrame(scanFrame);
      } catch {
        if (!cancelled) {
          setCameraState('error');
          setStatusMessage(
            'Kamera izni verilmedi veya cihazda kamera bulunamadı. Görsel yükleyerek de tarayabilirsiniz.'
          );
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      stopCurrentStream();
    };
  }, [facingMode, onDetected]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const canvas = canvasRef.current || document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          setStatusMessage('Görsel işlenemedi.');
          return;
        }
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (decoded && decoded.data) {
          handledRef.current = true;
          onDetected(decoded.data);
        } else {
          setStatusMessage('Bu görselde geçerli bir QR kod bulunamadı.');
        }
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setStatusMessage('Görsel yüklenemedi.');
    };
    img.src = objectUrl;
  };

  return (
    <div
      data-no-hide="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-cyan-400/40 bg-[#070B16] shadow-[0_0_40px_-10px_rgba(34,211,238,0.45)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Scanner Header */}
        <div className="flex items-center justify-between border-b border-cyan-500/20 px-4 py-3">
          <div className="flex items-center gap-2">
            <ScanLine className="h-4 w-4 text-cyan-400" />
            <h3 className="font-display text-sm font-semibold tracking-wide text-slate-100">
              Optik QR Tarayıcı
            </h3>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
              aria-label="Kamerayı çevir"
              title="Kamerayı çevir"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-cyan-500/10 hover:text-cyan-300"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Kapat"
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Viewport + Cyberpunk Reticle */}
        <div className="relative aspect-square w-full overflow-hidden bg-[#03050C]">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`h-full w-full object-cover ${cameraState === 'active' ? 'opacity-100' : 'opacity-0'}`}
          />
          <canvas ref={canvasRef} className="hidden" />

          {/* Corner HUD Reticle */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-10">
            <div className="relative h-full w-full max-h-60 max-w-60">
              {/* 4 neon corner brackets */}
              <span className="absolute top-0 left-0 h-7 w-7 border-t-2 border-l-2 border-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.8)]" />
              <span className="absolute top-0 right-0 h-7 w-7 border-t-2 border-r-2 border-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.8)]" />
              <span className="absolute bottom-0 left-0 h-7 w-7 border-b-2 border-l-2 border-fuchsia-400 shadow-[0_0_12px_rgba(232,121,249,0.7)]" />
              <span className="absolute bottom-0 right-0 h-7 w-7 border-b-2 border-r-2 border-fuchsia-400 shadow-[0_0_12px_rgba(232,121,249,0.7)]" />

              {cameraState === 'active' && (
                <div className="absolute inset-x-2 top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-transparent via-cyan-400 to-transparent shadow-[0_0_10px_rgba(34,211,238,0.9)]" />
              )}
            </div>
          </div>

          {cameraState !== 'active' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
              <Camera className="h-9 w-9 text-cyan-400/70" />
              <p className="mt-3 text-xs leading-relaxed text-slate-300">{statusMessage}</p>
            </div>
          )}
        </div>

        {/* Footer Actions: Status + Image Upload Fallback */}
        <div className="space-y-3 border-t border-cyan-500/20 bg-[#050811] p-4">
          <p className="text-center font-mono text-[11px] text-cyan-300/90">{statusMessage}</p>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleImageUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-cyan-500/30 bg-[#0A0F1D] px-4 text-xs font-medium text-cyan-200 transition-colors hover:border-cyan-400/60 hover:bg-cyan-500/10"
          >
            <ImageUp className="h-4 w-4 text-cyan-400" />
            <span>Görselden / Ekran Görüntüsünden QR Tara</span>
          </button>
        </div>
      </div>
    </div>
  );
};
