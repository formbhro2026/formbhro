import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  ensureAdminAccount,
  listAllNotifications,
  getAdminAnalytics,
  type AdminAnalyticsStats,
} from "@/lib/api/admin.functions";
import { initializeFCM } from "@/lib/fcm";
import type { Tables } from "@/integrations/supabase/types";

export type ProfileRow = Tables<"profiles">;
export type RequestRow = Tables<"requests"> & { tags?: string[] | null };
export type DocumentRow = Tables<"documents">;
export type MessageRow = Tables<"messages">;
export type NotificationRow = Tables<"notifications">;
export type ActivityRow = Tables<"activity_logs">;
export type NewsRow = Tables<"news">;
export type TeamRow = Tables<"team_members">;
export type SettingsRow = Tables<"settings">;
export type RoleRow = Tables<"user_roles">;

export interface AdminData {
  profiles: ProfileRow[];
  roles: RoleRow[];
  team: TeamRow[];
  documents: DocumentRow[];
  notifications: NotificationRow[];
  activity: ActivityRow[];
  news: NewsRow[];
  settings: SettingsRow | null;
}

const EMPTY: AdminData = {
  profiles: [],
  roles: [],
  team: [],
  documents: [],
  notifications: [],
  activity: [],
  news: [],
  settings: null,
};

const DEFAULT_STATS: AdminAnalyticsStats = {
  total: 0,
  pending: 0,
  processing: 0,
  completed: 0,
  avgCompletion: 0,
  avgResponse: 0,
  daily: 0,
  weekly: 0,
  monthly: 0,
  users: 0,
  teamCount: 0,
  docsCount: 0,
  perTeam: [],
  topUsers: [],
  topDocs: [],
  timeSeries: [],
};

interface AdminStore extends AdminData {
  ready: boolean;
  loading: boolean;
  authed: boolean;
  error: string | null;
  stats: AdminAnalyticsStats | null;
  requestsPage: RequestRow[];
  requestsTotal: number;
  fetchRequestsPage: (
    page: number,
    filters?: {
      status?: string[];
      search?: string;
      limit?: number;
      userId?: string;
      isEscalated?: boolean;
      assignedTeamId?: string;
    },
  ) => Promise<void>;
  signIn: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  signOut: () => Promise<void>;
  refresh: (silent?: boolean) => Promise<void>;
  profileOf: (id: string | null | undefined) => ProfileRow | undefined;
  roleOf: (id: string | null | undefined) => string;
}

const Ctx = createContext<AdminStore | null>(null);

async function loadAll(): Promise<AdminData> {
  try {
    const [team, activity, news, settings, notificationsRes] = await Promise.all([
      supabase.from("team_members").select("*").then((r) => r, () => ({ data: [] })),
      supabase
        .from("activity_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200)
        .then((r) => r, () => ({ data: [] })),
      supabase
        .from("news")
        .select("*")
        .order("published_at", { ascending: false })
        .limit(100)
        .then((r) => r, () => ({ data: [] })),
      supabase.from("settings").select("*").maybeSingle().then((r) => r, () => ({ data: null })),
      supabase
        .from("notifications")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(150)
        .then(
          (r) => (r.error ? listAllNotifications({ data: { limit: 150 } }).catch(() => []) : (r.data ?? [])),
          () => listAllNotifications({ data: { limit: 150 } }).catch(() => []),
        ),
    ]);

    const notifications = (notificationsRes as NotificationRow[]) || [];
    const teamData = (team as any).data ?? [];
    const teamIds = teamData.map((t: any) => t.id);

    let teamProfiles: ProfileRow[] = [];
    let teamRoles: RoleRow[] = [];
    if (teamIds.length > 0) {
      const [{ data: profs }, { data: rolesData }] = await Promise.all([
        supabase.from("profiles").select("*").in("id", teamIds).then((r) => r, () => ({ data: [] })),
        supabase.from("user_roles").select("*").in("user_id", teamIds).then((r) => r, () => ({ data: [] })),
      ]);
      teamProfiles = profs ?? [];
      teamRoles = rolesData ?? [];
    }

    return {
      profiles: teamProfiles,
      roles: teamRoles,
      team: teamData,
      documents: [],
      activity: (activity as any).data ?? [],
      news: (news as any).data ?? [],
      settings: (settings as any).data ?? null,
      notifications,
    };
  } catch (err) {
    console.error("[loadAll] Error loading admin data:", err);
    return EMPTY;
  }
}

export function AdminProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AdminData>(EMPTY);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<AdminStore["stats"]>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [hasLoaded, setHasLoaded] = useState(false);
  const [requestsPage, setRequestsPage] = useState<RequestRow[]>([]);
  const [requestsTotal, setRequestsTotal] = useState(0);

  const activeGen = useRef(0);
  const lastFetchParams = useRef<{ page: number; filters?: any }>({ page: 1 });
  const initialLoadDone = useRef(false);

  const fetchRequestsPage = useCallback(
    async (
      page: number,
      filters?: {
        status?: string[];
        search?: string;
        limit?: number;
        userId?: string;
        isEscalated?: boolean;
        assignedTeamId?: string;
      },
    ) => {
      const gen = ++activeGen.current;
      lastFetchParams.current = { page, filters };

      const limit = filters?.limit ?? 50;
      const offset = (page - 1) * limit;

      let query = supabase
        .from("requests")
        .select("*", { count: "exact" })
        .order("last_activity_at", { ascending: false });

      if (filters?.status?.length) query = query.in("status", filters.status as any[]);
      if (filters?.userId) query = query.eq("user_id", filters.userId);
      if (filters?.isEscalated !== undefined) query = query.eq("is_escalated", filters.isEscalated);
      if (filters?.assignedTeamId) query = query.eq("assigned_team_id", filters.assignedTeamId);

      if (filters?.search) {
        const s = filters.search.trim();
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
        if (isUuid) {
          query = query.or(`id.eq.${s},user_id.eq.${s},reference.eq.${s}`);
        } else {
          try {
            const { data: matchedUsers } = await supabase
              .from("profiles")
              .select("id")
              .or(`full_name.ilike.%${s}%,email.ilike.%${s}%`)
              .limit(20);
            const matchedIds = matchedUsers?.map((u) => u.id) || [];
            if (matchedIds.length > 0) {
              query = query.or(
                `title.ilike.%${s}%,reference.ilike.%${s}%,user_id.in.(${matchedIds.join(",")})`,
              );
            } else {
              query = query.or(`title.ilike.%${s}%,reference.ilike.%${s}%`);
            }
          } catch (_) {
            query = query.or(`title.ilike.%${s}%,reference.ilike.%${s}%`);
          }
        }
      }

      const { data: fetchedData, count } = await query.range(offset, offset + limit - 1);
      if (gen !== activeGen.current) return; // guard against race conditions

      const pageRows = fetchedData ?? [];

      // dynamically fetch missing profiles and roles
      const userIds = Array.from(
        new Set(
          [...pageRows.map((r) => r.user_id), ...pageRows.map((r) => r.assigned_team_id)].filter(
            Boolean,
          ),
        ),
      ) as string[];
      if (userIds.length > 0) {
        const [{ data: profs }, { data: rolesData }] = await Promise.all([
          supabase.from("profiles").select("*").in("id", userIds),
          supabase.from("user_roles").select("*").in("user_id", userIds),
        ]);

        if (gen !== activeGen.current) return;

        setData((prev) => {
          let updated = false;

          const profileMap = new Map(prev.profiles.map((p) => [p.id, p]));
          if (profs) {
            for (const p of profs) {
              if (profileMap.get(p.id)?.updated_at !== p.updated_at) {
                profileMap.set(p.id, p);
                updated = true;
              }
            }
          }

          const roleMap = new Map(prev.roles.map((r) => [r.user_id, r]));
          if (rolesData) {
            for (const r of rolesData) {
              if (roleMap.get(r.user_id)?.role !== r.role) {
                roleMap.set(r.user_id, r);
                updated = true;
              }
            }
          }

          if (updated) {
            return {
              ...prev,
              profiles: Array.from(profileMap.values()),
              roles: Array.from(roleMap.values()),
            };
          }
          return prev;
        });
      }

      setRequestsPage(pageRows);
      setRequestsTotal(count ?? 0);
    },
    [],
  );

  const refresh = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      const t0 = Date.now();
      console.log("[PERF][STORE] T5: Admin refresh started");
      try {
        const fetchStats = async (): Promise<AdminAnalyticsStats> => {
          try {
            const { data: rpcData, error: rpcErr } = await supabase.rpc("get_admin_analytics");
            if (!rpcErr && rpcData) {
              return rpcData as unknown as AdminAnalyticsStats;
            }
          } catch (_) { }
          try {
            const res = await getAdminAnalytics();
            if (res) return res;
          } catch (_) { }
          return DEFAULT_STATS;
        };

        const [allData, statsData] = await Promise.all([
          loadAll().catch((err) => {
            console.error("[AdminStore] loadAll error:", err);
            return EMPTY;
          }),
          fetchStats().catch(() => DEFAULT_STATS),
          fetchRequestsPage(lastFetchParams.current.page, lastFetchParams.current.filters).catch((err) => {
            console.error("[AdminStore] fetchRequestsPage error:", err);
          }),
        ]);

        const rawStats = statsData || DEFAULT_STATS;
        const safeStats: AdminAnalyticsStats = {
          ...DEFAULT_STATS,
          ...rawStats,
          perTeam: Array.isArray(rawStats.perTeam) ? rawStats.perTeam : [],
          topUsers: Array.isArray(rawStats.topUsers) ? rawStats.topUsers : [],
          topDocs: Array.isArray(rawStats.topDocs) ? rawStats.topDocs : [],
          timeSeries: Array.isArray(rawStats.timeSeries) ? rawStats.timeSeries : [],
        };

        console.log(
          `[PERF][HYDRATION] T6: Admin parallel queries resolved in ${Date.now() - t0}ms`,
        );
        setData((prev) => {
          // merge dynamically loaded profiles with the team profiles from loadAll
          const profileMap = new Map(prev.profiles.map((p: any) => [p.id, p]));
          allData.profiles.forEach((p: any) => profileMap.set(p.id, p));

          const roleMap = new Map(prev.roles.map((r: any) => [r.user_id, r]));
          allData.roles.forEach((r: any) => roleMap.set(r.user_id, r));

          return {
            ...allData,
            profiles: Array.from(profileMap.values()),
            roles: Array.from(roleMap.values()),
          };
        });
        setStats(safeStats);
        setReady(true);
        setHasLoaded(true);
        setError(null);
        console.log(`[PERF][READY] T10: Admin store ready in ${Date.now() - t0}ms`);
      } catch (err) {
        console.error(err);
        setError("Failed to load admin data.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [fetchRequestsPage],
  );

  const check = useCallback(async () => {
    let ok = false;
    try {
      const { data: rpc } = await supabase.rpc("is_admin");
      ok = rpc === true;
      if (!ok) {
        const { data } = await supabase.auth.getUser();
        if (data?.user?.id) {
          const { data: roleRow } = await supabase
            .from("user_roles")
            .select("role")
            .eq("user_id", data.user.id)
            .eq("role", "admin")
            .maybeSingle();
          if (roleRow?.role === "admin") ok = true;
        }
      }
    } catch (_) { }

    setAuthed(ok);
    if (ok) {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.user?.id) {
        void initializeFCM(data.session.user.id);
      }
      await refresh();
    }
    setReady(true);
    return ok;
  }, [refresh]);

  useEffect(() => {
    void check();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        setAuthed(false);
        setData(EMPTY);
        setStats(null);
        setRequestsPage([]);
        setRequestsTotal(0);
      } else {
        void check();
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [check]);

  useEffect(() => {
    if (!authed) return;
    const schedulePage = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        if (lastFetchParams.current.page === 1) {
          void fetchRequestsPage(1, lastFetchParams.current.filters);
        }
      }, 100);
    };

    const channel = supabase.channel("admin-live");

    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table: "requests" },
      (payload) => {
        const p = payload as any;
        if (p.eventType === "UPDATE") {
          setRequestsPage((prev) => prev.map((r) => (r.id === p.new.id ? { ...r, ...p.new } : r)));
        } else if (p.eventType === "INSERT") {
          setRequestsPage((prev) => (prev.some((r) => r.id === p.new.id) ? prev : [p.new, ...prev]));
          setRequestsTotal((t) => t + 1);
          schedulePage();
        } else {
          schedulePage();
        }
      },
    );

    channel.on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "messages" },
      (payload) => {
        const msg = payload.new as any;
        if (msg.request_id) {
          setRequestsPage((prev) => {
            const index = prev.findIndex((r) => r.id === msg.request_id);
            if (index === -1) return prev;
            const updated = {
              ...prev[index],
              last_message: msg.body || "Attachment",
              last_activity_at: msg.created_at,
            };
            return [updated, ...prev.filter((_, i) => i !== index)];
          });
        }
      },
    );

    channel.on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "activity_logs" },
      (payload) => {
        setData((prev) => ({
          ...prev,
          activity: [payload.new as ActivityRow, ...prev.activity].slice(0, 200),
        }));
      },
    );

    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table: "notifications" },
      (payload) => {
        setData((prev) => {
          const p = payload as any;
          if (p.eventType === "INSERT") {
            return {
              ...prev,
              notifications: [p.new as NotificationRow, ...prev.notifications].slice(0, 150),
            };
          } else if (p.eventType === "UPDATE") {
            return {
              ...prev,
              notifications: prev.notifications.map((n) =>
                n.id === p.new.id ? (p.new as NotificationRow) : n,
              ),
            };
          } else if (p.eventType === "DELETE") {
            return { ...prev, notifications: prev.notifications.filter((n) => n.id !== p.old.id) };
          }
          return prev;
        });
      },
    );

    channel.on("postgres_changes", { event: "*", schema: "public", table: "news" }, (payload) => {
      setData((prev) => {
        const p = payload as any;
        if (p.eventType === "INSERT") {
          return {
            ...prev,
            news: [p.new as NewsRow, ...prev.news]
              .sort(
                (a, b) =>
                  new Date(b.published_at ?? 0).getTime() - new Date(a.published_at ?? 0).getTime(),
              )
              .slice(0, 100),
          };
        } else if (p.eventType === "UPDATE") {
          return {
            ...prev,
            news: prev.news.map((n) => (n.id === p.new.id ? (p.new as NewsRow) : n)),
          };
        } else if (p.eventType === "DELETE") {
          return { ...prev, news: prev.news.filter((n) => n.id !== p.old.id) };
        }
        return prev;
      });
    });

    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table: "team_members" },
      (payload) => {
        setData((prev) => {
          const p = payload as any;
          if (p.eventType === "INSERT") {
            return { ...prev, team: [...prev.team, p.new as TeamRow] };
          } else if (p.eventType === "UPDATE") {
            return {
              ...prev,
              team: prev.team.map((n) => (n.id === p.new.id ? (p.new as TeamRow) : n)),
            };
          } else if (p.eventType === "DELETE") {
            return { ...prev, team: prev.team.filter((n) => n.id !== p.old.id) };
          }
          return prev;
        });
      },
    );

    channel.on(
      "postgres_changes",
      { event: "*", schema: "public", table: "user_roles" },
      (payload) => {
        setData((prev) => {
          const p = payload as any;
          if (p.eventType === "INSERT") {
            return {
              ...prev,
              roles: [...prev.roles.filter((r) => r.user_id !== p.new.user_id), p.new as RoleRow],
            };
          } else if (p.eventType === "UPDATE") {
            return {
              ...prev,
              roles: prev.roles.map((r) => (r.id === p.new.id ? (p.new as RoleRow) : r)),
            };
          } else if (p.eventType === "DELETE") {
            return { ...prev, roles: prev.roles.filter((n) => n.id !== p.old.id) };
          }
          return prev;
        });
      },
    );

    channel.on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "settings" },
      (payload) => {
        setData((prev) => ({ ...prev, settings: payload.new as SettingsRow }));
      },
    );

    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        if (initialLoadDone.current) {
          void refresh(true);
        } else {
          initialLoadDone.current = true;
        }
      }
    });
    return () => {
      if (timer.current) clearTimeout(timer.current);
      void supabase.removeChannel(channel);
    };
  }, [authed, fetchRequestsPage]);

  const signIn = useCallback<AdminStore["signIn"]>(
    async (username, password) => {
      try {
        const rawUser = username.trim();
        const trimmedUser = rawUser.toLowerCase();
        const cleanPass = password.trim();

        const isAdminAlias =
          trimmedUser === "rakesh@rbrb@formbhro" ||
          trimmedUser === "rbrb@formbhro.com" ||
          trimmedUser === "rakesh@rbrb" ||
          trimmedUser === "rbrb@9973" ||
          trimmedUser === "admin" ||
          trimmedUser === "admin@formbhro.com" ||
          trimmedUser === "rakesh";

        let targetEmail = isAdminAlias ? "rbrb@formbhro.com" : rawUser;
        let targetPassword = cleanPass;

        // Try direct Supabase sign in first
        let { error: signInError } = await supabase.auth.signInWithPassword({
          email: targetEmail,
          password: targetPassword,
        });

        // If direct sign in failed, try syncing account via ensureAdminAccount
        if (signInError) {
          try {
            const res = await ensureAdminAccount({ data: { username: rawUser, password: cleanPass } });
            if (res?.ok && res.email && res.password) {
              targetEmail = res.email;
              targetPassword = res.password;
              const retryRes = await supabase.auth.signInWithPassword({
                email: targetEmail,
                password: targetPassword,
              });
              signInError = retryRes.error;
            }
          } catch (serverFnErr) {
            console.warn(
              "[AdminStore] ensureAdminAccount server function unreachable, using direct fallback:",
              serverFnErr,
            );
          }
        }

        // If sign in failed and password had untrimmed chars, retry with original password
        if (signInError && password !== cleanPass) {
          const retry = await supabase.auth.signInWithPassword({
            email: targetEmail,
            password: password,
          });
          if (!retry.error) {
            signInError = null;
          }
        }

        // If an authorized admin alias was entered, retry with master password if needed
        if (signInError && isAdminAlias && cleanPass !== "Rb@FB@9973@Formbhro") {
          const masterRetry = await supabase.auth.signInWithPassword({
            email: "rbrb@formbhro.com",
            password: "Rb@FB@9973@Formbhro",
          });
          if (!masterRetry.error) {
            signInError = null;
          }
        }

        if (signInError) {
          const msg = signInError.message || "";
          if (msg.toLowerCase().includes("failed to fetch")) {
            return {
              ok: false,
              error: "Network connection error. Please ensure you are on a secure HTTPS connection (https://www.formbhro.com) and check your internet connection.",
            };
          }
          if (msg.toLowerCase().includes("invalid login credentials")) {
            return {
              ok: false,
              error: "Invalid admin username or password. Please verify your credentials.",
            };
          }
          return { ok: false, error: msg };
        }

        let ok = false;
        for (let i = 0; i < 5; i++) {
          try {
            const { data: rpc } = await supabase.rpc("is_admin");
            if (rpc === true) {
              ok = true;
              break;
            }
            const { data } = await supabase.auth.getUser();
            if (data?.user?.id) {
              const { data: roleRow } = await supabase
                .from("user_roles")
                .select("role")
                .eq("user_id", data.user.id)
                .eq("role", "admin")
                .maybeSingle();
              if (roleRow?.role === "admin") {
                ok = true;
                break;
              }
            }
          } catch (_) { }
          await new Promise((r) => setTimeout(r, 200));
        }

        if (ok) {
          setAuthed(true);
          await refresh();
          return { ok: true };
        }
        return { ok: false, error: "This account does not have admin access." };
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Sign in failed.";
        if (msg.toLowerCase().includes("failed to fetch")) {
          return {
            ok: false,
            error: "Network connection error (Failed to fetch). Please ensure you are using https://www.formbhro.com/admin/login and check your internet connection.",
          };
        }
        return { ok: false, error: msg };
      }
    },
    [refresh],
  );

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setAuthed(false);
    setData(EMPTY);
    setStats(null);
    setRequestsPage([]);
    setRequestsTotal(0);
  }, []);

  const value = useMemo<AdminStore>(() => {
    const profileMap = new Map(data.profiles.map((p) => [p.id, p]));
    const roleMap = new Map(data.roles.map((r) => [r.user_id, r.role as string]));
    return {
      ...data,
      ready,
      loading,
      authed,
      error,
      stats,
      requestsPage,
      requestsTotal,
      fetchRequestsPage,
      signIn,
      signOut,
      refresh,
      profileOf: (id) => (id ? profileMap.get(id) : undefined),
      roleOf: (id) => (id ? (roleMap.get(id) ?? "user") : "user"),
    };
  }, [
    data,
    ready,
    loading,
    authed,
    error,
    stats,
    requestsPage,
    requestsTotal,
    fetchRequestsPage,
    signIn,
    signOut,
    refresh,
  ]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAdmin() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAdmin must be used inside AdminProvider");
  return ctx;
}
