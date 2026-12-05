/** Inline lucide-style icons (24px grid, round 2px stroke). Only the icons the app uses. */
const PATHS = {
  // nasi: rice bowl
  bowl: <><path d="M3 11h18a9 9 0 0 1-18 0Z" /><path d="M7 11c0-2.5 2.2-4.5 5-4.5s5 2 5 4.5" /><path d="M9 20h6" /></>,
  // lauk: drumstick
  drumstick: <><path d="M15.4 15.6a6 6 0 1 0-7-7l-.2.4a6 6 0 0 0 1.3 5.3" /><path d="m11.4 12.6-6.2 6.2a1.5 1.5 0 1 1-2-2l.5-.5a1.5 1.5 0 1 1 2-2" /></>,
  // sayur: leaf
  leaf: <><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z" /><path d="M2 21c0-3 1.9-5.4 5.2-6C9.6 14.6 12 13 13 12" /></>,
  // tambahan: egg / perkedel
  egg: <><path d="M12 22c4 0 7-3 7-7.5S16 3 12 3 5 10 5 14.5 8 22 12 22Z" /></>,
  // minuman: cup with straw
  cup: <><path d="m6 8 1.8 12.2A2 2 0 0 0 9.8 22h4.4a2 2 0 0 0 2-1.8L18 8" /><path d="M5 8h14" /><path d="m12 8 3-6h3" /></>,
  camera: <><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" /><circle cx="12" cy="13" r="3" /></>,
  receipt: <><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" /><path d="M16 8H8" /><path d="M16 12H8" /><path d="M13 16H8" /></>,
  utensils: <><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" /><path d="M7 2v20" /><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7" /></>,
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`ico ${className ?? ""}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
      {PATHS[name]}
    </svg>
  );
}
