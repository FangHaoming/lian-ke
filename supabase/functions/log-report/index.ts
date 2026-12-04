import {
  allowRequest,
  clientKey,
  corsHeaders,
  json,
  MAX_REQUEST_BYTES,
  normalizeRequest,
  reportCode,
  supabaseHeaders,
} from "../_shared/log-report.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

async function rest(path: string, options: RequestInit = {}) {
  if (!supabaseUrl || !serviceKey)
    throw new Error("supabase_service_not_configured");
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...options,
    headers: { ...supabaseHeaders(serviceKey), ...(options.headers || {}) },
  });
  const body = await response.text();
  if (!response.ok)
    throw new Error(`supabase_${response.status}:${body.slice(0, 300)}`);
  return body ? JSON.parse(body) : null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST")
    return json({ error: "method_not_allowed" }, 405);
  if (!allowRequest(clientKey(request)))
    return json({ error: "rate_limited" }, 429);

  try {
    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > MAX_REQUEST_BYTES)
      return json({ error: "payload_too_large" }, 413);
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES)
      return json({ error: "payload_too_large" }, 413);
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body))
      return json({ error: "invalid_payload" }, 400);
    const payload = normalizeRequest(body as Record<string, unknown>);
    if (!payload.trace_id) return json({ error: "trace_id_required" }, 400);

    const existing = await rest(
      `app_reports?select=id,report_code&trace_id=eq.${encodeURIComponent(payload.trace_id)}&limit=1`,
    );
    if (existing?.[0])
      return json({
        reportId: existing[0].id,
        reportCode: existing[0].report_code,
      });

    const [report] = await rest("app_reports", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        report_code: reportCode(),
        trace_id: payload.trace_id,
        // The app's login project is user-selectable and separate from this log project.
        // Do not write that project's auth UUID into this project's auth.users FK.
        user_id: null,
        message: payload.message,
        app_version: payload.app_version,
        current_commit: payload.current_commit,
        update_commit: payload.update_commit,
        platform: payload.platform,
        os_version: payload.os_version,
        device: payload.device,
        page: payload.page,
        context: payload.context,
        storage: payload.storage,
      }),
    });
    if (!report?.id) throw new Error("report_insert_failed");

    if (payload.logs.length) {
      for (const entry of payload.logs) {
        await rest("app_report_logs", {
          method: "POST",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            report_id: report.id,
            level: entry?.level || "info",
            occurred_at: entry?.timestamp || new Date().toISOString(),
            scope: entry?.scope || "app",
            message: entry?.message || "unknown",
            metadata: entry?.metadata || {},
            event_type: entry?.event_type || "app",
            request_method: entry?.request_method || null,
            request_url: entry?.request_url || null,
            status_code: entry?.status_code ?? null,
            duration_ms: entry?.duration_ms ?? null,
            request_headers: entry?.request_headers || {},
            request_payload: entry?.request_payload ?? null,
            response_headers: entry?.response_headers || {},
            response_body: entry?.response_body ?? null,
            console_method: entry?.console_method || null,
            console_args: entry?.console_args ?? null,
            stack: entry?.stack || null,
            source: entry?.source ?? null,
          }),
        });
      }
    }
    return json({ reportId: report.id, reportCode: report.report_code }, 201);
  } catch (error) {
    console.error("log-report failed", error);
    const message = error instanceof Error ? error.message : String(error);
    if (message === "trace_id_required")
      return json({ error: message }, 400);
    if (message === "supabase_service_not_configured")
      return json({ error: "service_unavailable" }, 503);
    return json({ error: "report_failed" }, 500);
  }
});
