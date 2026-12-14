"use client";

/**
 * Messages — the full-screen chat: conversations on the left, the open thread on the right, filling the window
 * under the top bar (`data-fullscreen` drops the page column's width and padding). On small screens the two take turns. The engine is `useMessaging`; the same thread also runs in the floating chat box
 * (`ChatDock`) on every other page.
 *
 * `/messages?user=<id>` opens — or starts — the personal conversation with that person, which is how profiles
 * and search results link here. "New message" finds someone among the person's follows and followers.
 */
import { LuLock, LuMessageCircle, LuRefreshCw } from "react-icons/lu";
import { Select } from "@/components/ui/parts";
import { useResource } from "@/lib/api";
import { MEMBERS_KEY, fullName, type Member } from "@/lib/members";
import { ConversationList, NewMessageButton, Thread } from "./ChatParts";
import { useMessaging } from "./useMessaging";

const iconBtn = "grid h-10 w-10 shrink-0 place-items-center rounded-xl text-muted outline-none transition-colors hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-40";
const composeBtn = "grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-on-primary shadow-[0_6px_14px_-6px_rgba(74,140,40,.55)] outline-none transition-colors hover:bg-primary-600 focus-visible:ring-2 focus-visible:ring-primary/40";

export default function MessagesPage() {
  const m = useMessaging({ readQuery: true });
  const [memberRows] = useResource<Member>(MEMBERS_KEY);
  // Only members linked to a user account can be messaged; the directory row carries that id.
  const members = memberRows.filter((x) => x.userId).map((x) => ({ id: x.id, name: fullName(x), userId: x.userId! }));

  return (
    <div data-fullscreen className="grid h-[calc(100dvh-60px)] min-h-[460px] w-full lg:grid-cols-[340px_minmax(0,1fr)]">
      <aside className={`${m.active ? "hidden lg:flex" : "flex"} min-h-0 flex-col border-line bg-surface pt-2 lg:border-r`}>
        <div className="flex items-center gap-2 px-3 pb-3 pt-2">
          <h1 className="flex-1 text-[28px] font-extrabold tracking-tight">Messages</h1>
          <button aria-label="Refresh" title="Refresh" disabled={m.loading} onClick={() => void m.refresh()} className={iconBtn}><LuRefreshCw size={16} /></button>
          <NewMessageButton m={m} className={composeBtn} />
        </div>
        {/* Members can only be picked from the gym's inbox — the list is the gym's, and so is the conversation. */}
        {m.scope === "gym" && members.length > 0 && (
          <div className="px-3 pb-2">
            <Select aria-label="Start a conversation with a member" value="" disabled={m.starting}
              onChange={(e) => { if (e.target.value) void m.startWith(e.target.value); }}>
              <option value="">Message a member…</option>
              {members.map((x) => <option key={x.id} value={x.userId}>{x.name}</option>)}
            </Select>
          </div>
        )}
        {m.startProblem && <p role="alert" className="mx-3 mb-2 rounded-xl bg-warn-bg px-3 py-2 text-[13px] text-warn">{m.startProblem}</p>}
        {!m.registered && !m.loading && (
          <p className="mx-3 mb-2 rounded-xl bg-background px-3 py-2 text-[13px] text-muted">
            This browser isn&apos;t set up to receive messages yet.{" "}
            <button onClick={() => void m.registerDevice()} disabled={m.busy} className="font-semibold text-primary-ink">Set it up</button>
          </p>
        )}
        <ConversationList m={m} />
      </aside>

      <section className={`${m.active ? "flex" : "hidden lg:flex"} min-h-0 flex-col overflow-hidden bg-surface`}>
        {m.active ? (
          <Thread m={m} onBack={m.closeConversation} />
        ) : (
          <div className="m-auto grid max-w-xs place-items-center gap-2 p-8 text-center">
            <span className="grid h-16 w-16 place-items-center rounded-full bg-primary-50 text-primary-ink"><LuMessageCircle size={30} /></span>
            <b className="text-lg">Your messages</b>
            <p className="text-muted">Pick a conversation to read it, or start a new one.</p>
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted"><LuLock size={12} />End-to-end encrypted — only the two of you can read them.</p>
          </div>
        )}
      </section>
    </div>
  );
}
