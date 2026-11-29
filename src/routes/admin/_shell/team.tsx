import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { UserPlus, MessageSquare } from "lucide-react";
import { useAdmin } from "@/lib/admin-store";
import {
  Button,
  EmptyRow,
  Field,
  Panel,
  Pill,
  SearchBox,
  TableWrap,
  formatDate,
  inputClass,
} from "@/components/admin/AdminUI";
import {
  createTeamMember,
  deleteTeamMember,
  resetTeamPassword,
  setTeamMemberActive,
  updateTeamMember,
  assignRequestToTeam,
} from "@/lib/api/admin.functions";
import { PresenceDot, getPresenceStatus, isOnline } from "@/components/team/PresenceDot";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/_shell/team")({ component: AdminTeam });

/** Mirrors the permissions JSONB shape stored in team_members.permissions */
interface TeamPermissions {
  can_manage_team: boolean;
  can_view_analytics: boolean;
  can_delete_messages: boolean;
  can_post_news: boolean;
}

function parsePerms(raw: unknown): TeamPermissions {
  const p = (raw ?? {}) as Partial<TeamPermissions>;
  return {
    can_manage_team: p.can_manage_team ?? false,
    can_view_analytics: p.can_view_analytics ?? false,
    can_delete_messages: p.can_delete_messages ?? false,
    can_post_news: p.can_post_news ?? true,
  };
}

const BLANK = {
  full_name: "",
  email: "",
  phone: "",
  avatar_url: "",
  password: "",
  job_title: "Support Executive",
  role: "team" as "team" | "admin",
  active: true,
  permissions: {
    can_manage_team: false,
    can_view_analytics: false,
    can_delete_messages: false,
    can_post_news: true,
  } as TeamPermissions,
};

function AdminTeam() {
  const navigate = useNavigate();
  const { team, profiles, roles, requestsPage, refresh, profileOf, stats } = useAdmin();
  const [q, setQ] = useState("");
  const [form, setForm] = useState({ ...BLANK });
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [assignTo, setAssignTo] = useState("");
  // Inline permissions editor state (replaces window.confirm)
  const [editPerms, setEditPerms] = useState<TeamPermissions | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | "online" | "away" | "offline">("all");
  const [tick, setTick] = useState(0);

  // Periodic 10s tick to re-evaluate isOnline (based on 90s heartbeat expiry)
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 10000);
    return () => clearInterval(timer);
  }, []);

  const onlineCount = useMemo(
    () => team.filter((t) => isOnline(t.availability_status, (t as any).last_seen_at)).length,
    [team, tick],
  );
  const awayCount = useMemo(
    () => team.filter((t) => getPresenceStatus(t.availability_status, (t as any).last_seen_at) === "away").length,
    [team, tick],
  );
  const offlineCount = useMemo(
    () => Math.max(0, team.length - onlineCount - awayCount),
    [team.length, onlineCount, awayCount],
  );

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return team
      .map((t) => ({ member: t, profile: profiles.find((p) => p.id === t.id) }))
      .filter(({ member, profile }) => {
        if (statusFilter !== "all") {
          const st = getPresenceStatus(member.availability_status, (member as any).last_seen_at);
          if (st !== statusFilter) return false;
        }
        if (!term) return true;
        return (
          (profile?.full_name ?? "").toLowerCase().includes(term) ||
          (profile?.email ?? "").toLowerCase().includes(term) ||
          member.job_title.toLowerCase().includes(term) ||
          member.team_code.toLowerCase().includes(term)
        );
      });
  }, [team, profiles, q, statusFilter, tick]);

  const detail = team.find((t) => t.id === selected) ?? null;
  const detailProfile = profileOf(detail?.id);
  const detailRequests = requestsPage.filter((r) => r.assigned_team_id === detail?.id);
  const detailStat = (stats?.perTeam ?? []).find((t) => t.id === detail?.id);
  const detailTotal = detailStat?.total ?? 0;
  const detailDone = detailStat?.done ?? 0;
  const detailRole = roles.find((r) => r.user_id === detail?.id)?.role ?? "team";
  const unassigned = requestsPage.filter(
    (r) => !r.assigned_team_id && !["completed", "cancelled"].includes(r.status),
  );

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      await refresh();
      setMsg({ tone: "ok", text: ok });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof Error ? e.message : "Action failed" });
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    await run(async () => {
      await createTeamMember({
        data: { ...form, phone: form.phone || undefined, avatar_url: form.avatar_url || undefined },
      });
      setForm({ ...BLANK });
      setShowForm(false);
    }, "Team member created. Share their special access code for them to sign in.");
  };

  return (
    <div className="space-y-4">
      {msg && (
        <p
          role="status"
          className={`rounded-xl border px-3 py-2 text-[11px] ${
            msg.tone === "ok"
              ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
              : "border-red-400/30 bg-red-400/10 text-red-300"
          }`}
        >
          {msg.text}
        </p>
      )}

      <Panel
        title={`Team members (${team.length})`}
        action={
          <Button onClick={() => setShowForm((s) => !s)}>
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />{" "}
            {showForm ? "Cancel" : "Add member"}
          </Button>
        }
      >
        {showForm && (
          <form
            onSubmit={(e) => void submit(e)}
            className="mb-4 grid gap-3 rounded-xl border border-border-subtle bg-bg p-3 sm:grid-cols-2"
          >
            <Field label="Full name">
              <input
                required
                className={inputClass}
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              />
            </Field>
            <Field label="Email">
              <input
                required
                type="email"
                className={inputClass}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </Field>
            <Field label="Phone">
              <input
                className={inputClass}
                value={form.phone}
                type="tel"
                maxLength={10}
                placeholder="10-digit mobile number"
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, "");
                  if (val.length <= 10) setForm({ ...form, phone: val });
                }}
              />
            </Field>
            <Field label="Photo URL">
              <input
                className={inputClass}
                value={form.avatar_url}
                onChange={(e) => setForm({ ...form, avatar_url: e.target.value })}
              />
            </Field>
            <Field label="Password (Default for new members)">
              <input
                required
                minLength={8}
                type="text"
                className={`${inputClass} font-mono text-brand-light opacity-80`}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </Field>

            <Field label="Department / job title">
              <input
                className={inputClass}
                value={form.job_title}
                onChange={(e) => setForm({ ...form, job_title: e.target.value })}
              />
            </Field>
            <Field label="Role">
              <select
                className={inputClass}
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as "team" | "admin" })}
              >
                <option value="team">Team</option>
                <option value="admin">Admin</option>
              </select>
            </Field>
            <Field label="Status">
              <select
                className={inputClass}
                value={form.active ? "active" : "suspended"}
                onChange={(e) => setForm({ ...form, active: e.target.value === "active" })}
              >
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
            </Field>
            <div className="sm:col-span-2">
              <h4 className="text-xs font-semibold text-white mb-2">Team Permissions</h4>
              <div className="flex flex-wrap gap-4 mb-4">
                <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.permissions.can_manage_team}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        permissions: { ...form.permissions, can_manage_team: e.target.checked },
                      })
                    }
                  />
                  Manage Team
                </label>
                <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.permissions.can_view_analytics}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        permissions: { ...form.permissions, can_view_analytics: e.target.checked },
                      })
                    }
                  />
                  View Analytics
                </label>
                <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.permissions.can_delete_messages}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        permissions: { ...form.permissions, can_delete_messages: e.target.checked },
                      })
                    }
                  />
                  Delete Messages
                </label>
                <label className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.permissions.can_post_news}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        permissions: { ...form.permissions, can_post_news: e.target.checked },
                      })
                    }
                  />
                  Post News &amp; Vacancies
                </label>
              </div>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating…" : "Create team member"}
              </Button>
            </div>
          </form>
        )}

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={cn(
              "rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
              statusFilter === "all"
                ? "bg-brand text-white"
                : "bg-surface-2 text-text-muted hover:text-white border border-border-subtle"
            )}
          >
            All ({team.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter("online")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
              statusFilter === "online"
                ? "bg-emerald-500 text-white shadow-[0_0_12px_rgba(16,185,129,0.4)]"
                : "bg-surface-2 text-emerald-400 hover:text-emerald-300 border border-emerald-500/20"
            )}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            Online ({onlineCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter("away")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
              statusFilter === "away"
                ? "bg-amber-500 text-white"
                : "bg-surface-2 text-amber-400 hover:text-amber-300 border border-amber-500/20"
            )}
          >
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            Away ({awayCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter("offline")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
              statusFilter === "offline"
                ? "bg-zinc-600 text-white"
                : "bg-surface-2 text-text-muted hover:text-white border border-border-subtle"
            )}
          >
            <span className="h-2 w-2 rounded-full bg-zinc-500" />
            Offline ({offlineCount})
          </button>
        </div>

        <div className="mb-3">
          <SearchBox
            value={q}
            onChange={setQ}
            label="Search team"
            placeholder="Name, email, code…"
          />
        </div>

        <TableWrap>
          <thead>
            <tr className="text-[10px] uppercase tracking-wide text-text-muted">
              <th className="px-3 py-2 font-medium">Member</th>
              <th className="px-3 py-2 font-medium">Department</th>
              <th className="px-3 py-2 font-medium">Assigned</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Joined</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map(({ member, profile }) => {
              const teamStat = (stats?.perTeam ?? []).find((t) => t.id === member.id);
              const mineTotal = teamStat?.total ?? 0;
              const mineDone = teamStat?.done ?? 0;
              return (
                <tr key={member.id} className="border-t border-border-subtle/50">
                  <td className="px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => setSelected(member.id)}
                      className="text-left text-xs font-semibold text-white hover:text-brand-light"
                    >
                      {profile?.full_name || "Unnamed"}
                    </button>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono font-bold text-[#ff7a00] bg-[#ff7a00]/10 border border-[#ff7a00]/20 px-1.5 py-0.5 rounded shadow-[0_0_10px_rgba(255,122,0,0.1)]">
                        {member.team_code}
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard.writeText(member.team_code);
                          const btn = e.currentTarget;
                          const oldText = btn.innerText;
                          btn.innerText = "Copied!";
                          setTimeout(() => {
                            btn.innerText = oldText;
                          }, 2000);
                        }}
                        className="text-[9px] font-medium text-text-muted hover:text-brand-light transition-colors px-1.5 py-0.5 bg-surface-2 rounded border border-border-subtle"
                        title="Copy Code"
                      >
                        Copy
                      </button>
                      <span className="text-[10px] text-text-muted">·</span>
                      <span className="text-[10px] text-text-muted font-mono">
                        {profile?.email}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-text-secondary">{member.job_title}</td>
                  <td className="px-3 py-2.5 text-text-secondary">
                    {mineTotal} · {mineDone} done
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2">
                        <PresenceDot
                          availability={member.availability_status}
                          lastSeenAt={(member as any).last_seen_at}
                          showLabel
                        />
                        <Pill tone={member.is_active ? "ok" : "bad"}>
                          {member.is_active ? "Active" : "Suspended"}
                        </Pill>
                      </div>
                      {(member as any).last_seen_at && (
                        <span className="text-[9px] text-text-muted">
                          {isOnline(member.availability_status, (member as any).last_seen_at)
                            ? "Active now"
                            : `Last seen ${formatDate((member as any).last_seen_at)}`}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-text-muted">{formatDate(member.created_at)}</td>
                  <td className="px-3 py-2.5 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        variant="ghost"
                        className="gap-1.5 text-brand-light hover:text-white"
                        onClick={() =>
                          void navigate({
                            to: "/admin/chats",
                            search: { request: undefined, teamMember: member.id, type: "team" },
                          })
                        }
                        title={`Direct chat with ${profile?.full_name || "member"}`}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Chat
                      </Button>
                      <Button variant="ghost" onClick={() => setSelected(member.id)}>
                        Manage
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {!rows.length && <EmptyRow colSpan={6} text="No team members yet." />}
          </tbody>
        </TableWrap>
      </Panel>

      {detail && detailProfile && (
        <Panel
          title={`Team profile — ${detailProfile.full_name}`}
          action={
            <div className="flex items-center gap-2">
              <Button
                className="gap-1.5"
                onClick={() =>
                  void navigate({
                    to: "/admin/chats",
                    search: { request: undefined, teamMember: detail.id, type: "team" },
                  })
                }
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Direct Chat
              </Button>
              <Button variant="ghost" onClick={() => setSelected(null)}>
                Close
              </Button>
            </div>
          }
        >
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="space-y-3 rounded-xl border border-border-subtle bg-bg p-3 text-xs">
              <div>
                <p className="text-[10px] font-medium uppercase tracking-wider text-text-muted">
                  Team Access Code
                </p>
                <div className="mt-1.5 flex items-center justify-between rounded-lg border border-[#ff7a00]/20 bg-[#ff7a00]/5 p-2 font-mono text-[11px]">
                  <span className="text-[#ff7a00] font-bold">{detail.team_code}</span>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(detail.team_code);
                      alert("Code copied to clipboard!");
                    }}
                    className="text-[9px] px-1.5 py-0.5 rounded bg-[#ff7a00]/10 hover:bg-[#ff7a00]/20 text-[#ff7a00]"
                  >
                    Copy
                  </button>
                </div>
              </div>
              <div className="space-y-1 pt-1">
                <p className="text-text-secondary">Phone: {detailProfile.phone ?? "—"}</p>
                <p className="text-text-secondary">Department: {detail.job_title}</p>
                <p className="text-text-secondary">
                  Role: <span className="capitalize">{detailRole}</span>
                </p>
                <div className="flex items-center gap-2">
                  <span className="text-text-secondary">Presence:</span>
                  <PresenceDot
                    availability={detail.availability_status}
                    lastSeenAt={(detail as any).last_seen_at}
                    showLabel
                  />
                </div>
                <p className="text-text-secondary">Joined: {formatDate(detail.created_at)}</p>

                <div className="pt-2 pb-1">
                  <div className="flex items-center justify-between mb-1.5">
                    <p className="text-[10px] font-medium uppercase tracking-wider text-text-muted">
                      Permissions
                    </p>
                    {!editPerms && (
                      <button
                        type="button"
                        onClick={() => setEditPerms(parsePerms(detail.permissions))}
                        className="text-[10px] text-brand hover:underline font-semibold"
                      >
                        Edit Permissions
                      </button>
                    )}
                  </div>
                  {editPerms ? (
                    <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-2 p-2.5">
                      {(
                        [
                          ["can_manage_team", "Manage Team"],
                          ["can_view_analytics", "View Analytics"],
                          ["can_delete_messages", "Delete Messages"],
                          ["can_post_news", "Post News & Vacancies"],
                        ] as const
                      ).map(([key, label]) => (
                        <label
                          key={key}
                          className="flex items-center gap-2 text-xs text-text-secondary cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={editPerms[key]}
                            onChange={(e) =>
                              setEditPerms({ ...editPerms, [key]: e.target.checked })
                            }
                          />
                          {label}
                        </label>
                      ))}
                      <div className="flex gap-2 pt-1">
                        <Button
                          disabled={busy}
                          onClick={() =>
                            void run(
                              () =>
                                updateTeamMember({
                                  data: { id: detail.id, permissions: editPerms },
                                }),
                              "Permissions updated successfully.",
                            ).then(() => setEditPerms(null))
                          }
                        >
                          Save
                        </Button>
                        <Button variant="ghost" onClick={() => setEditPerms(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <ul className="text-text-secondary list-disc list-inside space-y-0.5">
                      <li>
                        Manage Team: {parsePerms(detail.permissions).can_manage_team ? "Yes" : "No"}
                      </li>
                      <li>
                        View Analytics:{" "}
                        {parsePerms(detail.permissions).can_view_analytics ? "Yes" : "No"}
                      </li>
                      <li>
                        Delete Messages:{" "}
                        {parsePerms(detail.permissions).can_delete_messages ? "Yes" : "No"}
                      </li>
                      <li>
                        Post News &amp; Vacancies:{" "}
                        {parsePerms(detail.permissions).can_post_news ? "Yes" : "No"}
                      </li>
                    </ul>
                  )}
                </div>
              </div>
              <p className="text-text-secondary pt-1">
                Completion rate:{" "}
                {detailTotal > 0 ? Math.round((detailDone / detailTotal) * 100) : 0}%
              </p>
              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  variant={detail.is_active ? "danger" : "primary"}
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () =>
                        setTeamMemberActive({ data: { id: detail.id, active: !detail.is_active } }),
                      "Status updated.",
                    )
                  }
                >
                  {detail.is_active ? "Suspend" : "Activate"}
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    const pwd = window.prompt("New password (min 8 characters)");
                    if (pwd)
                      void run(
                        () => resetTeamPassword({ data: { id: detail.id, password: pwd } }),
                        "Password reset.",
                      );
                  }}
                >
                  Reset password
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    const title = window.prompt("Department / job title", detail.job_title);
                    if (title !== null)
                      void run(
                        () => updateTeamMember({ data: { id: detail.id, job_title: title } }),
                        "Team member updated.",
                      );
                  }}
                >
                  Edit Title
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    const newRole = window.prompt("Enter new role (team or admin):", detailRole);
                    if (newRole === "team" || newRole === "admin") {
                      void run(
                        () => updateTeamMember({ data: { id: detail.id, role: newRole } }),
                        "Role updated.",
                      );
                    } else if (newRole !== null) {
                      alert("Invalid role. Must be 'team' or 'admin'.");
                    }
                  }}
                >
                  Edit Role
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setEditPerms(parsePerms(detail.permissions))}
                >
                  Edit Permissions
                </Button>
                <Button
                  variant="danger"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm("Delete this team member? Their requests will be unassigned.")
                    ) {
                      void run(
                        () => deleteTeamMember({ data: { id: detail.id } }),
                        "Team member removed.",
                      );
                      setSelected(null);
                    }
                  }}
                >
                  Delete
                </Button>
              </div>
            </div>

            <div className="lg:col-span-2 space-y-3">
              <div className="rounded-xl border border-border-subtle bg-bg p-3">
                <h3 className="mb-2 text-xs font-semibold text-white">Assign a request</h3>
                <div className="flex flex-wrap gap-2">
                  <select
                    className={`${inputClass} sm:max-w-xs`}
                    value={assignTo}
                    onChange={(e) => setAssignTo(e.target.value)}
                    aria-label="Select request"
                  >
                    <option value="">Select an unassigned request…</option>
                    {unassigned.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.reference} — {r.title}
                      </option>
                    ))}
                  </select>
                  <Button
                    disabled={!assignTo || busy}
                    onClick={() =>
                      void run(async () => {
                        await assignRequestToTeam({
                          data: { request_id: assignTo, team_member_id: detail.id },
                        });
                        setAssignTo("");
                      }, "Request assigned.")
                    }
                  >
                    Assign
                  </Button>
                </div>
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold text-white">
                  Assigned requests (showing {detailRequests.length} of {detailTotal})
                </h3>
                <ul className="space-y-2">
                  {detailRequests.map((r) => (
                    <li
                      key={r.id}
                      className="rounded-xl border border-border-subtle bg-bg px-3 py-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold text-white">{r.title}</span>
                        <Pill tone={r.status === "completed" ? "ok" : "brand"}>{r.status}</Pill>
                      </div>
                      <p className="mt-1 text-[11px] text-text-muted">
                        {r.reference} · {formatDate(r.last_activity_at)}
                      </p>
                    </li>
                  ))}
                  {!detailRequests.length && (
                    <li className="py-6 text-center text-xs text-text-muted">
                      Nothing assigned yet.
                    </li>
                  )}
                </ul>
              </div>
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}
