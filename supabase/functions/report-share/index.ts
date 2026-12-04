import { corsHeaders, json, supabaseHeaders } from "../_shared/log-report.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SHARE_DAYS = 7;

async function rest(path: string, options: RequestInit = {}) {
  if (!supabaseUrl || !serviceKey) throw new Error("supabase_service_not_configured");
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...options,
    headers: { ...supabaseHeaders(serviceKey), ...(options.headers || {}) },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`supabase_${response.status}:${body.slice(0, 300)}`);
  return body ? JSON.parse(body) : null;
}

async function authenticatedUser(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization || !supabaseUrl || !anonKey) return null;
  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: authorization },
  });
  if (!response.ok) return null;
  return await response.json();
}

async function hashToken(token: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function createToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function isAdmin(userId: string) {
  const rows = await rest(
    `app_admins?select=user_id&user_id=eq.${encodeURIComponent(userId)}&enabled=eq.true&limit=1`,
  );
  return Boolean(rows?.[0]);
}

async function createShare(request: Request) {
  const user = await authenticatedUser(request);
  if (!user?.id || !(await isAdmin(user.id))) return json({ error: "forbidden" }, 403);
  const body = await request.json().catch(() => ({}));
  const reportCode = String(body?.reportCode || "").trim();
  if (!reportCode) return json({ error: "report_code_required" }, 400);
  const reports = await rest(
    `app_reports?select=id,report_code&report_code=eq.${encodeURIComponent(reportCode)}&limit=1`,
  );
  if (!reports?.[0]) return json({ error: "report_not_found" }, 404);
  const token = createToken();
  const tokenHash = await hashToken(token);
  const expiresAt = new Date(Date.now() + SHARE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await rest("app_report_shares", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      report_id: reports[0].id,
      token_hash: tokenHash,
      expires_at: expiresAt,
      created_by: user.id,
    }),
  });
  return json({ token, expiresAt }, 201);
}

async function readShare(request: Request) {
  const token = new URL(request.url).searchParams.get("token") || "";
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return json({ error: "invalid_share" }, 400);
  const tokenHash = await hashToken(token);
  const shares = await rest(
    `app_report_shares?select=id,report_id,expires_at&token_hash=eq.${tokenHash}&revoked_at=is.null&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`,
  );
  if (!shares?.[0]) return json({ error: "share_expired_or_revoked" }, 410);
  const share = shares[0];
  const reports = await rest(
    `app_reports?select=id,report_code,message,status,app_version,current_commit,update_commit,platform,os_version,device,page,context,storage,created_at,updated_at&id=eq.${encodeURIComponent(share.report_id)}&limit=1`,
  );
  if (!reports?.[0]) return json({ error: "report_not_found" }, 404);
  const logs = await rest(
    `app_report_logs?select=id,level,occurred_at,scope,message,metadata,event_type,request_method,request_url,status_code,duration_ms,request_headers,request_payload,response_headers,response_body,console_method,console_args,stack,source&report_id=eq.${encodeURIComponent(share.report_id)}&order=occurred_at.asc&limit=200`,
  );
  await rest(`app_report_shares?id=eq.${encodeURIComponent(share.id)}`, {
    method: "PATCH",
    body: JSON.stringify({ last_accessed_at: new Date().toISOString() }),
  });
  return json({ report: { ...reports[0], logs: logs || [] }, expiresAt: share.expires_at });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (request.method === "POST") return await createShare(request);
    if (request.method === "GET") return await readShare(request);
    return json({ error: "method_not_allowed" }, 405);
  } catch (error) {
    console.error("report-share failed", error);
    return json({ error: "share_unavailable" }, 503);
  }
});
