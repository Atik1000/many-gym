"use client";

import { EmptyState } from "@/components/ui/parts";
import { LuUsers } from "react-icons/lu";

import { MotionButton } from "@/components/ui/Motion";
import { useMemo, useState } from "react";
import { LuEllipsis as MoreHorizontal, LuPlus as Plus, LuSearch as Search, LuX as X, LuSend, LuShieldCheck, LuUserCheck, LuX } from "react-icons/lu";
import { useToast } from "@/components/ui/Toast";
import { Avatar, ConfirmModal, Pagination, Pill, Select, usePaged } from "@/components/ui/parts";
import { MEMBERS_KEY, type Member } from "@/lib/members";
import { DEFAULT_ROLES, PEOPLE_KEY, ROLES_KEY, STATUS_LABEL, STATUS_TONE, displayName, isValidEmail, type Person, type Role, isTrainer, isAdministrator } from "@/lib/people";
import { useResource } from "@/lib/api";
import { peopleActions } from "@/lib/api/actions";
import { btnGhost, btnPrimary, card, errorText, hint, input, label } from "@/lib/ui";
import RolesTab from "./RolesTab";
import { useAuth } from "@/components/AuthProvider";

export default function PeoplePage() {
  const toast = useToast();
  const { can } = useAuth();
  const [people, , ready] = useResource<Person>(PEOPLE_KEY);
  const [roles] = useResource<Role>(ROLES_KEY);
  const [members] = useResource<Member>(MEMBERS_KEY);
  const [tab, setTab] = useState<"people" | "roles">("people");
  const [q, setQ] = useState(""); const [roleF, setRoleF] = useState("all"); const [statusF, setStatusF] = useState("all");
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState(""); const [roleId, setRoleId] = useState(""); const [err, setErr] = useState("");
  const [menu, setMenu] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Person | null>(null);
  const [changing, setChanging] = useState<Person | null>(null);
  const [activating, setActivating] = useState<string | null>(null);

  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? "Unknown role";
  const assigned = useMemo(() => { const m = new Map<string, number>(); members.forEach((x) => x.trainerId && m.set(x.trainerId, (m.get(x.trainerId) ?? 0) + 1)); return m; }, [members]);
  const shown = people.filter((p) => (roleF === "all" || p.roleId === roleF) && (statusF === "all" || p.status === statusF) && `${p.name} ${p.email}`.toLowerCase().includes(q.trim().toLowerCase()));
  const pg = usePaged(shown, 8, `${roleF}|${statusF}|${q}`);
  const custom = roles.filter((r) => !r.builtIn);

  /**
   * `POST /access-control/staff/` attaches an already-registered account to a role, with status `invited`.
   * No endpoint lets the invited person redeem that (known-issues #3), and since they must already have an
   * account there is no later "first registration" for the server to activate them on. The only route to
   * `active` is `PATCH /access-control/staff/{id}/`, so activation is an explicit admin action here.
   */
  const invite = async () => {
    if (!isValidEmail(email)) return setErr("Enter a valid email address");
    if (!roleId) return setErr("Choose a role for this person");
    if (people.some((p) => p.email.toLowerCase() === email.trim().toLowerCase())) return setErr("This person is already on your team");
    const problem = await peopleActions.invite(email.trim(), roleId);
    if (problem) return setErr(problem);
    toast(`${email.trim()} added — activate them to give access`); setEmail(""); setErr(""); setInviting(false);
  };
  const activate = async (p: Person) => {
    setActivating(p.id);
    const problem = await peopleActions.setStatus(p.id, "active");
    setActivating(null);
    toast(problem ?? `${displayName(p) === "Invitation pending" ? p.email : displayName(p)} now has access`);
  };
  const lastAdmin = (p: Person) => isAdministrator(p) && people.filter((x) => isAdministrator(x) && x.status === "active").length <= 1;

  return (
    <>
      <div className={card}>
        <div className="flex items-center gap-1 border-b border-line px-3">
          {(["people", "roles"] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`border-b-2 px-5 py-3.5 font-semibold capitalize ${tab === t ? "border-primary text-primary-ink" : "border-transparent text-muted"}`}>{t}</button>
          ))}
          {tab === "people" && can("Invite/add people") && <MotionButton className={`${btnPrimary} my-2 ml-auto`} onClick={() => setInviting(true)}><Plus size={18} />Add Person</MotionButton>}
        </div>

        {tab === "roles" ? (!ready ? <p className="p-10 text-center text-muted">Loading…</p> : <RolesTab roles={roles} people={people} />) : (
          <div className="grid grid-cols-1 items-start gap-5 p-5 xl:grid-cols-[minmax(0,1fr)_340px]">
            <div>
              <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_190px_170px]">
                <label className="relative"><Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input className={`${input} pl-10`} placeholder="Search name or email…" value={q} onChange={(e) => setQ(e.target.value)} /></label>
                <Select aria-label="Role" value={roleF} onChange={(e) => setRoleF(e.target.value)}><option value="all">All Roles</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
                <Select aria-label="Status" value={statusF} onChange={(e) => setStatusF(e.target.value)}><option value="all">All Statuses</option><option value="active">Active</option><option value="invited">Invited</option><option value="inactive">Inactive</option></Select>
              </div>
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="rt w-full min-w-[640px] text-left">
                  <thead className="bg-background text-muted"><tr>{["Person", "Role", "Status", "Actions"].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr></thead>
                  <tbody>
                    {!ready && <tr><td colSpan={4} className="p-8 text-center text-muted">Loading…</td></tr>}
                    {ready && shown.length === 0 && <tr><td colSpan={4} className="p-8 text-center text-muted"><EmptyState icon={LuUsers} title="No people match" hint="Try a different search or filter." /></td></tr>}
                    {pg.view.map((p) => (
                      <tr key={p.id} className="border-t border-line">
                        <td className="px-4 py-3"><div className="flex items-center gap-3"><Avatar name={p.name || p.email} /><div><b className="block">{displayName(p)}</b><span className="text-muted">{p.email}</span></div></div></td>
                        <td className="px-4"><Pill tone={isTrainer(p) ? "purple" : "gray"}>{p.roleName || roleName(p.roleId)}</Pill></td>
                        <td className="px-4"><Pill tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</Pill></td>
                        <td className="px-4">
                          {/* No endpoint redeems a staff invitation, so an admin grants access directly. */}
                          {p.status !== "active" && (can("Edit people")
                            ? <button className="mr-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold text-primary-ink hover:bg-primary-50 disabled:opacity-50" disabled={activating === p.id} onClick={() => void activate(p)}><LuUserCheck size={15} />{activating === p.id ? "Activating…" : p.status === "invited" ? "Activate" : "Reactivate"}</button>
                            : <span className="mr-2 text-[13px] text-muted">{p.status === "invited" ? "Waiting for an admin to activate" : "Access switched off"}</span>)}
                          {(can("Edit people") || can("Remove people")) && <span className="relative inline-block">
                            <button aria-label={`Actions for ${displayName(p)}`} onClick={() => setMenu(menu === p.id ? null : p.id)} className="rounded-lg p-1.5 text-muted hover:bg-background"><MoreHorizontal size={18} /></button>
                            {menu === p.id && (<>
                              <div className="fixed inset-0 z-10" onClick={() => setMenu(null)} />
                              <div className="absolute right-0 top-9 z-20 min-w-[170px] rounded-[10px] border border-line bg-surface p-1.5 shadow-xl">
                                {can("Edit people") && <button className="block w-full rounded-lg px-3 py-2 text-left hover:bg-background" onClick={() => { setChanging(p); setMenu(null); }}>Change role</button>}
                                {can("Remove people") && <button className="block w-full rounded-lg px-3 py-2 text-left text-bad hover:bg-background" onClick={() => { setRemoving(p); setMenu(null); }}>Remove</button>}
                              </div>
                            </>)}
                          </span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="border-t border-line"><Pagination {...pg} noun="people" /></div>
              </div>
            </div>

            <div className="grid gap-5">
              {inviting && (
                <section className="rounded-xl border border-line p-5">
                  <div className="mb-4 flex items-center justify-between"><h3 className="text-xl font-bold">Add a person</h3><button aria-label="Close" onClick={() => setInviting(false)} className="text-muted"><X size={20} /></button></div>
                  <label htmlFor="iemail" className={label}>Email <span className="text-bad">*</span></label>
                  <input id="iemail" type="email" className={input} value={email} onChange={(e) => { setEmail(e.target.value); setErr(""); }} placeholder="jordan@example.com" />
                  {err && <p className={errorText}>{err}</p>}
                  <label htmlFor="irole" className={`${label} mt-4`}>Role <span className="text-bad">*</span></label>
                  <Select id="irole" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                    <option value="">Choose a role…</option>
                    <optgroup label="Default Roles">{DEFAULT_ROLES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup>
                    {custom.length > 0 && <optgroup label="Custom Roles">{custom.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</optgroup>}
                  </Select>
                  <p className={hint}>They need a manygym account already — ask them to sign up first, then add them here with a role. They start as Invited and can&apos;t accept it themselves: press Activate on their row to give them access.</p>
                  <div className="mt-4 grid grid-cols-2 gap-3"><MotionButton className={btnGhost} onClick={() => setInviting(false)}><LuX size={17} />Cancel</MotionButton><MotionButton className={btnPrimary} onClick={invite}><LuSend size={17} />Add to team</MotionButton></div>
                </section>
              )}
              <section className="flex h-64 flex-col items-center justify-center gap-4 rounded-xl border border-line p-5 text-center">
                <div><h3 className="text-lg font-bold">Manage Roles</h3><p className="text-muted">{DEFAULT_ROLES.length} default roles · {custom.length} custom role{custom.length === 1 ? "" : "s"}</p></div>
                <MotionButton className={btnGhost} onClick={() => setTab("roles")}><LuShieldCheck size={17} />View Roles</MotionButton>
              </section>
            </div>
          </div>
        )}
      </div>

      <ConfirmModal open={!!removing} title="Remove person?" confirmLabel="Remove" onClose={() => setRemoving(null)}
        body={removing && lastAdmin(removing)
          ? <>{displayName(removing)} is the only active Administrator. Assign another Administrator before removing them.</>
          : <>{removing && displayName(removing)} will lose access to this gym.{removing && (assigned.get(removing.id) ?? 0) > 0 ? ` Their ${assigned.get(removing.id)} assigned members will become unassigned.` : ""}</>}
        onConfirm={async () => { if (removing && !lastAdmin(removing)) { const e = await peopleActions.revoke(removing.id); toast(e ?? "Person removed"); } setRemoving(null); }} />

      {changing && (
        <ConfirmModal open title={`Access for ${displayName(changing)}`} confirmLabel="Save" danger={false} onClose={() => setChanging(null)}
          body={<>
            <p className="mb-3 rounded-xl bg-warn-bg px-4 py-3 text-warn">The API has no endpoint that changes an existing staff member&apos;s role — only their status. To move someone to a different role, remove them and invite them again.</p>
            <Select aria-label="Status" defaultValue={changing.status === "active" ? "active" : "inactive"} id="newstatus">
              <option value="active">Active</option><option value="inactive">Inactive</option>
            </Select>
          </>}
          onConfirm={async () => {
            const v = (document.getElementById("newstatus") as HTMLSelectElement).value as "active" | "inactive";
            if (lastAdmin(changing) && v !== "active") { toast("Keep at least one active Administrator"); return; }
            const e = await peopleActions.setStatus(changing.id, v);
            setChanging(null); toast(e ?? "Status updated");
          }} />
      )}
    </>
  );
}
