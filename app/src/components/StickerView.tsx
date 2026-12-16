import { StickerDef } from '../lib/stickers';

export function StickerView({ s, small = false }: { s: StickerDef; small?: boolean }) {
  const size = small ? 'h-[72px] w-[72px] rounded-2xl' : 'h-32 w-32 rounded-3xl';
  return (
    <div className={`relative flex ${size} select-none flex-col items-center justify-center bg-gradient-to-br ${s.bg} shadow-lg`}>
      <span className={small ? 'text-3xl leading-none' : 'text-6xl leading-none'} style={{ filter: 'drop-shadow(0 2px 2px rgba(0,0,0,.25))' }}>
        {s.e}
      </span>
      {s.t && (
        <span
          className={`mt-1 max-w-full truncate px-1 font-display font-extrabold text-white ${small ? 'text-[9px]' : 'text-sm'}`}
          style={{ textShadow: '0 1px 2px rgba(0,0,0,.45)' }}
        >
          {s.t}
        </span>
      )}
    </div>
  );
}
