import { ApiError } from "@/lib/api/http";

/** Turns the API's nested `details` (e.g. `days[0].meals[1].items[0].serving_quantity`) into readable lines. */
function flatten(v: unknown, path: string, out: string[]) {
  if (v == null) return;
  if (typeof v === "string") return void out.push(path ? `${path}: ${v}` : v);
  if (Array.isArray(v)) {
    if (v.every((x) => typeof x === "string")) return void (v.length && out.push(path ? `${path}: ${v[0]}` : String(v[0])));
    return v.forEach((x, i) => flatten(x, `${path} ${i + 1}`.trim(), out));
  }
  if (typeof v === "object") for (const [k, x] of Object.entries(v)) flatten(x, `${path} ${k.replace(/_/g, " ")}`.trim(), out);
}

/** What went wrong, for the screen. `byStatus` gives a better sentence for a status the caller expects. */
export function problemsOf(e: unknown, fallback: string, byStatus: Record<number, string> = {}): string[] {
  if (!(e instanceof ApiError)) return [fallback];
  if (byStatus[e.status]) return [byStatus[e.status]];
  if (e.status === 403) return ["Your role doesn't allow this."];
  const lines: string[] = [];
  flatten(e.details, "", lines);
  return lines.length ? [...new Set(lines)].slice(0, 8) : [e.message || fallback];
}
