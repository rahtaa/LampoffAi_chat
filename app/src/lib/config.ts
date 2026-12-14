// Kendi Cloudflare sunucumuz. Boşsa eski yol (ntfy.sh ve göreli /api) kullanılır.
const raw = (import.meta.env.VITE_RELAY_URL as string | undefined) || '';
export const RELAY_URL = raw.replace(/\/+$/, '');
export const API_BASE = RELAY_URL;
