import { supabase } from "@/integrations/supabase/client";
import { searchUserDocuments } from "@/lib/api/admin.functions";

export interface SearchedDocumentItem {
  id: string;
  name: string;
  kind: "doc" | "pdf" | "image";
  size: string;
  storagePath: string;
  previewUrl: string;
  requestId: string;
  requestTitle: string;
  uploadedBy: string;
  date: string;
  createdAt: string;
}

export interface DocumentSearchResult {
  user: {
    id: string;
    name: string;
    email?: string;
    phone?: string;
  } | null;
  documents: SearchedDocumentItem[];
}

function formatDocSize(sizeBytes: number | null | undefined): string {
  if (!sizeBytes) return "—";
  const sizeKb = Math.round(sizeBytes / 1024);
  return sizeKb > 1024 ? `${(sizeKb / 1024).toFixed(1)} MB` : `${sizeKb} KB`;
}

function mapDocRow(
  d: any,
  userName: string,
  reqTitleMap?: Map<string, string>,
): SearchedDocumentItem {
  return {
    id: d.id,
    name: d.file_name,
    kind: (d.kind || "doc") as "doc" | "pdf" | "image",
    size: formatDocSize(d.size_bytes),
    storagePath: d.storage_path,
    previewUrl: d.storage_path,
    requestId: d.request_id || "Vault",
    requestTitle: (d.request_id && reqTitleMap?.get(d.request_id)) || "Document",
    uploadedBy: d.uploader_role === "user" ? userName : "Support Team",
    date: new Date(d.created_at).toLocaleDateString(),
    createdAt: d.created_at,
  };
}

/**
 * Searches user documents by User ID, partial UUID, email, phone, name, request reference, or file name.
 * Queries Supabase directly first so it works reliably on static SPA hosting and Capacitor APK,
 * falling back to the server function only if direct queries fail.
 */
export async function searchDocumentsClientFirst(rawQuery: string): Promise<DocumentSearchResult> {
  const q = rawQuery.trim();
  if (!q) return { user: null, documents: [] };

  let directError: unknown = null;

  try {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const hex32Regex = /^[0-9a-f]{32}$/i;

    let targetUid: string | null = null;
    let profile: { id: string; full_name: string | null; email: string | null; phone: string | null } | null = null;

    let normalizedUuid: string | null = null;
    if (uuidRegex.test(q)) {
      normalizedUuid = q.toLowerCase();
    } else if (hex32Regex.test(q)) {
      const lower = q.toLowerCase();
      normalizedUuid = `${lower.slice(0, 8)}-${lower.slice(8, 12)}-${lower.slice(12, 16)}-${lower.slice(16, 20)}-${lower.slice(20)}`;
    }

    if (normalizedUuid) {
      const { data: p, error: pErr } = await supabase
        .from("profiles")
        .select("id, full_name, email, phone")
        .eq("id", normalizedUuid)
        .maybeSingle();
      if (pErr) directError = pErr;

      if (p) {
        profile = p;
        targetUid = p.id;
      } else {
        // Also check if the UUID is a request ID
        const { data: reqById } = await supabase
          .from("requests")
          .select("id, user_id")
          .eq("id", normalizedUuid)
          .maybeSingle();
        if (reqById?.user_id) {
          targetUid = reqById.user_id;
          const { data: reqProf } = await supabase
            .from("profiles")
            .select("id, full_name, email, phone")
            .eq("id", targetUid)
            .maybeSingle();
          profile = reqProf;
        } else if (!pErr) {
          targetUid = normalizedUuid;
        }
      }
    } else {
      // 1. Check request reference (e.g. FRM-B46703B)
      const { data: req } = await supabase
        .from("requests")
        .select("id, user_id, reference")
        .ilike("reference", `%${q}%`)
        .limit(1)
        .maybeSingle();

      if (req?.user_id) {
        targetUid = req.user_id;
        const { data: p } = await supabase
          .from("profiles")
          .select("id, full_name, email, phone")
          .eq("id", targetUid)
          .maybeSingle();
        profile = p;
      } else {
        // 2. Search profiles by email, phone, or full_name
        const { data: profs, error: profsErr } = await supabase
          .from("profiles")
          .select("id, full_name, email, phone")
          .or(`email.ilike.%${q}%,phone.ilike.%${q}%,full_name.ilike.%${q}%`)
          .limit(1);
        if (profsErr) directError = profsErr;

        if (profs && profs[0]) {
          profile = profs[0];
          targetUid = profs[0].id;
        } else if (q.length >= 4) {
          // 3. Partial UUID / user lookup via SECURITY DEFINER RPC
          const { data: rpcUsers } = await (supabase.rpc as any)("get_admin_users", {
            _search: q,
            _status: "all",
            _limit: 1,
            _offset: 0,
          });
          if (Array.isArray(rpcUsers) && rpcUsers[0]) {
            profile = {
              id: rpcUsers[0].id,
              full_name: rpcUsers[0].full_name,
              email: rpcUsers[0].email,
              phone: rpcUsers[0].phone,
            };
            targetUid = rpcUsers[0].id;
          }
        }
      }
    }

    if (targetUid) {
      // Fetch user's requests so we also find documents uploaded by Support Team on their requests
      const { data: userReqs } = await supabase
        .from("requests")
        .select("id, title, reference")
        .eq("user_id", targetUid)
        .limit(100);

      const reqIds = (userReqs || []).map((r) => r.id).filter(Boolean);
      const reqTitleMap = new Map(
        (userReqs || []).map((r) => [r.id, r.title || r.reference || "Request"]),
      );

      const orParts = [`uploaded_by.eq.${targetUid}`, `request_id.eq.${targetUid}`];
      if (reqIds.length > 0) {
        orParts.push(`request_id.in.(${reqIds.join(",")})`);
      }

      const { data: docs, error: docsErr } = await supabase
        .from("documents")
        .select("*")
        .or(orParts.join(","))
        .order("created_at", { ascending: false })
        .limit(150);

      if (!docsErr) {
        const userName = profile?.full_name || "User";
        return {
          user: {
            id: targetUid,
            name: userName,
            email: profile?.email || "—",
            phone: profile?.phone || "—",
          },
          documents: (docs || []).map((d) => mapDocRow(d, userName, reqTitleMap)),
        };
      }
      directError = docsErr;
    }

    // 4. Direct file_name matching fallback
    const { data: matchingDocs, error: fileErr } = await supabase
      .from("documents")
      .select("*")
      .ilike("file_name", `%${q}%`)
      .order("created_at", { ascending: false })
      .limit(50);

    if (fileErr) directError = fileErr;

    if (matchingDocs && matchingDocs.length > 0) {
      const uploaderIds = Array.from(
        new Set(matchingDocs.map((d) => d.uploaded_by).filter(Boolean)),
      ) as string[];
      const { data: profs } =
        uploaderIds.length > 0
          ? await supabase.from("profiles").select("id, full_name, email, phone").in("id", uploaderIds)
          : { data: [] };

      const profMap = new Map((profs || []).map((p) => [p.id, p]));
      const firstProf = matchingDocs[0].uploaded_by
        ? profMap.get(matchingDocs[0].uploaded_by)
        : undefined;

      return {
        user: {
          id: matchingDocs[0].uploaded_by || "vault",
          name: firstProf?.full_name || "Document Match",
          email: firstProf?.email || "—",
          phone: firstProf?.phone || "—",
        },
        documents: matchingDocs.map((d) => {
          const p = d.uploaded_by ? profMap.get(d.uploaded_by) : undefined;
          return {
            ...mapDocRow(d, p?.full_name || "User"),
            requestTitle: "Direct File Match",
          };
        }),
      };
    }
  } catch (err) {
    directError = err;
  }

  // Fallback to server function if direct client queries failed (e.g. RLS restriction)
  if (directError) {
    try {
      const srvRes = await searchUserDocuments({ data: { query: q } });
      if (srvRes) return srvRes;
    } catch (srvErr) {
      console.warn("[doc-search] Server searchUserDocuments fallback failed:", srvErr);
    }
  }

  return { user: null, documents: [] };
}
