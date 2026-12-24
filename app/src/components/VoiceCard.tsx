import { useEffect, useRef, useState } from 'react';
import { Loader2, Pause, Play } from 'lucide-react';
import { downloadEncryptedFile, FileMeta } from '../lib/files';
import { formatDuration } from '../lib/voice';

// Decrypted recordings stay in memory only for this session (never written to disk).
const urlCache = new Map<string, string>();

/** Encrypted voice message: downloads and decrypts on first play. */
export function VoiceCard({ meta, isOwn, onError }: { meta: FileMeta; isOwn: boolean; onError: (m: string) => void }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [url, setUrl] = useState<string | null>(() => urlCache.get(meta.id) ?? null);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(meta.d ? meta.d / 1000 : 0);
  const wantPlay = useRef(false);

  useEffect(() => {
    if (url && wantPlay.current && audioRef.current) {
      wantPlay.current = false;
      void audioRef.current.play().catch(() => undefined);
    }
  }, [url]);

  // Another voice message started: stop this one.
  useEffect(() => {
    const onOther = (e: Event) => {
      if ((e as CustomEvent).detail !== meta.id) audioRef.current?.pause();
    };
    window.addEventListener('lp-voice-play', onOther);
    return () => window.removeEventListener('lp-voice-play', onOther);
  }, [meta.id]);

  const toggle = async () => {
    const a = audioRef.current;
    if (url && a) {
      if (a.paused) {
        window.dispatchEvent(new CustomEvent('lp-voice-play', { detail: meta.id }));
        void a.play().catch(() => undefined);
      } else a.pause();
      return;
    }
    if (loading) return;
    setLoading(true);
    try {
      const blob = await downloadEncryptedFile(meta);
      const u = URL.createObjectURL(blob);
      urlCache.set(meta.id, u);
      wantPlay.current = true;
      window.dispatchEvent(new CustomEvent('lp-voice-play', { detail: meta.id }));
      setUrl(u);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Sesli mesaj açılamadı.');
    } finally {
      setLoading(false);
    }
  };

  const frac = dur > 0 ? Math.min(1, pos / dur) : 0;
  // A fixed pseudo-waveform from the file id, so each message looks a bit different.
  const bars = Array.from({ length: 28 }, (_, i) => {
    const c = meta.id.charCodeAt(i % meta.id.length);
    return 0.25 + (((c * (i + 7)) % 17) / 17) * 0.75;
  });

  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    const a = audioRef.current;
    if (!a || !dur) return;
    const r = e.currentTarget.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dur;
    setPos(a.currentTime);
  };

  return (
    <div className="flex w-[230px] max-w-full items-center gap-2.5 sm:w-[260px]">
      <button
        type="button"
        onClick={() => void toggle()}
        aria-label={playing ? 'Duraklat' : 'Sesli mesajı oynat'}
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
          isOwn ? 'bg-slate-200 text-slate-900' : 'bg-emerald-400 text-emerald-950'
        }`}
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex h-7 cursor-pointer items-center gap-[2px]" onPointerDown={seek}>
          {bars.map((h, i) => (
            <span
              key={i}
              className={`w-[3px] rounded-full ${i / bars.length < frac ? (isOwn ? 'bg-slate-100' : 'bg-emerald-300') : 'bg-slate-500/70'}`}
              style={{ height: `${Math.round(h * 100)}%` }}
            />
          ))}
        </div>
        <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
          {playing || pos > 0 ? formatDuration(pos * 1000) : formatDuration(dur * 1000)}
        </div>
      </div>
      {url && (
        <audio
          ref={audioRef}
          src={url}
          preload="auto"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setPos(0);
          }}
          onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDur(d);
          }}
          className="hidden"
        />
      )}
    </div>
  );
}
