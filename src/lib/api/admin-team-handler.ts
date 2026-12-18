import { z } from "zod";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

async function verifyAdminRequest(request: Request) {
  const authHeader =
    request.headers.get("authorization") || request.headers.get("x-authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    throw new Error("Unauthorized: Missing authorization token");
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: userRes, error: userErr } = await supabaseAdmin.auth.getUser(token);
  if (userErr || !userRes?.user) {
    throw new Error("Unauthorized: Invalid session token");
  }

  const adminId = userRes.user.id;
  const { data: roleRow } = await supabaseAdmin
    .from("user_roles")
    .select("role")
    .eq("user_id", adminId)
    .eq("role", "admin")
    .maybeSingle();

  if (roleRow?.role !== "admin") {
    throw new Error("Forbidden: Admin access required");
  }

  return { supabaseAdmin, adminId };
}

export async function handleAdminTeamRequest(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const { supabaseAdmin, adminId } = await verifyAdminRequest(request);
    const body = await request.json();
    const action = String(body?.action || "");
    const payload = body?.data ?? {};

    if (action === "create") {
      const data = z
        .object({
          full_name: z.string().min(2).max(80),
          email: z.string().email(),
          phone: z.string().max(30).optional(),
          avatar_url: z.string().url().max(500).optional().or(z.literal("")),
          password: z.string().min(8).max(72),
          job_title: z.string().min(2).max(60).default("Support Executive"),
          role: z.enum(["team", "admin"]).default("team"),
          active: z.boolean().default(true),
          permissions: z.record(z.boolean()).optional().default({}),
        })
        .parse(payload);

      const now = new Date();
      const datePart =
        now.getFullYear().toString().slice(-2) +
        (now.getMonth() + 1).toString().padStart(2, "0") +
        now.getDate().toString().padStart(2, "0");

      const startOfDay = new Date(now.setHours(0, 0, 0, 0)).toISOString();
      const { count } = await supabaseAdmin
        .from("team_members")
        .select("id", { count: "exact", head: true })
        .gte("created_at", startOfDay);

      const sequence = ((count || 0) + 1).toString().padStart(3, "0");
      const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
      const teamCode = `FBH-${datePart}-${sequence}-${suffix}`;

      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email: data.email.trim(),
        password: data.password,
        email_confirm: true,
        user_metadata: {
          full_name: data.full_name.trim(),
          role: data.role,
          job_title: data.job_title.trim(),
          team_code: teamCode,
        },
      });
      if (createErr || !created.user) {
        return jsonResponse({ error: createErr?.message ?? "Could not create auth account" }, 400);
      }

      const uid = created.user.id;

      const { error: profErr } = await supabaseAdmin.from("profiles").upsert(
        {
          id: uid,
          email: data.email.trim(),
          full_name: data.full_name.trim(),
          phone: data.phone ?? null,
          avatar_url: data.avatar_url || null,
          is_active: data.active,
        },
        { onConflict: "id" },
      );
      if (profErr) {
        return jsonResponse({ error: `Profile save failed: ${profErr.message}` }, 500);
      }

      const { error: tmErr } = await supabaseAdmin.from("team_members").upsert(
        {
          id: uid,
          job_title: data.job_title.trim(),
          created_by: adminId,
          is_active: data.active,
          team_code: teamCode,
          permissions: data.permissions,
        },
        { onConflict: "id" },
      );
      if (tmErr) {
        return jsonResponse({ error: `Team member save failed: ${tmErr.message}` }, 500);
      }

      const { error: roleErr } = await supabaseAdmin
        .from("user_roles")
        .upsert({ user_id: uid, role: data.role }, { onConflict: "user_id,role" });
      if (roleErr) {
        return jsonResponse({ error: `Role assignment failed: ${roleErr.message}` }, 500);
      }

      await supabaseAdmin.from("activity_logs").insert({
        actor_id: adminId,
        actor_role: "admin",
        action: "team_member_created",
        label: `${data.full_name} (${data.email}) - Code: ${teamCode}`,
      });

      return jsonResponse({
        id: uid,
        email: data.email.trim(),
        full_name: data.full_name.trim(),
        team_code: teamCode,
        job_title: data.job_title.trim(),
        role: data.role,
        temp_password: data.password,
      });
    }

    if (action === "update") {
      const data = z
        .object({
          id: z.string().uuid(),
          full_name: z.string().min(2).max(80).optional(),
          phone: z.string().max(30).optional(),
          job_title: z.string().min(2).max(60).optional(),
          avatar_url: z.string().max(500).optional(),
          role: z.enum(["team", "admin"]).optional(),
          permissions: z.record(z.boolean()).optional(),
        })
        .parse(payload);

      if (data.full_name !== undefined || data.phone !== undefined || data.avatar_url !== undefined) {
        const { error } = await supabaseAdmin
          .from("profiles")
          .update({
            ...(data.full_name !== undefined ? { full_name: data.full_name } : {}),
            ...(data.phone !== undefined ? { phone: data.phone || null } : {}),
            ...(data.avatar_url !== undefined ? { avatar_url: data.avatar_url || null } : {}),
          })
          .eq("id", data.id);
        if (error) return jsonResponse({ error: error.message }, 500);
      }

      if (data.job_title !== undefined || data.permissions !== undefined) {
        const { error } = await supabaseAdmin
          .from("team_members")
          .update({
            ...(data.job_title !== undefined ? { job_title: data.job_title } : {}),
            ...(data.permissions !== undefined ? { permissions: data.permissions } : {}),
          })
          .eq("id", data.id);
        if (error) return jsonResponse({ error: error.message }, 500);
      }

      if (data.role !== undefined) {
        await supabaseAdmin.from("user_roles").delete().eq("user_id", data.id).in("role", ["team", "admin"]);
        const { error } = await supabaseAdmin
          .from("user_roles")
          .upsert({ user_id: data.id, role: data.role }, { onConflict: "user_id,role" });
        if (error) return jsonResponse({ error: error.message }, 500);
      }

      return jsonResponse({ ok: true });
    }

    if (action === "resetPassword") {
      const data = z
        .object({ id: z.string().uuid(), password: z.string().min(8).max(72) })
        .parse(payload);
      const { error } = await supabaseAdmin.auth.admin.updateUserById(data.id, {
        password: data.password,
      });
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse({ ok: true });
    }

    if (action === "setActive") {
      const data = z.object({ id: z.string().uuid(), active: z.boolean() }).parse(payload);
      const { error: tmErr } = await supabaseAdmin
        .from("team_members")
        .update({ is_active: data.active })
        .eq("id", data.id);
      if (tmErr) return jsonResponse({ error: tmErr.message }, 500);
      await supabaseAdmin.from("profiles").update({ is_active: data.active }).eq("id", data.id);
      return jsonResponse({ ok: true });
    }

    if (action === "delete") {
      const data = z.object({ id: z.string().uuid() }).parse(payload);
      await supabaseAdmin.from("team_members").delete().eq("id", data.id);
      await supabaseAdmin.from("user_roles").delete().eq("user_id", data.id);
      await supabaseAdmin.from("profiles").delete().eq("id", data.id);
      const { error } = await supabaseAdmin.auth.admin.deleteUser(data.id);
      if (error) return jsonResponse({ error: error.message }, 400);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "Unknown action" }, 400);
  } catch (err: any) {
    const msg = err?.message || "Admin team request failed";
    const status = msg.startsWith("Unauthorized") ? 401 : msg.startsWith("Forbidden") ? 403 : 400;
    return jsonResponse({ error: msg }, status);
  }
}
