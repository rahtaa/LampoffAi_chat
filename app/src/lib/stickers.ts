// Built-in stickers: sent as a tiny marker inside the encrypted message, drawn on the device
// (nothing is downloaded from anywhere).
export const STICKER_MARKER = '[[lpstk]]';

export interface StickerDef {
  id: string;
  e: string; // big emoji
  t?: string; // caption
  bg: string; // tailwind gradient classes
}

export const STICKERS: StickerDef[] = [
  { id: 'gunaydin', e: '☀️', t: 'Günaydın', bg: 'from-amber-300 to-orange-400' },
  { id: 'iyigeceler', e: '🌙', t: 'İyi geceler', bg: 'from-indigo-500 to-violet-700' },
  { id: 'seviyorum', e: '💖', t: 'Seni seviyorum', bg: 'from-pink-400 to-rose-500' },
  { id: 'ozledim', e: '🥺', t: 'Özledim', bg: 'from-sky-300 to-blue-500' },
  { id: 'tamam', e: '👌', t: 'Tamam', bg: 'from-emerald-300 to-teal-500' },
  { id: 'hahaha', e: '🤣', t: 'Hahaha', bg: 'from-yellow-300 to-amber-500' },
  { id: 'saril', e: '🤗', t: 'Sarıl', bg: 'from-orange-300 to-pink-400' },
  { id: 'opucuk', e: '😘', t: 'Öpücük', bg: 'from-rose-300 to-fuchsia-500' },
  { id: 'yoldayim', e: '🚗', t: 'Yoldayım', bg: 'from-slate-300 to-slate-500' },
  { id: 'gel', e: '🏃', t: 'Hadi gel', bg: 'from-lime-300 to-green-500' },
  { id: 'tebrikler', e: '🎉', t: 'Tebrikler', bg: 'from-fuchsia-300 to-purple-500' },
  { id: 'kizgin', e: '😤', t: 'Hıh', bg: 'from-red-400 to-rose-600' },
  { id: 'uykulu', e: '😴', t: 'Uykum var', bg: 'from-blue-300 to-indigo-500' },
  { id: 'kahve', e: '☕', t: 'Kahve?', bg: 'from-amber-600 to-yellow-800' },
  { id: 'dusun', e: '🤔', t: 'Hmm', bg: 'from-teal-300 to-cyan-500' },
  { id: 'kalp', e: '❤️‍🔥', bg: 'from-orange-400 to-red-500' },
  { id: 'aglama', e: '😭', bg: 'from-sky-400 to-indigo-500' },
];

// Removed from the panel; old messages that used them still draw, without a caption.
const RETIRED: Record<string, StickerDef> = {
  harika: { id: 'harika', e: '🤩', bg: 'from-yellow-200 to-pink-400' },
};

export function encodeStickerMessage(id: string): string {
  return STICKER_MARKER + id;
}

export function parseStickerMessage(body: string): StickerDef | null {
  if (!body.startsWith(STICKER_MARKER)) return null;
  const id = body.slice(STICKER_MARKER.length).trim();
  return STICKERS.find((s) => s.id === id) ?? RETIRED[id] ?? null;
}
