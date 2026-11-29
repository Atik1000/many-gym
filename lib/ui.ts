// Shared Tailwind class recipes so every page's buttons, inputs and cards match.
export const card = "rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(20,20,43,.04),0_8px_24px_-12px_rgba(20,20,43,.08)]";
const btn = "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] px-4 py-2 font-semibold outline-none transition-[background-color,border-color,box-shadow,color] duration-200 focus-visible:ring-4 focus-visible:ring-primary/25 disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none";
/** "Edit"-style buttons: white background, dark text (brand spec), on every state. */
export const btnGhost = `${btn} border border-line bg-white text-foreground shadow-[0_1px_2px_rgba(18,22,18,.06)] hover:border-foreground/25 hover:text-foreground hover:shadow-[0_4px_12px_-4px_rgba(18,22,18,.18)]`;
/** The main action: brand green with dark text (the green is too light for white text). */
export const btnPrimary = `${btn} border border-primary-600 bg-primary text-on-primary shadow-[0_6px_14px_-6px_rgba(74,140,40,.55)] hover:bg-primary-600 hover:shadow-[0_10px_20px_-8px_rgba(74,140,40,.6)]`;
export const input =
  "w-full rounded-[10px] border border-line bg-surface px-3 py-2 outline-none focus:border-primary focus:ring-3 focus:ring-primary-50 disabled:bg-background disabled:text-muted";
export const label = "mb-1.5 block text-[13px] font-semibold";
export const hint = "mt-1 text-xs text-muted";
export const errorText = "mt-1 text-xs text-bad";

// Follow buttons carry their state in colour: green once following, amber while a request is waiting.
export const FOLLOWING = "!border-ok/30 !bg-ok-bg !text-ok hover:!border-ok/50";
export const REQUESTED = "!border-warn/30 !bg-warn-bg !text-warn hover:!border-warn/50";
