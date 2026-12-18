import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { canShareScreen } from "@/lib/utils";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCheck,
  CheckCircle,
  Clock3,
  Info,
  Eye,
  MessageSquareText,
  Paperclip,
  Pencil,
  History,
  Undo2,
  ChevronDown,
  ChevronUp,
  SmilePlus,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  X,
  Pin,
  PinOff,
  Phone,
  Video,
  Monitor,
  FileText,
  Loader2,
  Download,
  Trash2,
  Share2,
  Copy,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { downloadCsv } from "@/lib/csv-export";
import { TeamHeader } from "@/components/team/TeamHeader";
import { TeamStatusBadge, PriorityBadge } from "@/components/team/TeamStatusBadge";
import { Button } from "@/components/admin/AdminUI";
import { StatusSelect } from "@/components/team/StatusSelect";
import { CategorySelect } from "@/components/team/CategorySelect";
import { PrioritySelect } from "@/components/team/PrioritySelect";
import { TeamDocumentCard } from "@/components/team/TeamDocumentCard";
import { TeamDocumentPreview } from "@/components/team/TeamDocumentPreview";
import { CallEventBubble } from "@/components/chat/CallEventBubble";
import { EmptyState } from "@/components/common/EmptyState";
import { useTeamStore } from "@/lib/team-store";
import { setActiveChat } from "@/lib/active-chat-tracker";
import type { TeamDelivery, Priority, TeamMessage, PaymentStatus } from "@/data/team-module";
import { WorkFilters, type WorkFilterValues } from "@/components/team/WorkFilters";
import { MessageAttachment } from "@/components/team/MessageAttachment";
import { TransferButton, EscalateButton } from "@/components/team/TransferModal";
import { ChatTagButton, ChatTagBadges } from "@/components/team/ChatTagModal";
import { FloatingUserNotes } from "@/components/team/FloatingUserNotes";
import {
  PaymentStatusSelect,
  PaymentStatusBadge,
  PaymentNoteButton,
  CompletionPaymentModal,
} from "@/components/team/PaymentStatusSelect";

import { useVisualViewport } from "@/lib/use-visual-viewport";
import { useChatScroll } from "@/lib/use-chat-scroll";
import { useDialogA11y } from "@/lib/use-dialog-a11y";
import { formatBytes, kindFromFile } from "@/lib/team-files";
import type { TeamRequest } from "@/data/team-module";
import { cn } from "@/lib/utils";
import { useGlobalCall } from "@/lib/call-store";
import { listQuickReplies, extractQuickReplyImage, formatQuickReplyWithImage } from "@/lib/api/notifications";
import { renderMessageWithLinks, openExternalLink } from "@/lib/chat-links";
import type { QuickReplyRow } from "@/lib/api/types";
import { Zap, Image as ImageIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

type WorkSearch = {
  r?: string;
  id?: string;
  q?: string;
  f?: string;
  u?: string;
  rid?: string;
  t?: string;
  p?: string;
  tag?: string;
  sort?: string;
  d?: string;
  cd?: string;
};

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export const Route = createFileRoute("/team/_shell/work")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): WorkSearch => ({
    r: str(search.r) || str(search.id),
    id: str(search.id),
    q: str(search.q),
    f:
      search.f === "pending" ||
        search.f === "completed" ||
        search.f === "waiting_documents" ||
        search.f === "escalated"
        ? (search.f as string)
        : undefined,
    u: str(search.u),
    rid: str(search.rid),
    t: str(search.t),
    tag: str(search.tag),
    p: search.p === "low" || search.p === "medium" || search.p === "high" ? search.p : undefined,
    sort: search.sort === "oldest" ? "oldest" : undefined,
    d: str(search.d),
    cd: str(search.cd),
  }),
  component: WorkArea,
  head: () => ({
    meta: [
      { title: "Work Area — Formbhro Team" },
      {
        name: "description",
        content:
          "Handle every assigned Formbhro conversation, share documents and update request status.",
      },
      { property: "og:title", content: "Work Area — Formbhro Team" },
      {
        property: "og:description",
        content: "Your assigned conversations, documents and request details in one screen.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
});

function WorkArea() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const {
    member,
    requests,
    requestsHasMore,
    requestsLoadingMore,
    loadMoreRequests,
    messagesFor,
    documentsFor,
    loadDocumentsForRequest,
    getDocument,
    sendMessage,
    attachDocument,
    deleteDocument,
    setStatus,
    markRead,
    assignToMe,
    updateTags,
    updatePaymentStatus,
  } = useTeamStore();
  const { height: viewportHeight } = useVisualViewport();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [completionTarget, setCompletionTarget] = useState<{
    requestId: string;
    currentPaymentStatus: PaymentStatus;
    currentNote?: string;
  } | null>(null);

  const handleStatusUpdate = (requestId: string, s: TeamRequest["status"]) => {
    if (s === "completed") {
      const targetReq = requests.find((req) => req.id === requestId);
      setCompletionTarget({
        requestId,
        currentPaymentStatus: targetReq?.paymentStatus || "paid",
        currentNote: targetReq?.paymentNote || "",
      });
      return;
    }
    setStatus(requestId, s);
  };

  const query = search.q ?? "";
  const state = (search.f as "pending" | "completed" | "waiting_documents" | "escalated" | undefined) ?? "all";
  const priority = (search.p as Priority | undefined) ?? "all";
  const userFilter = search.u ?? "";
  const ridFilter = search.rid ?? "";
  const typeFilter = search.t ?? "";
  const sort = (search.sort as "oldest" | undefined) ?? "newest";
  const dateRange = (search.d as WorkFilterValues["dateRange"]) ?? "all";
  const customDate = search.cd ?? "";

  // Redirect legacy /team/work?r=ADM-TM... links directly to dedicated /team/admin-chat
  useEffect(() => {
    if (search.r && (search.r.startsWith("ADM-TM") || search.r === "ADM-TM-DIRECT")) {
      void navigate({ to: "/team/admin-chat", replace: true });
    }
  }, [search.r, navigate]);

  const setSearch = (patch: WorkSearch) =>
    navigate({
      to: "/team/work",
      search: (prev: WorkSearch) => ({ ...prev, ...patch }),
      replace: true,
    });

  const tagFilter = search.tag;

  const userRequests = useMemo(
    () =>
      requests.filter(
        (r) =>
          r.category !== "Team Direct Report" &&
          !r.id.startsWith("ADM-TM") &&
          !r.title?.toLowerCase().startsWith("direct chat"),
      ),
    [requests],
  );

  const users = useMemo(
    () => Array.from(new Set(userRequests.map((r) => r.userName))).sort(),
    [userRequests],
  );
  const types = useMemo(
    () => Array.from(new Set(userRequests.map((r) => r.category))).sort(),
    [userRequests],
  );
  const allTags = useMemo(
    () => Array.from(new Set(userRequests.flatMap((r) => r.tags ?? []))).sort(),
    [userRequests],
  );

  function matchesDateFilter(r: TeamRequest, range: string, custom: string) {
    if (range === "all" || !range) return true;
    const raw = r.lastActivityAt || r.assignedAtRaw || r.createdAt;
    if (!raw) return true;
    const d = new Date(raw);
    if (isNaN(d.getTime())) return true;

    const now = new Date();
    const toYMD = (date: Date) => {
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, "0");
      const day = String(date.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    };

    const targetYMD = toYMD(d);
    const todayYMD = toYMD(now);

    if (range === "today") {
      return targetYMD === todayYMD;
    }

    if (range === "yesterday") {
      const yesterday = new Date(now);
      yesterday.setDate(yesterday.getDate() - 1);
      return targetYMD === toYMD(yesterday);
    }

    if (range === "this-week") {
      const startOfWeek = new Date(now);
      const dayOfWeek = startOfWeek.getDay();
      const diff = startOfWeek.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1);
      startOfWeek.setDate(diff);
      startOfWeek.setHours(0, 0, 0, 0);
      return d >= startOfWeek;
    }

    if (range === "this-month") {
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }

    if (range === "custom" && custom) {
      return targetYMD === custom;
    }

    return true;
  }

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rid = ridFilter.trim().toLowerCase();
    let out = userRequests.filter((r) => {
      if (state === "pending" && (r.status === "completed" || r.status === "waiting-user")) return false;
      if (state === "completed" && r.status !== "completed") return false;
      if (state === "waiting_documents" && r.status !== "waiting-user") return false;
      if (state === "escalated" && !r.isEscalated) return false;
      if (
        (state as string) === "transferred" &&
        !r.isTransferred &&
        !r.tags?.some((t) => t.toLowerCase().includes("transferred"))
      )
        return false;
      if (priority !== "all" && r.priority !== priority) return false;
      if (userFilter && r.userName !== userFilter) return false;
      if (typeFilter && r.category !== typeFilter) return false;
      if (tagFilter && (!r.tags || !r.tags.includes(tagFilter))) return false;
      if (
        rid &&
        !r.id.toLowerCase().includes(rid) &&
        !(r.requestUuid && r.requestUuid.toLowerCase().includes(rid))
      )
        return false;
      if (!matchesDateFilter(r, dateRange, customDate)) return false;
      if (!q) return true;
      return `${r.userName} ${r.id} ${r.requestUuid ?? ""} ${r.userId ?? ""} ${r.category} ${r.title} ${(r.tags ?? []).join(" ")}`
        .toLowerCase()
        .includes(q);
    });
    out = out
      .slice()
      .sort((a, b) => {
        const timeA = new Date(a.lastActivityAt || a.createdAt || a.assignedAtRaw || 0).getTime();
        const timeB = new Date(b.lastActivityAt || b.createdAt || b.assignedAtRaw || 0).getTime();
        if (sort === "oldest") {
          return timeA - timeB;
        }
        return timeB - timeA;
      });
    return out;
  }, [userRequests, query, state, priority, userFilter, typeFilter, tagFilter, ridFilter, sort, dateRange, customDate]);

  const handleExportCsv = () => {
    const headers = [
      "Chat ID",
      "User ID",
      "User Name",
      "Category",
      "Title",
      "Status",
      "Priority",
      "Escalated",
      "Tags",
      "Assigned At",
      "Last Updated",
      "Created On",
    ];
    const rows = list.map((r) => [
      r.id,
      r.userId || "",
      r.userName,
      r.category,
      r.title,
      r.status === "waiting-user" ? "Waiting for Documents" : r.status,
      r.priority,
      r.isEscalated ? "Yes" : "No",
      (r.tags ?? []).join("; "),
      r.assignedAt,
      r.lastUpdated,
      r.createdOn,
    ]);
    downloadCsv("team_chats_export", headers, rows);
    toast.success(`Exported ${rows.length} conversations to CSV`);
  };

  const listUnread = useMemo(() => list.reduce((sum, r) => sum + r.unread, 0), [list]);

  const [directFoundRequest, setDirectFoundRequest] = useState<TeamRequest | null>(null);
  const [directSearching, setDirectSearching] = useState(false);

  const searchR = search.r || search.id;

  useEffect(() => {
    if (!searchR) {
      setDirectFoundRequest(null);
      return;
    }
    const alreadyFound = requests.some(
      (r) =>
        r.id === searchR ||
        r.id.toLowerCase() === searchR.toLowerCase() ||
        r.requestUuid === searchR ||
        r.id.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() ===
        searchR.replace(/[^a-zA-Z0-9]/g, "").toLowerCase(),
    );
    if (alreadyFound) return;

    let active = true;
    (async () => {
      try {
        const raw = searchR.trim();
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const hex32Regex = /^[0-9a-f]{32}$/i;
        let cleanUuid: string | null = null;
        if (uuidRegex.test(raw)) {
          cleanUuid = raw.toLowerCase();
        } else if (hex32Regex.test(raw)) {
          cleanUuid = `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20)}`.toLowerCase();
        }

        let q = supabase.from("requests").select("*, profiles:user_id(full_name, email)");
        if (cleanUuid) {
          q = q.or(`id.eq.${cleanUuid},user_id.eq.${cleanUuid}`);
        } else {
          q = q.or(`reference.ilike.%${raw}%,title.ilike.%${raw}%`);
        }
        const { data } = await q.order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (active && data) {
          const profile = (data as any).profiles;
          const mapped: TeamRequest = {
            id: data.reference || data.id,
            title: data.title || "Form Assistance",
            category: data.category || "General",
            userName: profile?.full_name || "User",
            userInitials: (profile?.full_name || "U").slice(0, 2).toUpperCase(),
            userId: data.user_id,
            status: (data.status as any) || "pending",
            priority: (data.priority as any) || "medium",
            createdOn: new Date(data.created_at).toLocaleDateString(),
            assignedAt: data.assigned_at ? new Date(data.assigned_at).toLocaleDateString() : "Just now",
            lastUpdated: new Date(data.last_activity_at || data.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            lastMessage: data.last_message || "No messages yet",
            unread: 0,
            progress: data.status === "completed" ? 100 : 50,
            assigneeId: data.assigned_team_id || "",
            timeline: [],
            isEscalated: Boolean(data.is_escalated),
            tags: (data as any).tags || [],
            requestUuid: data.id,
            chatRoomId: null,
            assignedAtRaw: data.assigned_at,
            lastActivityAt: data.last_activity_at,
            completedAt: data.completed_at,
            createdAt: data.created_at,
          };
          setDirectFoundRequest(mapped);
        }
      } catch (_) { }
    })();
    return () => {
      active = false;
    };
  }, [searchR, requests]);

  const handleDirectChatSearch = async (term?: string) => {
    const s = (term ?? query).trim();
    if (!s) return;
    setDirectSearching(true);
    try {
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const hex32Regex = /^[0-9a-f]{32}$/i;
      let cleanUuid: string | null = null;
      if (uuidRegex.test(s)) {
        cleanUuid = s.toLowerCase();
      } else if (hex32Regex.test(s)) {
        cleanUuid = `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`.toLowerCase();
      }

      let data: any = null;
      if (cleanUuid) {
        const { data: found } = await supabase
          .from("requests")
          .select("*, profiles:user_id(full_name, email)")
          .or(`id.eq.${cleanUuid},user_id.eq.${cleanUuid}`)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        data = found;
      }

      if (!data) {
        // Try searching requests by reference or title
        const { data: found } = await supabase
          .from("requests")
          .select("*, profiles:user_id(full_name, email)")
          .or(`reference.ilike.%${s}%,title.ilike.%${s}%`)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        data = found;
      }

      if (!data) {
        // Fallback: check profile by email, phone, name to find user_id
        const { data: prof } = await supabase
          .from("profiles")
          .select("id")
          .or(`email.ilike.%${s}%,phone.ilike.%${s}%,full_name.ilike.%${s}%`)
          .limit(1)
          .maybeSingle();

        if (prof?.id) {
          const { data: userReq } = await supabase
            .from("requests")
            .select("*, profiles:user_id(full_name, email)")
            .eq("user_id", prof.id)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          data = userReq;
        }
      }

      if (data) {
        const isMine = data.assigned_team_id === member?.id;
        const isPool = !data.assigned_team_id;
        const canManage = member?.role === "Administrator" || (member?.permissions as any)?.can_manage_team;

        if (!isMine && !isPool && !canManage) {
          toast.info(`Found chat ${data.reference || data.id}, but it is assigned to another team member.`);
          return;
        }

        const profile = (data as any).profiles;
        const mapped: TeamRequest = {
          id: data.reference || data.id,
          title: data.title || "Form Assistance",
          category: data.category || "General",
          userName: profile?.full_name || "User",
          userInitials: (profile?.full_name || "U").slice(0, 2).toUpperCase(),
          userId: data.user_id,
          status: (data.status as any) || "pending",
          priority: (data.priority as any) || "medium",
          createdOn: new Date(data.created_at).toLocaleDateString(),
          assignedAt: data.assigned_at ? new Date(data.assigned_at).toLocaleDateString() : "Just now",
          lastUpdated: new Date(data.last_activity_at || data.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          lastMessage: data.last_message || "No messages yet",
          unread: 0,
          progress: data.status === "completed" ? 100 : 50,
          assigneeId: data.assigned_team_id || "",
          timeline: [],
          isEscalated: Boolean(data.is_escalated),
          tags: (data as any).tags || [],
          requestUuid: data.id,
          chatRoomId: null,
          assignedAtRaw: data.assigned_at,
          lastActivityAt: data.last_activity_at,
          completedAt: data.completed_at,
          createdAt: data.created_at,
        };
        setDirectFoundRequest(mapped);
        setSearch({ r: data.reference || data.id, q: undefined });
        toast.success(`Found chat ${data.reference || data.id}`);
      } else {
        toast.info(`No chat found directly for "${s}". Showing matches from loaded requests.`);
      }
    } catch (err) {
      console.error("Direct chat search error:", err);
      toast.error("Error searching for chat.");
    } finally {
      setDirectSearching(false);
    }
  };

  const selected = searchR
    ? (requests.find(
      (r) =>
        r.id === searchR ||
        r.id.toLowerCase() === searchR.toLowerCase() ||
        r.requestUuid === searchR ||
        r.id.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() ===
        searchR.replace(/[^a-zA-Z0-9]/g, "").toLowerCase(),
    ) ?? (directFoundRequest && (directFoundRequest.id === searchR || directFoundRequest.requestUuid === searchR) ? directFoundRequest : null))
    : null;

  useEffect(() => {
    if (selected) {
      setActiveChat({
        requestId: selected.requestUuid || selected.id,
        requestRef: selected.id,
        chatRoomId: selected.chatRoomId || null,
      });
      void loadDocumentsForRequest(selected.requestUuid || selected.id, selected.userId);
    } else {
      setActiveChat(null);
    }
    return () => {
      setActiveChat(null);
    };
  }, [selected, loadDocumentsForRequest]);

  // Leaving a chat clears anything the member scrolled past but never reached.
  const openIdRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = openIdRef.current;
    if (previous && previous !== selected?.id) markRead(previous);
    openIdRef.current = selected?.id ?? null;
  }, [selected, markRead]);

  const preview = previewId ? (getDocument(previewId) ?? null) : null;

  return (
    <>
      <div className={cn("lg:block", selected && "hidden")}>
        <TeamHeader title="Work Area" />
      </div>

      <div
        className="grid min-h-0 flex-1 h-full lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,19rem)_minmax(0,1fr)_minmax(0,20rem)] overflow-hidden"
      >
        {/* LEFT — assigned chat list */}
        <section
          aria-label="Assigned conversations"
          className={cn(
            "flex min-h-0 flex-col border-r border-border-subtle bg-surface-1 pb-24 lg:pb-0",
            selected ? "hidden lg:flex" : "flex",
          )}
        >
          <WorkFilters
            values={{
              q: query,
              user: userFilter,
              rid: ridFilter,
              type: typeFilter,
              tag: tagFilter,
              state,
              priority,
              sort,
              dateRange,
              customDate,
            }}
            users={users}
            types={types}
            tags={allTags}
            shown={list.length}
            total={requests.length}
            onDirectSearch={handleDirectChatSearch}
            directSearching={directSearching}
            onChange={(patch) =>
              setSearch({
                ...("q" in patch ? { q: patch.q || undefined } : {}),
                ...("user" in patch ? { u: patch.user || undefined } : {}),
                ...("rid" in patch ? { rid: patch.rid || undefined } : {}),
                ...("type" in patch ? { t: patch.type || undefined } : {}),
                ...("tag" in patch ? { tag: patch.tag || undefined } : {}),
                ...("state" in patch ? { f: patch.state === "all" ? undefined : patch.state } : {}),
                ...("priority" in patch
                  ? { p: patch.priority === "all" ? undefined : patch.priority }
                  : {}),
                ...("sort" in patch
                  ? { sort: patch.sort === "oldest" ? "oldest" : undefined }
                  : {}),
                ...("dateRange" in patch
                  ? { d: patch.dateRange === "all" ? undefined : patch.dateRange }
                  : {}),
                ...("customDate" in patch ? { cd: patch.customDate || undefined } : {}),
              })
            }
            onReset={() =>
              setSearch({
                q: undefined,
                u: undefined,
                rid: undefined,
                t: undefined,
                tag: undefined,
                f: undefined,
                p: undefined,
                d: undefined,
                cd: undefined,
              })
            }
          />

          <div className="flex items-center justify-between border-b border-border-subtle bg-surface-2/40 px-3 py-1.5">
            <span className="text-[10px] text-text-muted">{list.length} conversations shown</span>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface-2 px-2 py-1 text-[10px] font-semibold text-text-secondary hover:text-white hover:bg-surface-3 transition-colors"
            >
              <Download className="h-3 w-3" />
              Export CSV
            </button>
          </div>

          {listUnread > 0 && (
            <div className="flex items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
              <p className="text-[11px] text-text-muted">
                {listUnread} unread {listUnread === 1 ? "message" : "messages"}
              </p>
              <button
                type="button"
                onClick={() => list.forEach((r) => r.unread > 0 && markRead(r.id))}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-brand/40 bg-brand/10 px-3 text-[11px] font-semibold text-brand-light hover:bg-brand/20"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Mark all read
              </button>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {list.length === 0 ? (
              <EmptyState
                icon={MessageSquareText}
                title="No requests assigned."
                description="Assignments from your admin will show up here."
              />
            ) : (
              <ul className="space-y-2">
                {list.map((r) => (
                  <li key={r.id}>
                    <ConversationCard request={r} active={selected?.id === r.id} />
                  </li>
                ))}
                {requestsHasMore && (
                  <li className="pt-2">
                    <button
                      onClick={() => void loadMoreRequests()}
                      disabled={requestsLoadingMore}
                      className="w-full rounded-lg border border-border-subtle bg-surface-2 py-2 text-[11px] font-semibold text-text-muted hover:text-text hover:bg-surface-3 transition-colors disabled:opacity-50"
                    >
                      {requestsLoadingMore ? "Loading..." : "Load More"}
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>
        </section>

        {/* CENTER — conversation */}
        <section
          aria-label="Conversation"
          className={cn("flex min-h-0 flex-col", selected ? "flex" : "hidden lg:flex")}
        >
          {selected ? (
            <Conversation
              request={selected}
              messages={messagesFor(selected.id)}
              onSend={(t) => sendMessage(selected.id, t)}
              onAttach={(f) => attachDocument(selected.id, f)}
              onStatus={(s) => handleStatusUpdate(selected.id, s)}
              onOpenSheet={() => setSheet(true)}
              onPreview={setPreviewId}
              docCount={documentsFor(selected.id).length}
            />
          ) : search.r ? (
            <div className="grid flex-1 place-items-center p-6 text-center">
              <EmptyState
                icon={MessageSquareText}
                title="Chat unavailable"
                description="This chat has been transferred to another team member or is no longer assigned to you."
              />
            </div>
          ) : (
            <div className="grid flex-1 place-items-center p-6">
              <EmptyState
                icon={MessageSquareText}
                title="Select a conversation"
                description="Pick an assigned request from the list to start working."
              />
            </div>
          )}
        </section>

        {/* RIGHT — request info, documents, timeline */}
        <aside
          aria-label="Request information"
          className="hidden min-h-0 flex-col overflow-y-auto border-l border-border-subtle bg-surface-1 xl:flex"
        >
          {selected ? (
            <RequestPanel
              request={selected}
              onPreview={(id) => setPreviewId(id)}
              onStatus={(s) => handleStatusUpdate(selected.id, s)}
              onSend={sendMessage}
            />
          ) : search.r ? (
            <p className="p-6 text-xs text-text-muted">Chat is no longer assigned to you.</p>
          ) : (
            <p className="p-6 text-xs text-text-muted">Select a request to see its details.</p>
          )}
        </aside>
      </div>

      {sheet && selected && (
        <RequestSheet
          request={selected}
          onClose={() => setSheet(false)}
          onPreview={setPreviewId}
          onStatus={(s) => handleStatusUpdate(selected.id, s)}
          onSend={sendMessage}
        />
      )}
      {preview && (
        <TeamDocumentPreview
          document={preview}
          onClose={() => setPreviewId(null)}
          onDelete={() => void deleteDocument(preview.id, preview.storagePath)}
        />
      )}
      {selected && (
        <FloatingUserNotes
          userId={selected.userId || (selected as any).user_id}
          userName={selected.userName || "User"}
          requestUuid={selected.requestUuid}
          requestId={selected.id}
          currentTags={selected.tags}
          onTagsUpdated={(newTags) => updateTags(selected.id, newTags)}
        />
      )}
      {completionTarget && (
        <CompletionPaymentModal
          open={!!completionTarget}
          requestId={completionTarget.requestId}
          currentStatus={completionTarget.currentPaymentStatus}
          currentNote={completionTarget.currentNote}
          onClose={() => setCompletionTarget(null)}
          onConfirm={(ps, note) => {
            setStatus(completionTarget.requestId, "completed");
            updatePaymentStatus(completionTarget.requestId, ps, note);
            setCompletionTarget(null);
          }}
        />
      )}
    </>
  );
}

function ConversationCard({ request: r, active }: { request: TeamRequest; active: boolean }) {
  const { isUserTyping, markRead } = useTeamStore();
  const typing = isUserTyping(r.id);
  return (
    <div className="relative">
      <Link
        to="/team/work"
        search={(prev: WorkSearch) => ({ ...prev, r: r.id, id: undefined })}
        className={cn(
          "block rounded-xl border p-3 transition-colors",
          active
            ? "border-brand/40 bg-brand/10"
            : "border-border-subtle bg-surface-2 hover:border-border",
        )}
      >
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-border-subtle bg-surface-3 text-[10px] font-bold text-brand">
              {r.userInitials}
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-text">{r.userName}</p>
              <p className="truncate text-[10px] text-text-muted">{r.id}</p>
            </div>
          </div>
          {/* spacer keeps the card layout stable behind the absolute mark-read control */}
          {r.unread > 0 && <span aria-hidden="true" className="h-5 w-11 shrink-0" />}
        </div>
        <p className="mt-2 truncate text-[11px] text-text-secondary">{r.category}</p>
        {typing ? (
          <p className="mt-1 truncate text-[11px] font-semibold text-brand-light">typing…</p>
        ) : (
          <p className="mt-1 line-clamp-2 text-[11px] text-text-muted">{r.lastMessage}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <TeamStatusBadge status={r.status} />
          <PriorityBadge priority={r.priority} />
          <PaymentStatusBadge status={r.paymentStatus} />
          {(r.isTransferred || r.tags?.some((t) => t.toLowerCase().includes("transferred"))) && (
            <span className="inline-flex items-center rounded-full border border-purple-500/30 bg-purple-500/15 px-2 py-0.5 text-[10px] font-bold text-purple-300">
              Transferred
            </span>
          )}
        </div>
        {r.transferInfo && (
          <p className="mt-1 truncate text-[10px] font-medium text-purple-300/80">
            {r.transferInfo.fromMemberName} → {r.transferInfo.toMemberName}
          </p>
        )}
        {r.tags && r.tags.length > 0 && <ChatTagBadges tags={r.tags} className="mt-1.5" />}
        <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-text-muted">
          <span className="truncate">Assigned {r.assignedAt}</span>
          <span className="shrink-0">{r.lastUpdated}</span>
        </div>
      </Link>

      {r.unread > 0 && (
        <button
          type="button"
          onClick={() => markRead(r.id)}
          title="Mark as read"
          aria-label={`Mark ${r.unread} unread ${r.unread === 1 ? "message" : "messages"} from ${r.userName} as read`}
          className="absolute right-1 top-1 inline-flex h-11 w-11 items-center justify-center rounded-full text-text-secondary transition-colors hover:bg-surface-3"
        >
          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1.5 text-[10px] font-bold text-white">
            {r.unread}
          </span>
        </button>
      )}
    </div>
  );
}

const DELIVERY_LABEL: Record<TeamDelivery, string> = {
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read by user",
  retrying: "Delivery failed — retrying",
  failed: "Not delivered",
};

function DeliveryReceipt({ delivery }: { delivery: TeamDelivery }) {
  if (delivery === "failed") {
    return (
      <span className="inline-flex items-center text-red-400" title={DELIVERY_LABEL[delivery]}>
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
        <span className="sr-only">{DELIVERY_LABEL[delivery]}</span>
      </span>
    );
  }
  if (delivery === "retrying") {
    return (
      <span className="inline-flex items-center text-gray-400" title={DELIVERY_LABEL[delivery]}>
        <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
        <span className="sr-only">{DELIVERY_LABEL[delivery]}</span>
      </span>
    );
  }
  if (delivery === "sending") {
    return (
      <span className="inline-flex items-center text-gray-400" title={DELIVERY_LABEL[delivery]}>
        <Clock3 className="h-3 w-3" aria-hidden="true" />
        <span className="sr-only">{DELIVERY_LABEL[delivery]}</span>
      </span>
    );
  }
  if (delivery === "sent") {
    return (
      <span className="inline-flex items-center text-gray-400" title={DELIVERY_LABEL[delivery]}>
        <Check className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
        <span className="sr-only">{DELIVERY_LABEL[delivery]}</span>
      </span>
    );
  }
  if (delivery === "delivered") {
    return (
      <span className="inline-flex items-center text-gray-400" title={DELIVERY_LABEL[delivery]}>
        <CheckCheck className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
        <span className="sr-only">{DELIVERY_LABEL[delivery]}</span>
      </span>
    );
  }
  // read: WhatsApp-style double blue ticks
  return (
    <span className="inline-flex items-center text-[#53bdeb]" title={DELIVERY_LABEL[delivery]}>
      <CheckCheck className="h-3.5 w-3.5 text-[#53bdeb]" strokeWidth={2.5} aria-hidden="true" />
      <span className="sr-only">{DELIVERY_LABEL[delivery]}</span>
    </span>
  );
}

/** Splits text on a query and wraps matches in <mark>, for in-thread search. */
function Highlighted({ text, query, active }: { text: string; query: string; active: boolean }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig"));
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === q.toLowerCase() ? (
          <mark
            key={i}
            className={cn(
              "rounded px-0.5",
              active ? "bg-brand text-white" : "bg-brand/30 text-white",
            )}
          >
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

const REACTION_CHOICES = ["👍", "🎉", "✅", "👀", "🙏", "❤️"];

/** Reaction chips + picker rendered under a chat bubble. */
function ReadReceipts({
  readBy,
  mine,
}: {
  readBy: NonNullable<TeamMessage["readBy"]>;
  mine: boolean;
}) {
  if (readBy.length === 0) return null;
  const label = readBy.map((p) => `${p.name} at ${p.at}`).join(", ");
  return (
    <span
      className={cn(
        "mt-1 flex flex-wrap items-center gap-1 text-[10px]",
        mine ? "justify-end text-white/80" : "text-text-muted",
      )}
      title={`Read by ${label}`}
    >
      <Eye className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">Read by {label}</span>
      <span aria-hidden="true" className="flex items-center gap-1">
        {readBy.slice(0, 3).map((p) => (
          <span
            key={p.name}
            className={cn(
              "grid h-4 w-4 place-items-center rounded-full text-[8px] font-bold",
              mine ? "bg-white/25 text-white" : "bg-brand/20 text-brand-light",
            )}
          >
            {p.initials}
          </span>
        ))}
        {readBy.length > 3 && <span>+{readBy.length - 3}</span>}
        <span>
          Read by {readBy.length === 1 ? readBy[0]!.name : `${readBy.length} people`} ·{" "}
          {readBy[readBy.length - 1]!.at}
        </span>
      </span>
    </span>
  );
}

function MessageReactions({
  reactions,
  onToggle,
  align,
}: {
  reactions: { emoji: string; by: string[]; mine: boolean }[];
  onToggle: (emoji: string) => void;
  align: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={cn(
        "mt-1 flex flex-wrap items-center gap-1",
        align === "end" ? "justify-end" : "justify-start",
      )}
    >
      {reactions.map((r) => (
        <button
          key={r.emoji}
          type="button"
          onClick={() => onToggle(r.emoji)}
          aria-pressed={r.mine}
          aria-label={`${r.emoji} ${r.by.length} ${r.by.length === 1 ? "reaction" : "reactions"} — ${r.by.join(", ")}`}
          title={r.by.join(", ")}
          className={cn(
            "inline-flex min-h-7 items-center gap-1 rounded-full border px-2 text-[11px] leading-none transition-colors",
            r.mine
              ? "border-brand/60 bg-brand/20 text-white"
              : "border-white/10 bg-surface-2 text-text-secondary hover:bg-white/5",
          )}
        >
          <span aria-hidden="true">{r.emoji}</span>
          <span className="font-semibold tabular-nums">{r.by.length}</span>
        </button>
      ))}

      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label="Add a reaction"
          className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-border-subtle bg-surface-2 text-text-muted transition-colors hover:bg-surface-3 hover:text-text"
        >
          <SmilePlus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        {open && (
          <div
            role="menu"
            aria-label="Choose a reaction"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false);
            }}
            className={cn(
              "absolute bottom-9 z-20 flex gap-0.5 rounded-full border border-white/10 bg-surface-3 p-1 shadow-xl",
              align === "end" ? "right-0" : "left-0",
            )}
          >
            {REACTION_CHOICES.map((emoji) => (
              <button
                key={emoji}
                type="button"
                role="menuitem"
                autoFocus={emoji === REACTION_CHOICES[0]}
                onClick={() => {
                  onToggle(emoji);
                  setOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setOpen(false);
                }}
                aria-label={`React with ${emoji}`}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-base transition-colors hover:bg-white/10"
              >
                <span aria-hidden="true">{emoji}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Conversation({
  request: r,
  messages,
  onSend,
  onAttach,
  onStatus,
  onOpenSheet,
  onPreview,
  docCount,
}: {
  request: TeamRequest;
  messages: TeamMessage[];
  onSend: (text: string) => void;
  onAttach: (file: {
    name: string;
    size: string;
    kind: ReturnType<typeof kindFromFile>;
    previewUrl?: string;
    blob?: File;
  }) => void;
  onStatus: (s: TeamRequest["status"]) => void;
  onOpenSheet: () => void;
  onPreview: (id: string) => void;
  docCount: number;
}) {
  const { session, startCall, acceptCall, hangup, switchCamera, setActiveRoomId } = useGlobalCall();

  useEffect(() => {
    if (r?.requestUuid || r?.id) {
      setActiveRoomId(r.requestUuid || r.id);
    }
  }, [r?.requestUuid, r?.id, setActiveRoomId]);

  const {
    getDocument,
    documentsFor,
    deleteDocument,
    deleteMessage,
    isUserTyping,
    notifyTyping,
    markMessageRead,
    markRead,
    toggleReaction,
    editMessage,
    restoreOriginalMessage,
    retryMessage,
    retryFailed,
    failedFor,
    togglePin,
    pinnedFor,
    assignToMe,
    updateTags,
    updatePaymentStatus,
  } = useTeamStore();

  const { member } = useTeamStore();
  const memberId = member?.id || "";
  const canDeleteMessages = Boolean(member?.permissions?.can_delete_messages);

  const failedCount = failedFor(r.id);
  const pinned = pinnedFor(r.id);

  const jumpTo = useCallback((id: string) => {
    const node = bubbleRefs.current[id];
    if (!node) return;
    node.scrollIntoView({ behavior: "smooth", block: "center" });
    node.classList.add("ring-2", "ring-brand", "rounded-2xl");
    window.setTimeout(() => node.classList.remove("ring-2", "ring-brand", "rounded-2xl"), 1600);
  }, []);
  const navigate = useNavigate();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [historyId, setHistoryId] = useState<string | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const bubbleRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const [text, setText] = useState("");
  const typing = isUserTyping(r.id);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Freeze the first unread message when the thread opens so the divider stays put.
  const [dividerId, setDividerId] = useState<string | null>(null);

  const [quickReplies, setQuickReplies] = useState<QuickReplyRow[]>([]);
  const [showQuickReplies, setShowQuickReplies] = useState(false);
  const quickRepliesRef = useRef<HTMLDivElement>(null);
  const [uploadingQuickImage, setUploadingQuickImage] = useState(false);
  const quickImageFileRef = useRef<HTMLInputElement>(null);

  const sendQuickReplyDirect = (body: string) => {
    if (!body.trim()) return;
    onSend(body.trim());
    setShowQuickReplies(false);
    setText("");
    toast.success("Quick reply sent");
  };

  const handleSendQuickImage = async (file: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please select an image file (PNG, JPG, WebP)");
      return;
    }
    setUploadingQuickImage(true);
    try {
      const storagePath = `quick_replies/${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
      const { error: uploadError } = await supabase.storage.from("avatars").upload(storagePath, file, {
        upsert: true,
        contentType: file.type,
      });
      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from("avatars").getPublicUrl(storagePath);
      if (data?.publicUrl) {
        const bodyWithImage = formatQuickReplyWithImage(
          text.startsWith("/") ? "" : text.trim(),
          data.publicUrl,
        );
        onSend(bodyWithImage);
        setShowQuickReplies(false);
        setText("");
        toast.success("Image sent via Quick Replies");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to upload and send image");
    } finally {
      setUploadingQuickImage(false);
      if (quickImageFileRef.current) quickImageFileRef.current.value = "";
    }
  };

  useEffect(() => {
    setDividerId(messages.find((m) => m.author === "user" && !m.read)?.id ?? null);
    void listQuickReplies()
      .then(setQuickReplies)
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.id]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (quickRepliesRef.current && !quickRepliesRef.current.contains(e.target as Node)) {
        setShowQuickReplies(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Attachment preview URLs are revoked on unmount so blobs aren't retained.
  const objectUrls = useRef<string[]>([]);
  useEffect(
    () => () => {
      objectUrls.current.forEach((url) => URL.revokeObjectURL(url));
      objectUrls.current = [];
    },
    [],
  );

  // A message only counts as read once it has actually been on screen.
  const observerRef = useRef<IntersectionObserver | null>(null);
  const pendingNodes = useRef(new Set<HTMLLIElement>());

  useEffect(() => {
    // Switching threads must drop the previous thread's nodes: they were kept
    // in the set, so detached bubbles from an old chat were re-observed and
    // could mark the wrong messages as read (and leaked DOM nodes).
    pendingNodes.current.clear();
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.messageId;
          if (id) markMessageRead(id);
          io.unobserve(entry.target);
          pendingNodes.current.delete(entry.target as HTMLLIElement);
        }
      },
      { threshold: 0.6 },
    );
    observerRef.current = io;
    pendingNodes.current.forEach((node) => io.observe(node));
    return () => {
      io.disconnect();
      pendingNodes.current.clear();
      observerRef.current = null;
    };
  }, [markMessageRead, r.id]);

  const watchUnread = useCallback((node: HTMLLIElement | null) => {
    if (!node) return;
    pendingNodes.current.add(node);
    observerRef.current?.observe(node);
  }, []);

  const unreadCount = messages.filter((m) => m.author === "user" && !m.read).length;

  // Reaction filter: show only messages carrying a chosen emoji reaction.
  const [reactionFilter, setReactionFilter] = useState<string | null>(null);
  const reactionCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of messages)
      for (const rx of m.reactions ?? []) map.set(rx.emoji, (map.get(rx.emoji) ?? 0) + 1);
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [messages]);

  useEffect(() => {
    setReactionFilter(null);
  }, [r.id]);

  useEffect(() => {
    if (reactionFilter && !reactionCounts.some(([e]) => e === reactionFilter))
      setReactionFilter(null);
  }, [reactionFilter, reactionCounts]);

  const shownMessages = useMemo(
    () =>
      reactionFilter
        ? messages.filter((m) => (m.reactions ?? []).some((rx) => rx.emoji === reactionFilter))
        : messages,
    [messages, reactionFilter],
  );

  // In-thread keyword search: matches message text and attached document names.
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [] as string[];
    return shownMessages
      .filter((m) => {
        const doc = m.documentId ? getDocument(m.documentId) : undefined;
        return (
          (m.text ?? "").toLowerCase().includes(q) || (doc?.name ?? "").toLowerCase().includes(q)
        );
      })
      .map((m) => m.id);
  }, [shownMessages, query, getDocument]);

  useEffect(() => {
    setMatchIndex(0);
  }, [query]);

  const activeMatchId = matches[matchIndex];

  useEffect(() => {
    if (!activeMatchId) return;
    bubbleRefs.current[activeMatchId]?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeMatchId]);

  const step = useCallback(
    (dir: 1 | -1) => {
      if (matches.length === 0) return;
      setMatchIndex((i) => (i + dir + matches.length) % matches.length);
    },
    [matches.length],
  );

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setQuery("");
  }, []);

  const {
    containerRef: scrollContainerRef,
    handleScroll,
    scrollToBottom,
    isAtBottom,
    hasNewUnseen,
  } = useChatScroll<HTMLDivElement>({
    items: shownMessages,
    chatId: r.id,
    typing,
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (r.status === "completed") {
      toast.error("This request has been completed and the chat is closed for new messages.");
      return;
    }
    const value = text.trim();
    if (!value) return;
    onSend(value);
    setText("");
    scrollToBottom("auto");
    requestAnimationFrame(() => {
      scrollToBottom("smooth");
    });
  };

  return (
    <>
      {/* ===== RESPONSIVE HEADER ===== */}
      <header className="relative z-40 border-b border-border-subtle bg-surface-1 pt-[env(safe-area-inset-top)] lg:pt-0 max-w-full overflow-visible">
        {/* Row 1: Back + User info + critical icon actions */}
        <div className="flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-1.5 sm:py-2 max-w-full">
          <button
            type="button"
            onClick={() => {
              void navigate({
                to: "/team/work",
                search: (prev: WorkSearch) => {
                  const next = { ...prev };
                  delete (next as any).r;
                  delete (next as any).id;
                  return next;
                },
                replace: false,
              });
            }}
            aria-label="Back to assigned chats"
            className="inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text hover:bg-surface-3 transition-colors lg:hidden"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="grid h-8 w-8 sm:h-9 sm:w-9 shrink-0 place-items-center rounded-full border border-border-subtle bg-surface-2 text-[11px] font-bold text-brand">
            {r.userInitials}
          </span>
          <div className="min-w-0 flex-1 overflow-hidden pr-0.5 sm:pr-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <p className="truncate text-xs font-semibold text-text">{r.userName}</p>
              {r.tags && r.tags.length > 0 && (
                <div className="hidden sm:inline-flex shrink-0">
                  <ChatTagBadges tags={r.tags} className="scale-90 origin-left" />
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 min-w-0 flex-nowrap overflow-hidden">
              <p className="truncate text-[10px] text-text-muted shrink-0">
                {r.id}
              </p>
              {r.userId && (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(r.userId || "");
                    toast.success("User ID copied: " + r.userId);
                  }}
                  title={`Click to copy full User ID: ${r.userId}`}
                  className="inline-flex items-center gap-1 rounded bg-surface-3 px-1.5 py-0.5 text-[9px] font-mono text-text hover:text-brand hover:border-brand/40 border border-border-subtle transition-colors shrink-0"
                >
                  <User className="h-2.5 w-2.5 text-brand" />
                  <span className="max-w-[70px] truncate">{r.userId.slice(0, 8)}...</span>
                  <Copy className="h-2 w-2 opacity-60" />
                </button>
              )}
            </div>
          </div>

          {/* Action buttons group with shrink-0 protection — Info (i) is always anchored inside bounds */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5 ml-auto z-10">
            {/* In-chat Document Access — xl only */}
            <div className="hidden items-center gap-1 rounded-xl bg-surface-2 p-1 xl:flex shrink-0">
              {documentsFor(r.id)
                .slice(0, 3)
                .map((doc) => (
                  <button
                    key={doc.id}
                    onClick={() => onPreview(doc.id)}
                    className="group relative flex h-8 w-8 items-center justify-center rounded-lg border border-border-subtle bg-surface-3 transition-all hover:bg-brand/20 hover:border-brand/40"
                    title={doc.name}
                  >
                    <FileText className="h-3.5 w-3.5 text-text-muted group-hover:text-brand" />
                  </button>
                ))}
              {docCount > 3 && (
                <button
                  onClick={() => onOpenSheet()}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-subtle bg-surface-3 text-[10px] font-bold text-text-muted hover:bg-surface-2"
                >
                  +{docCount - 3}
                </button>
              )}
            </div>

            {/* Call button — always visible and compact */}
            <button
              type="button"
              onClick={() => startCall("audio", r.requestUuid || r.id)}
              className="inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text hover:bg-surface-3 hover:text-brand transition-colors"
              title="Start Audio Call"
            >
              <Phone className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </button>
            <button
              type="button"
              onClick={() => startCall("video", r.requestUuid || r.id)}
              className="inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text hover:bg-surface-3 hover:text-brand transition-colors"
              title="Start Video Call"
            >
              <Video className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </button>
            {canShareScreen() && (
              <button
                type="button"
                onClick={() => startCall("screen", r.requestUuid || r.id)}
                className="hidden md:inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text hover:bg-surface-3 hover:text-brand transition-colors"
                title="Share Screen"
              >
                <Monitor className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </button>
            )}

            {/* Chat Tags Button on xl+ */}
            <ChatTagButton
              requestId={r.id}
              userId={r.userId || (r as any).user_id}
              currentTags={r.tags}
              onTagsUpdated={(newTags) => updateTags(r.id, newTags)}
              className="hidden xl:inline-flex shrink-0"
            />

            {/* Search — always visible */}
            <button
              type="button"
              onClick={() => {
                setSearchOpen((o) => !o);
                window.setTimeout(() => searchInputRef.current?.focus(), 0);
              }}
              aria-expanded={searchOpen}
              aria-label="Search in this conversation"
              className={cn(
                "inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl border transition-colors",
                searchOpen
                  ? "border-brand/40 bg-brand/10 text-brand"
                  : "border-border-subtle bg-surface-2 text-text hover:bg-surface-3",
              )}
            >
              <Search className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            </button>

            {/* Info / sheet — always anchored right and guaranteed visible */}
            <button
              type="button"
              onClick={onOpenSheet}
              aria-haspopup="dialog"
              aria-label={`Request details, ${docCount} documents`}
              className="relative inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text hover:bg-surface-3 transition-colors"
            >
              <Info className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
              {docCount > 0 && (
                <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[9px] font-bold text-white">
                  {docCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Row 2: Secondary actions — wrap instead of overflow to allow dropdowns */}
        <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle px-3 py-1.5 xl:hidden overflow-visible relative z-30">
          <TransferButton request={r} />
          <EscalateButton request={r} />
          <ChatTagButton
            requestId={r.id}
            userId={r.userId || (r as any).user_id}
            currentTags={r.tags}
            onTagsUpdated={(newTags) => updateTags(r.id, newTags)}
          />
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => markRead(r.id)}
              aria-label={`Mark ${unreadCount} unread ${unreadCount === 1 ? "message" : "messages"} as read`}
              className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border border-brand/40 bg-brand/10 px-3 text-[10px] font-semibold text-brand-light hover:bg-brand/20 whitespace-nowrap"
            >
              <CheckCheck className="h-3 w-3" aria-hidden="true" />
              {unreadCount} unread
            </button>
          )}
          <div className="flex flex-wrap items-center gap-1.5 min-w-[220px] flex-1">
            <StatusSelect requestId={r.id} status={r.status} onChange={onStatus} />
            <PaymentStatusSelect
              requestId={r.id}
              status={r.paymentStatus}
              onChange={(ps) => updatePaymentStatus(r.id, ps)}
            />
          </div>
          {r.status !== "completed" && (
            <button
              type="button"
              onClick={() => onStatus("completed")}
              className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-[11px] font-bold text-emerald-400 hover:bg-emerald-500/20 whitespace-nowrap shadow-xs"
            >
              <CheckCircle className="h-3.5 w-3.5" />
              Complete
            </button>
          )}
        </div>

        {/* Row 2 desktop: status, transfer, escalate in header row (xl+) */}
        <div className="hidden xl:flex items-center justify-between gap-3 border-t border-border-subtle/50 px-4 py-2 bg-surface-1/40">
          <div className="flex items-center gap-2">
            <div className="w-56">
              <StatusSelect requestId={r.id} status={r.status} onChange={onStatus} />
            </div>
            <PaymentStatusSelect
              requestId={r.id}
              status={r.paymentStatus}
              onChange={(ps) => updatePaymentStatus(r.id, ps)}
            />
            {r.status !== "completed" && (
              <button
                type="button"
                onClick={() => onStatus("completed")}
                className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-bold text-emerald-400 hover:bg-emerald-500/25 shadow-xs transition-colors"
              >
                <CheckCircle className="h-3.5 w-3.5" />
                Mark Completed
              </button>
            )}
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => markRead(r.id)}
                aria-label={`Mark ${unreadCount} unread ${unreadCount === 1 ? "message" : "messages"} as read`}
                className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border border-brand/40 bg-brand/10 px-2.5 text-[10px] font-semibold text-brand-light hover:bg-brand/20"
              >
                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {unreadCount} unread — mark read
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <TransferButton request={r} />
            <EscalateButton request={r} />
          </div>
        </div>
      </header>

      {searchOpen && (
        <div className="relative border-b border-white/10 bg-surface-1/95 px-3 py-2">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    step(e.shiftKey ? -1 : 1);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    closeSearch();
                  }
                }}
                type="search"
                placeholder="Search messages or type '/' for Quick Replies"
                aria-label="Search messages in this conversation"
                className="h-9 w-full rounded-xl border border-border-subtle bg-surface-2 pl-8 pr-3 text-xs text-text placeholder:text-text-muted outline-none focus:border-brand/40"
              />
            </div>
            {!query.startsWith("/") && (
              <>
                <span
                  className="shrink-0 text-[10px] text-text-muted"
                  role="status"
                  aria-live="polite"
                >
                  {query.trim()
                    ? matches.length
                      ? `${matchIndex + 1} of ${matches.length}`
                      : "No matches"
                    : ""}
                </span>
                <button
                  type="button"
                  onClick={() => step(-1)}
                  disabled={matches.length === 0}
                  aria-label="Previous match"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text hover:bg-surface-3 disabled:opacity-40"
                >
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => step(1)}
                  disabled={matches.length === 0}
                  aria-label="Next match"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text hover:bg-surface-3 disabled:opacity-40"
                >
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={closeSearch}
              aria-label="Close conversation search"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text-muted hover:bg-surface-3 hover:text-text"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Quick Replies list when typing / */}
          {query.startsWith("/") && (
            <div className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-border-subtle bg-surface-2 p-1.5 shadow-2xl space-y-1">
              <div className="px-2 py-1 text-[10px] font-bold text-text-muted uppercase tracking-wider flex items-center gap-1.5">
                <Zap className="h-3 w-3 text-brand" /> Quick Custom Replies
              </div>
              {quickReplies
                .filter(
                  (qr) =>
                    qr.title.toLowerCase().includes(query.slice(1).trim().toLowerCase()) ||
                    qr.body.toLowerCase().includes(query.slice(1).trim().toLowerCase()),
                )
                .map((qr) => (
                  <button
                    key={qr.id}
                    type="button"
                    onClick={() => {
                      setText((prev) => (prev ? prev + "\n\n" + qr.body : qr.body));
                      closeSearch();
                      document.getElementById("team-composer")?.focus();
                    }}
                    className="w-full text-left rounded-lg p-2 hover:bg-surface-3 transition-colors group"
                  >
                    <div className="text-xs font-semibold text-text group-hover:text-brand">
                      {qr.title}
                    </div>
                    <div className="text-[11px] text-text-muted truncate mt-0.5">{qr.body}</div>
                  </button>
                ))}
            </div>
          )}
        </div>
      )}

      {failedCount > 0 && (
        <div
          role="alert"
          className="mx-3 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-white"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            {failedCount} {failedCount === 1 ? "message" : "messages"} failed to send. Nothing was
            lost — retry when you are back online.
          </span>
          <button
            type="button"
            onClick={() => retryFailed(r.id)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-brand px-3 text-xs font-semibold text-white transition-colors hover:bg-brand-light"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry all
          </button>
        </div>
      )}

      {r.isEscalated && (
        <div className="flex items-center gap-2.5 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <div className="min-w-0 flex-1">
            <span className="font-bold text-amber-300">Escalated to Admin</span>
            {r.escalationReason && (
              <span className="ml-1.5 text-amber-100/90 font-medium">
                — Note: {r.escalationReason}
              </span>
            )}
          </div>
        </div>
      )}

      {(r.isTransferred || r.tags?.some((t) => t.toLowerCase().includes("transferred"))) && (
        <div className="flex items-center gap-2.5 border-b border-purple-500/30 bg-purple-500/10 px-4 py-2.5 text-xs text-purple-200">
          <Share2 className="h-4 w-4 shrink-0 text-purple-400" />
          <div className="min-w-0 flex-1">
            <span className="font-bold text-purple-300">Transferred Chat</span>
            {r.transferInfo ? (
              <span className="ml-1.5 text-purple-100/90 font-medium">
                — Transferred from {r.transferInfo.fromMemberName} to {r.transferInfo.toMemberName}
              </span>
            ) : (
              <span className="ml-1.5 text-purple-100/90 font-medium">
                — Assigned to {r.userName || "Team Member"}
              </span>
            )}
          </div>
        </div>
      )}

      {reactionCounts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border-subtle bg-surface-1/60 px-3 py-2">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-text-muted">
            Reactions
          </span>
          {reactionCounts.map(([emoji, count]) => {
            const active = reactionFilter === emoji;
            return (
              <button
                key={emoji}
                type="button"
                onClick={() => setReactionFilter(active ? null : emoji)}
                aria-pressed={active}
                aria-label={`${active ? "Clear filter for" : "Show only messages reacted with"} ${emoji} (${count})`}
                className={cn(
                  "inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition-colors",
                  active
                    ? "border-brand bg-brand/20 text-brand"
                    : "border-border-subtle bg-surface-2 text-text hover:border-brand/40 hover:bg-surface-3",
                )}
              >
                <span aria-hidden="true">{emoji}</span>
                {count}
              </button>
            );
          })}
          {reactionFilter && (
            <button
              type="button"
              onClick={() => setReactionFilter(null)}
              className="ml-auto inline-flex min-h-8 items-center gap-1 rounded-full px-2 text-[11px] font-semibold text-text-muted hover:bg-surface-2 hover:text-text"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              Clear
            </button>
          )}
          <span className="w-full text-[10px] text-text-muted" role="status" aria-live="polite">
            {reactionFilter
              ? `Showing ${shownMessages.length} of ${messages.length} messages reacted with ${reactionFilter}`
              : ""}
          </span>
        </div>
      )}

      {pinned.length > 0 && (
        <section
          aria-label={`${pinned.length} pinned ${pinned.length === 1 ? "message" : "messages"}`}
          className="border-b border-border-subtle bg-surface-1/80 px-3 py-2"
        >
          <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-brand">
            <Pin className="h-3 w-3" aria-hidden="true" />
            Pinned ({pinned.length})
          </p>
          <ul className="flex max-h-28 flex-col gap-1.5 overflow-y-auto">
            {pinned.map((pm) => {
              const pdoc = pm.documentId ? getDocument(pm.documentId) : undefined;
              return (
                <li key={`pin-${pm.id}`} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => jumpTo(pm.id)}
                    className="min-h-9 min-w-0 flex-1 truncate rounded-xl border border-border-subtle bg-surface-2 px-3 py-2 text-left text-[11px] text-text hover:border-brand/40 hover:bg-surface-3"
                    aria-label={`Jump to pinned message from ${pm.authorName}`}
                  >
                    <span className="mr-1.5 font-semibold text-text-muted">{pm.authorName}:</span>
                    {pm.text || pdoc?.name || "Attachment"}
                  </button>
                  <button
                    type="button"
                    onClick={() => togglePin(pm.id)}
                    aria-label={`Unpin message from ${pm.authorName}`}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text-muted hover:bg-surface-3 hover:text-text"
                  >
                    <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 relative"
        style={{ overflowAnchor: "auto" }}
      >
        <ul className="mx-auto flex max-w-2xl flex-col gap-3">
          {shownMessages.map((m) => {
            if (m.callLog) {
              return (
                <li key={m.id} className="list-none w-full">
                  <CallEventBubble
                    callLog={m.callLog as any}
                    time={m.time}
                    currentUserId={member?.id}
                    onCallBack={(type) => startCall(type, r.requestUuid || r.id)}
                  />
                </li>
              );
            }

            const mine = member && m.senderId ? m.senderId === member.id : m.author === "team";
            const doc = m.documentId ? getDocument(m.documentId) : undefined;
            const unread = !mine && !m.read;
            return (
              <li
                key={m.id}
                ref={(node) => {
                  bubbleRefs.current[m.id] = node;
                  if (unread) watchUnread(node);
                }}
                data-message-id={m.id}
                className={cn("flex flex-col", mine ? "items-end" : "items-start")}
              >
                {dividerId === m.id && (
                  <span className="mb-1 flex w-full items-center gap-2 text-[10px] font-semibold uppercase tracking-wide text-brand-light">
                    <span aria-hidden="true" className="h-px flex-1 bg-brand/40" />
                    New messages
                    <span aria-hidden="true" className="h-px flex-1 bg-brand/40" />
                  </span>
                )}
                <div
                  className={cn(
                    "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed sm:max-w-[70%]",
                    mine
                      ? "bg-brand text-white"
                      : "bg-surface-2 border border-border-subtle text-text",

                    reactionFilter && "ring-1 ring-brand/60",
                    activeMatchId === m.id && "ring-2 ring-brand ring-offset-2 ring-offset-bg",
                  )}
                >
                  {!mine && (
                    <p className="mb-1 text-[10px] font-semibold text-text-muted">{m.authorName}</p>
                  )}
                  {editingId === m.id ? (
                    <div className="flex flex-col gap-2">
                      <label className="sr-only" htmlFor={`edit-${m.id}`}>
                        Edit message
                      </label>
                      <textarea
                        id={`edit-${m.id}`}
                        autoFocus
                        rows={2}
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") setEditingId(null);
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            editMessage(m.id, editDraft);
                            setEditingId(null);
                          }
                        }}
                        className="w-full resize-none rounded-lg border border-border-subtle bg-surface-2 px-2 py-1.5 text-xs text-text outline-none placeholder:text-text-muted"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            editMessage(m.id, editDraft);
                            setEditingId(null);
                          }}
                          className="inline-flex min-h-7 items-center rounded-full bg-brand px-2.5 text-[10px] font-semibold text-white hover:bg-brand-light"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex min-h-7 items-center rounded-full px-2.5 text-[10px] font-semibold text-text-secondary hover:bg-surface-3"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    m.text && (() => {
                      const { imageUrl, cleanBody } = extractQuickReplyImage(m.text);
                      return (
                        <div className="space-y-2">
                          {imageUrl && (
                            <div className="overflow-hidden rounded-xl border border-white/10 bg-black/20">
                              <img
                                src={imageUrl}
                                alt="Attachment"
                                className="max-h-60 w-auto max-w-full rounded-xl object-contain cursor-pointer hover:opacity-95 transition-opacity"
                                onClick={() => void openExternalLink(imageUrl)}
                              />
                            </div>
                          )}
                          {cleanBody && (
                            <div className="whitespace-pre-wrap break-words">
                              {renderMessageWithLinks(cleanBody, {
                                highlightQuery: query,
                                activeMatch: activeMatchId === m.id,
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })()
                  )}
                  {doc && (
                    <MessageAttachment
                      document={doc}
                      mine={mine}
                      onPreview={onPreview}
                      onDelete={(id, storagePath) => void deleteDocument(id, storagePath)}
                    />
                  )}

                  {editingId !== m.id && (
                    <div className={cn("mt-1.5 flex", mine ? "justify-end" : "justify-start")}>
                      <button
                        type="button"
                        onClick={() => togglePin(m.id)}
                        aria-pressed={!!m.pinned}
                        aria-label={m.pinned ? "Unpin this message" : "Pin this message"}
                        className={cn(
                          "inline-flex min-h-7 items-center gap-1 rounded-full px-2 text-[10px] font-semibold",
                          mine
                            ? "text-white/80 hover:bg-white/15"
                            : "text-text-muted hover:bg-white/10 hover:text-white",
                          m.pinned && "text-brand-light",
                        )}
                      >
                        {m.pinned ? (
                          <PinOff className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Pin className="h-3 w-3" aria-hidden="true" />
                        )}
                        {m.pinned ? `Pinned${m.pinnedAt ? ` · ${m.pinnedAt}` : ""}` : "Pin"}
                      </button>
                    </div>
                  )}

                  {(mine || canDeleteMessages) && editingId !== m.id && (
                    <div
                      className={cn(
                        "mt-1.5 flex flex-wrap items-center gap-2 text-[10px]",
                        mine ? "justify-end text-white/80" : "justify-start text-text-muted",
                      )}
                    >
                      {mine && m.text && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditDraft(m.text ?? "");
                            setEditingId(m.id);
                          }}
                          className="inline-flex min-h-7 items-center gap-1 rounded-full px-2 font-semibold hover:bg-white/15"
                          aria-label="Edit this message"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                          Edit
                        </button>
                      )}
                      {mine && m.edited && (
                        <>
                          <button
                            type="button"
                            onClick={() => setHistoryId(historyId === m.id ? null : m.id)}
                            aria-expanded={historyId === m.id}
                            className="inline-flex min-h-7 items-center gap-1 rounded-full bg-black/20 px-2 font-semibold hover:bg-black/30"
                          >
                            <History className="h-3 w-3" aria-hidden="true" />
                            Edited{m.editedAt ? ` · ${m.editedAt}` : ""} ({m.history?.length ?? 0}{" "}
                            {(m.history?.length ?? 0) === 1 ? "version" : "versions"})
                          </button>
                          <button
                            type="button"
                            onClick={() => restoreOriginalMessage(m.id)}
                            className="inline-flex min-h-7 items-center gap-1 rounded-full px-2 font-semibold hover:bg-white/15"
                          >
                            <Undo2 className="h-3 w-3" aria-hidden="true" />
                            Restore original
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          if (window.confirm("Are you sure you want to delete this message?")) {
                            await deleteMessage(m.id);
                          }
                        }}
                        className="inline-flex min-h-7 items-center gap-1 rounded-full px-2 font-semibold hover:bg-red-500/20 text-red-300"
                        aria-label="Delete this message"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                        Delete
                      </button>
                    </div>
                  )}

                  {historyId === m.id && m.history?.length ? (
                    <ol className="mt-2 space-y-1.5 rounded-lg border border-border-subtle bg-surface-2 p-2 text-[10px]">
                      {m.history.map((v, i) => (
                        <li key={`${m.id}-v${i}`} className="flex flex-col gap-0.5">
                          <span className="font-semibold text-text-muted">
                            {i === 0 ? "Original" : `Version ${i + 1}`} · {v.at}
                          </span>
                          <span className="whitespace-pre-wrap break-words text-text">
                            {v.text}
                          </span>
                        </li>
                      ))}
                      <li className="flex flex-col gap-0.5 border-t border-border-subtle pt-1.5">
                        <span className="font-semibold text-text-muted">
                          Current · {m.editedAt ?? m.time}
                        </span>
                        <span className="whitespace-pre-wrap break-words text-text">{m.text}</span>
                      </li>
                    </ol>
                  ) : null}

                  {mine && (m.delivery === "failed" || m.delivery === "retrying") && (
                    <span
                      role="status"
                      aria-live="polite"
                      className={cn(
                        "mt-2 flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 text-[10px]",
                        m.delivery === "failed"
                          ? "bg-danger/10 text-danger border border-danger/20"
                          : "bg-surface-2 text-text-muted border border-border-subtle",
                      )}
                    >
                      <span>
                        {m.deliveryError ??
                          (m.delivery === "failed" ? "Message not delivered." : "Retrying…")}
                        {m.attempts ? ` (attempt ${m.attempts})` : ""}
                      </span>
                      {m.delivery === "failed" && (
                        <button
                          type="button"
                          onClick={() => retryMessage(m.id)}
                          className="inline-flex min-h-7 items-center gap-1 rounded-full bg-danger/20 px-2 font-semibold text-danger transition-colors hover:bg-danger/30"
                          aria-label="Retry sending this message"
                        >
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                          Retry
                        </button>
                      )}
                    </span>
                  )}

                  <span
                    className={cn(
                      "mt-1 flex items-center justify-end gap-1 text-[10px]",
                      mine ? "text-white/80" : "text-text-muted",
                    )}
                  >
                    {m.time}
                    {mine && (
                      <DeliveryReceipt delivery={m.delivery ?? (m.read ? "read" : "sent")} />
                    )}
                  </span>

                  <ReadReceipts readBy={m.readBy ?? []} mine={mine} />
                </div>

                <MessageReactions
                  reactions={m.reactions ?? []}
                  onToggle={(emoji) => toggleReaction(m.id, emoji)}
                  align={mine ? "end" : "start"}
                />
              </li>
            );
          })}
        </ul>

        {typing && (
          <div
            className="mx-auto mt-2 flex max-w-2xl items-center gap-2"
            role="status"
            aria-live="polite"
          >
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-white/10 bg-surface-2 text-[10px] font-bold text-brand-light">
              {r.userInitials}
            </span>
            <span className="flex items-center gap-1 rounded-2xl border border-white/10 bg-surface-2 px-3 py-2.5">
              <span className="sr-only">{r.userName} is typing</span>
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  aria-hidden="true"
                  className="h-1.5 w-1.5 animate-bounce rounded-full bg-brand-light"
                  style={{ animationDelay: `${i * 140}ms`, animationDuration: "1s" }}
                />
              ))}
            </span>
          </div>
        )}

        {!isAtBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom("smooth")}
            className="sticky bottom-2 ml-auto mr-0 z-20 flex items-center gap-1.5 rounded-full bg-surface-2/95 px-3 py-1.5 text-[11px] font-semibold text-white shadow-xl backdrop-blur-md border border-border-subtle hover:bg-surface-3 transition-all animate-in fade-in slide-in-from-bottom-2"
            aria-label="Scroll to latest messages"
          >
            {hasNewUnseen && (
              <span className="h-2 w-2 rounded-full bg-brand animate-pulse" />
            )}
            <span>{hasNewUnseen ? "New message" : "Latest"}</span>
            <ChevronDown className="h-3.5 w-3.5 text-text-muted" />
          </button>
        )}
      </div>

      {r.status === "completed" ? (
        <div className="sticky bottom-0 border-t border-emerald-500/20 bg-emerald-950/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-xl">
          <div className="mx-auto flex max-w-2xl items-center justify-center gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-900/30 px-4 py-3 text-center text-xs font-semibold text-emerald-300 shadow-sm">
            <CheckCircle className="h-5 w-5 shrink-0 text-emerald-400" />
            <span>This request has been marked as Completed. The chat is closed for new messages.</span>
          </div>
        </div>
      ) : (
        <form
          onSubmit={submit}
          className="sticky bottom-0 border-t border-white/10 bg-bg/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-xl"
        >
          <div className="mx-auto flex max-w-2xl items-end gap-2">
            <input
              ref={fileRef}
              type="file"
              multiple
              className="sr-only"
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                files.forEach((file) => {
                  const isImage = file.type.startsWith("image/");
                  let previewUrl: string | undefined;
                  if (isImage) {
                    previewUrl = URL.createObjectURL(file);
                    objectUrls.current.push(previewUrl);
                  }
                  onAttach({
                    name: file.name,
                    size: formatBytes(file.size),
                    kind: kindFromFile(file),
                    previewUrl,
                    blob: file,
                  });
                });
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              aria-label="Attach files or documents"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text hover:bg-surface-3"
            >
              <Paperclip className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="relative" ref={quickRepliesRef}>
              <button
                type="button"
                onClick={() => setShowQuickReplies(!showQuickReplies)}
                aria-label="Insert quick reply"
                className={cn(
                  "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface-2 text-text transition-colors",
                  showQuickReplies || text.startsWith("/")
                    ? "bg-surface-3 text-brand"
                    : "hover:bg-surface-3",
                )}
              >
                <Zap className="h-4 w-4" aria-hidden="true" />
              </button>
              {(showQuickReplies || text.startsWith("/")) && quickReplies.length > 0 && (
                <div className="absolute bottom-full left-0 mb-2 w-[min(22rem,calc(100vw-3rem))] max-h-72 overflow-y-auto rounded-xl border border-border-subtle bg-surface-1 p-2 shadow-2xl z-50 animate-in fade-in slide-in-from-bottom-2 duration-150">
                  <div className="mb-2 px-2 pb-2 pt-1 text-[11px] font-semibold text-text-muted border-b border-border-subtle flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-bold text-white shrink-0">
                      <Zap className="h-3.5 w-3.5 text-brand" /> Quick Replies
                    </span>
                    <div className="flex items-center gap-1.5">
                      {text.startsWith("/") && (
                        <span className="text-[10px] text-brand-light font-mono hidden sm:inline">
                          Type to filter
                        </span>
                      )}
                      <label
                        className={cn(
                          "inline-flex items-center gap-1 rounded-lg bg-brand/15 hover:bg-brand text-brand hover:text-black border border-brand/30 text-[10px] px-2 py-0.5 font-bold transition-all cursor-pointer shadow-xs",
                          uploadingQuickImage && "opacity-50 cursor-not-allowed",
                        )}
                        title="Upload and send image directly through Quick Replies"
                      >
                        {uploadingQuickImage ? (
                          <Loader2 className="h-3 w-3 animate-spin text-brand" />
                        ) : (
                          <ImageIcon className="h-3 w-3" />
                        )}
                        <span>{uploadingQuickImage ? "Sending…" : "Send Image"}</span>
                        <input
                          ref={quickImageFileRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          disabled={uploadingQuickImage}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleSendQuickImage(f);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  {(() => {
                    const query = text.startsWith("/") ? text.slice(1).trim().toLowerCase() : "";
                    const filtered = query
                      ? quickReplies.filter(
                        (qr) =>
                          qr.title.toLowerCase().includes(query) ||
                          qr.body.toLowerCase().includes(query),
                      )
                      : quickReplies;

                    if (filtered.length === 0) {
                      return (
                        <div className="p-3 text-center text-xs text-text-muted">
                          No quick replies match "{query}"
                        </div>
                      );
                    }

                    return filtered.map((qr) => {
                      const { imageUrl, cleanBody } = extractQuickReplyImage(qr.body);
                      return (
                        <div
                          key={qr.id}
                          className="w-full text-left rounded-lg px-2.5 py-2 text-sm text-text hover:bg-surface-2 transition-colors mb-1 group flex items-start gap-2.5 cursor-pointer"
                          onClick={() => {
                            setText(qr.body);
                            setShowQuickReplies(false);
                            document.getElementById("team-composer")?.focus();
                          }}
                        >
                          {imageUrl && (
                            <img
                              src={imageUrl}
                              alt=""
                              className="h-10 w-10 shrink-0 rounded-md object-cover border border-white/10 bg-black/40 mt-0.5"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="font-medium truncate text-xs text-white group-hover:text-brand transition-colors flex items-center justify-between gap-1.5">
                              <span className="truncate">{qr.title}</span>
                              {imageUrl && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    sendQuickReplyDirect(qr.body);
                                  }}
                                  className="inline-flex items-center gap-1 rounded bg-brand/20 hover:bg-brand text-brand hover:text-black border border-brand/40 px-2 py-0.5 text-[10px] font-bold transition-all shrink-0"
                                  title="Send image immediately to chat"
                                >
                                  <Send className="h-2.5 w-2.5" />
                                  <span>Send Image</span>
                                </button>
                              )}
                            </div>
                            <div className="text-[11px] text-text-muted truncate mt-0.5 leading-tight">
                              {cleanBody}
                            </div>
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              )}
            </div>
            <label htmlFor="team-composer" className="sr-only">
              Write a message
            </label>
            <textarea
              id="team-composer"
              rows={1}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                notifyTyping(r.id);
                if (r.assigneeId === "Awaiting assignment") {
                  // Auto-assign on first typing/message
                  void assignToMe(r.id);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setShowQuickReplies(false);
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  const query = text.startsWith("/") ? text.slice(1).trim().toLowerCase() : "";
                  if (text.startsWith("/")) {
                    const filtered = query
                      ? quickReplies.filter(
                        (qr) =>
                          qr.title.toLowerCase().includes(query) ||
                          qr.body.toLowerCase().includes(query),
                      )
                      : quickReplies;
                    if (filtered.length > 0) {
                      e.preventDefault();
                      setText(filtered[0].body);
                      setShowQuickReplies(false);
                      return;
                    }
                  }
                  e.preventDefault();
                  submit(e);
                }
              }}
              placeholder="Write a reply (or type '/' for quick replies)…"
              className="max-h-32 min-h-11 w-full resize-none rounded-xl border border-border-subtle bg-surface-2 px-3 py-3 text-[11px] text-text placeholder:text-text-muted focus:border-brand/50 outline-none"
            />
            <button
              type="submit"
              aria-label="Send message"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand text-white active:scale-95"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </form>
      )}
    </>
  );
}

function RequestPanel({
  request: r,
  onPreview,
  onStatus,
  onSend,
}: {
  request: TeamRequest;
  onPreview: (id: string) => void;
  onStatus: (s: TeamRequest["status"]) => void;
  onSend: (requestId: string, text: string) => void;
}) {
  const {
    documentsFor,
    documentsForUser,
    loadDocumentsForRequest,
    deleteDocument,
    updatePriority,
    updatePaymentStatus,
  } = useTeamStore();
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [docTab, setDocTab] = useState<"this_request" | "all_user">("this_request");

  const reqDocs = documentsFor(r.id);
  const allUserDocs = documentsForUser(r.userId, r.id);
  const displayedDocs = docTab === "this_request" ? reqDocs : allUserDocs;

  const handleRefreshDocs = useCallback(async () => {
    setLoadingDocs(true);
    try {
      await loadDocumentsForRequest(r.requestUuid || r.id, r.userId);
    } finally {
      setLoadingDocs(false);
    }
  }, [r.id, r.requestUuid, r.userId, loadDocumentsForRequest]);

  useEffect(() => {
    void handleRefreshDocs();
  }, [handleRefreshDocs]);

  const rows = [
    { label: "User Name", value: r.userName },
    { label: "User ID", value: r.userId || (r as any).user_id || "—" },
    { label: "Request ID", value: r.id },
    { label: "Created On", value: r.createdOn },
    { label: "Current Status", value: null as string | null },
    { label: "Payment Status", value: null as string | null },
    { label: "Priority", value: null as string | null },
    { label: "Category", value: r.category },
    {
      label: "Documents",
      value: `${reqDocs.length} this request • ${allUserDocs.length} in user vault`,
    },
    { label: "Last Updated", value: r.lastUpdated },
  ];

  return (
    <div className="p-4">
      <h2 className="text-sm font-semibold text-text">Request Information</h2>
      <dl className="mt-3 space-y-2.5">
        {rows.map((row) => (
          <div key={row.label} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
            <dt className="text-[11px] text-text-muted">{row.label}</dt>
            <dd className="min-w-0 text-right text-[11px] font-semibold text-text flex justify-end">
              {row.label === "Current Status" ? (
                <TeamStatusBadge status={r.status} />
              ) : row.label === "User ID" ? (
                <button
                  type="button"
                  onClick={() => {
                    const uid = r.userId || (r as any).user_id || "";
                    if (uid && uid !== "—") {
                      void navigator.clipboard.writeText(uid);
                      toast.success("User ID copied: " + uid);
                    }
                  }}
                  title="Click to copy full User ID"
                  className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-mono text-brand hover:bg-surface-3 transition-colors cursor-pointer"
                >
                  <User className="h-3 w-3" />
                  <span className="truncate max-w-[140px]">{row.value}</span>
                  <Copy className="h-2.5 w-2.5 opacity-60" />
                </button>
              ) : row.label === "Payment Status" ? (
                <PaymentStatusSelect
                  requestId={r.id}
                  status={r.paymentStatus}
                  onChange={(ps) => updatePaymentStatus(r.id, ps)}
                />
              ) : row.label === "Priority" ? (
                <PrioritySelect
                  requestId={r.id}
                  priority={r.priority}
                  onChange={(p) => void updatePriority(r.id, p)}
                  className="w-36"
                />
              ) : row.label === "Category" ? (
                <CategorySelect requestId={r.id} category={r.category} className="w-40" />
              ) : (
                <span className="truncate">{row.value}</span>
              )}
            </dd>
          </div>
        ))}

        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 pt-2 border-t border-white/5">
          <dt className="text-[11px] text-text-muted pt-0.5">Payment Note</dt>
          <dd className="min-w-0 text-right text-[11px] flex flex-col items-end gap-1">
            {r.paymentNote ? (
              <span className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2 py-1 max-w-full text-left break-words">
                {r.paymentNote}
              </span>
            ) : (
              <span className="text-[11px] text-text-muted italic">No payment note</span>
            )}
            <PaymentNoteButton
              requestId={r.id}
              currentNote={r.paymentNote}
              paymentStatus={r.paymentStatus}
            />
          </dd>
        </div>
      </dl>

      <div className="mt-4 flex flex-col gap-2">
        <StatusSelect requestId={r.id} status={r.status} onChange={onStatus} />
        {r.status !== "completed" && (
          <Button
            onClick={() => onStatus("completed")}
            className="w-full bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20 border border-emerald-500/20 h-9 text-[11px] font-bold"
          >
            Mark as Completed
          </Button>
        )}
      </div>

      <div className="mt-6 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-text">Documents</h3>
          <button
            type="button"
            onClick={handleRefreshDocs}
            disabled={loadingDocs}
            title="Refresh documents"
            className="rounded-md p-1 text-text-muted hover:bg-surface-2 hover:text-text transition-colors disabled:opacity-50"
            aria-label="Refresh documents"
          >
            <RefreshCw className={cn("h-3 w-3", loadingDocs && "animate-spin text-brand")} />
          </button>
        </div>
        <div className="inline-flex rounded-lg border border-border-subtle bg-surface-2 p-0.5 text-[10px]">
          <button
            type="button"
            onClick={() => setDocTab("this_request")}
            className={cn(
              "rounded-md px-2 py-1 font-medium transition-colors",
              docTab === "this_request"
                ? "bg-brand text-white shadow-xs"
                : "text-text-muted hover:text-text",
            )}
          >
            Request ({reqDocs.length})
          </button>
          <button
            type="button"
            onClick={() => setDocTab("all_user")}
            className={cn(
              "rounded-md px-2 py-1 font-medium transition-colors",
              docTab === "all_user"
                ? "bg-brand text-white shadow-xs"
                : "text-text-muted hover:text-text",
            )}
            title="All documents uploaded by this user across requests and profile vault"
          >
            User Vault ({allUserDocs.length})
          </button>
        </div>
      </div>

      {docTab === "all_user" && (
        <p className="mt-2 rounded-lg border border-border-subtle bg-surface-2/60 p-2 text-[10px] text-text-muted">
          💡 All documents uploaded by {r.userName}. You can preview, delete, or send them to chat without asking user to re-upload.
        </p>
      )}

      {loadingDocs && displayedDocs.length === 0 ? (
        <div className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-border-subtle bg-surface-2/40 py-6 text-xs text-text-muted">
          <Loader2 className="h-4 w-4 animate-spin text-brand" />
          <span>Loading user documents...</span>
        </div>
      ) : displayedDocs.length === 0 ? (
        <div className="mt-3 rounded-xl border border-border-subtle bg-surface-2/40 p-4 text-center">
          <p className="text-[11px] text-text-muted">
            {docTab === "this_request"
              ? "No documents uploaded for this request."
              : "No documents found in user vault."}
          </p>
          <button
            type="button"
            onClick={handleRefreshDocs}
            className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-brand hover:underline"
          >
            <RefreshCw className="h-2.5 w-2.5" /> Check again
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {displayedDocs.map((d) => (
            <TeamDocumentCard
              key={d.id}
              document={d}
              requestTitle={
                d.requestId === r.id
                  ? r.title
                  : d.requestId
                    ? `Req #${d.requestId}`
                    : "User Profile / Vault"
              }
              onPreview={() => onPreview(d.id)}
              onDelete={() => void deleteDocument(d.id, d.storagePath)}
              onShare={() => {
                onSend(r.id, `📄 Referencing your uploaded document: "${d.name}" (${d.size})`);
              }}
              shareLabel="Send in Chat"
            />
          ))}
        </div>
      )}

      <h3 className="mt-6 text-sm font-semibold text-text">Timeline</h3>
      <ol className="mt-3 space-y-3 border-l border-border-subtle pl-4">
        {r.timeline.map((t, i) => (
          <li key={`${t.label}-${i}`} className="relative">
            <span
              className="absolute -left-[1.3rem] top-1.5 h-2 w-2 rounded-full bg-brand"
              aria-hidden="true"
            />
            <p className="text-[11px] font-semibold text-text">{t.label}</p>
            <p className="text-[10px] text-text-muted">{t.time}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function RequestSheet({
  request,
  onClose,
  onPreview,
  onStatus,
  onSend,
}: {
  request: TeamRequest;
  onClose: () => void;
  onPreview: (id: string) => void;
  onStatus: (s: TeamRequest["status"]) => void;
  onSend: (requestId: string, text: string) => void;
}) {
  const panelRef = useDialogA11y<HTMLDivElement>(onClose);
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Request details"
        className="relative flex max-h-[85vh] w-full sm:max-w-xl flex-col rounded-t-2xl sm:rounded-2xl border border-border-subtle bg-surface-1 duration-200 animate-in slide-in-from-bottom-4 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border-subtle p-4">
          <h2 className="text-sm font-semibold text-text">Request Details</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close request details"
            className="rounded-lg p-2 text-text-muted hover:bg-surface-2 hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <RequestPanel
            request={request}
            onPreview={onPreview}
            onStatus={onStatus}
            onSend={onSend}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
