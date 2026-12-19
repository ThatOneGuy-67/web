import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
  (() => { try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default as string | undefined; } catch { return undefined; } })();
if (!supabaseUrl || !serviceRoleKey) throw new Error("Missing Supabase URL or server secret key.");

const db = createClient(supabaseUrl, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-visitor-id, x-session-id, x-tog-links-bot-key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

type Action = "create" | "list" | "delete" | "resolve" | "bot_create" | "bot_list" | "bot_get" | "bot_update" | "bot_delete" | "bot_refresh_workers" | "refresh_workers";
type LinkRow = {
  id: string; code: string; destination_url: string; site_title: string | null; created_at: string; click_count: number;
  last_clicked_at: string | null; expires_at: string | null; worker_name: string | null;
  short_url: string | null; provider_status: string; created_via: string;
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: cors });

function safeDestination(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function isCode(value: unknown): value is string { return typeof value === "string" && /^[A-Za-z0-9_-]{8,16}$/.test(value); }
function cleanSiteTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value.trim().replace(/\s+/g, " ");
  return title || null;
}
function validSiteTitle(value: unknown): boolean {
  return value === undefined || value === null ||
    (typeof value === "string" && value.trim().length >= 1 && value.trim().length <= 100);
}
function randomCode(length = 10): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  while (result.length < length) {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte >= 252) continue;
      result += alphabet[byte % alphabet.length];
      if (result.length === length) break;
    }
  }
  return result;
}

function cfConfig() {
  const token = Deno.env.get("CLOUDFLARE_API_TOKEN");
  const accountId = Deno.env.get("CLOUDFLARE_ACCOUNT_ID");
  if (!token) throw new Error("Missing Supabase Edge Function secret CLOUDFLARE_API_TOKEN.");
  if (!accountId) throw new Error("Missing Supabase Edge Function secret CLOUDFLARE_ACCOUNT_ID. Add your Cloudflare Account ID in Supabase → Edge Function Secrets.");
  return { token, accountId };
}
async function cfRequest(path: string, init: RequestInit = {}): Promise<any> {
  const { token } = cfConfig();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, { ...init, headers });
  const raw = await response.text();
  let payload: any = null;
  try { payload = raw ? JSON.parse(raw) : null; } catch { /* invalid response below */ }
  if (!response.ok || payload?.success === false) {
    const detail = Array.isArray(payload?.errors) ? payload.errors.map((e: any) => e.message).filter(Boolean).join("; ") : "";
    throw new Error(detail || `Cloudflare API failed (HTTP ${response.status}).`);
  }
  return payload?.result ?? payload;
}
async function workersSubdomain(): Promise<string> {
  const { accountId } = cfConfig();
  const result = await cfRequest(`/accounts/${encodeURIComponent(accountId)}/workers/subdomain`);
  if (typeof result?.subdomain !== "string" || !/^[a-z0-9-]+$/.test(result.subdomain)) {
    throw new Error("Your Cloudflare account needs a workers.dev subdomain. Configure it under Cloudflare → Workers & Pages → Your subdomain.");
  }
  return result.subdomain;
}
function redirectWorkerSource(code: string): string {
  const target = `${supabaseUrl}/functions/v1/short-links`;
  return "const RESOLVER_URL = __TOG_RESOLVER_URL__;\nconst CODE = __TOG_LINK_CODE__;\nfunction escapeHtml(value) {\n  return String(value).replaceAll(\"&\", \"&amp;\").replaceAll(\"<\", \"&lt;\").replaceAll(\">\", \"&gt;\").replaceAll(\"\\\"\", \"&quot;\").replaceAll(\"'\", \"&#39;\");\n}\nfunction viewerPage(destination, parentOrigin) {\n  const host = escapeHtml(destination.hostname);\n  const src = escapeHtml(destination.href);\n  const sandbox = destination.origin === parentOrigin\n    ? \"allow-scripts allow-forms allow-popups allow-modals\"\n    : \"allow-scripts allow-forms allow-same-origin allow-popups allow-modals\";\n  return `<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"color-scheme\" content=\"dark\"><title>TOG Links — ${host}</title><style>\n    *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;font-family:Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;background:#0b0d12;color:#f4f5f7}body{display:flex;flex-direction:column;min-height:100vh}.bar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 18px;background:#11141b;border-bottom:1px solid #272c37}.brand{font-weight:800;letter-spacing:.08em}.brand span{color:#8b93a5;font-weight:600}.source{min-width:0;text-align:right}.source strong{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px}.source small{color:#929aaa;font-size:11px}.notice{padding:8px 18px;background:#141923;color:#aeb6c5;font-size:12px;border-bottom:1px solid #272c37}.viewer{flex:1;min-height:0;background:#fff}.viewer iframe{display:block;width:100%;height:100%;min-height:65vh;border:0;background:#fff}footer{padding:8px 18px;color:#727c8e;background:#11141b;font-size:11px;border-top:1px solid #272c37}.chrome-state{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}.chrome-toggle{position:fixed;z-index:10;top:12px;right:12px;padding:7px 11px;border:1px solid #3a4252;border-radius:999px;background:rgba(17,20,27,.94);color:#e7eaf0;font:600 11px system-ui;cursor:pointer;user-select:none;box-shadow:0 4px 18px rgba(0,0,0,.28)}.chrome-toggle .show{display:none}#togChrome:checked~.chrome-toggle .hide{display:none}#togChrome:checked~.chrome-toggle .show{display:inline}#togChrome:checked~.bar,#togChrome:checked~.notice,#togChrome:checked~footer{display:none}#togChrome:checked~.viewer{min-height:100vh}#togChrome:checked~.viewer iframe{height:100vh;min-height:100vh}@media(max-width:560px){.bar{padding:10px 12px}.notice{padding:8px 12px}.source strong{max-width:68vw}footer{padding:8px 12px}}\n  </style></head><body><input class=\"chrome-state\" type=\"checkbox\" id=\"togChrome\"><label class=\"chrome-toggle\" for=\"togChrome\"><span class=\"hide\">Hide TOG info</span><span class=\"show\">Show TOG info</span></label><header class=\"bar\"><div class=\"brand\">TOG <span>LINKS</span></div><div class=\"source\"><strong>${host}</strong><small>Embedded website</small></div></header><div class=\"notice\">This website is being shown inside TOG Links. Some sites do not allow embedding and may appear blank.</div><main class=\"viewer\"><iframe src=\"${src}\" title=\"Embedded website from ${host}\" sandbox=\"${sandbox}\" allow=\"autoplay; fullscreen; picture-in-picture\" allowfullscreen referrerpolicy=\"no-referrer\"></iframe></main><footer>Destination: ${host} · The address bar stays on this TOG link.</footer></body></html>`;\n}\nfunction errorPage(message) {\n  const safeMessage = escapeHtml(message);\n  return `<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>TOG Links</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0d12;color:#f4f5f7;font:15px system-ui;padding:24px}.card{max-width:460px;padding:28px;border:1px solid #303746;border-radius:18px;background:#141923}.muted{color:#aeb6c5;line-height:1.6}</style></head><body><section class=\"card\"><strong>TOG LINKS</strong><h1>Link unavailable</h1><p class=\"muted\">${safeMessage}</p></section></body></html>`;\n}\nexport default {\n  async fetch(request) {\n    const headers = {\n      \"Content-Type\": \"text/html; charset=utf-8\",\n      \"Cache-Control\": \"no-store\",\n      \"Referrer-Policy\": \"no-referrer\",\n      \"X-Content-Type-Options\": \"nosniff\",\n      \"Content-Security-Policy\": \"default-src 'none'; style-src 'unsafe-inline'; frame-src https: http:; object-src 'none'; base-uri 'none'; form-action 'none';\",\n      \"Permissions-Policy\": \"camera=(), microphone=(), geolocation=()\",\n    };\n    if (request.method !== \"GET\" && request.method !== \"HEAD\") return new Response(\"Method not allowed\", { status: 405 });\n    const requestUrl = new URL(request.url);\n    if (requestUrl.pathname.endsWith(\"/favicon.ico\")) return new Response(null, { status: 204 });\n    try {\n      const resolved = await fetch(RESOLVER_URL, {\n        method: \"POST\",\n        headers: { \"Content-Type\": \"application/json\" },\n        body: JSON.stringify({ action: \"resolve\", code: CODE }),\n        redirect: \"manual\",\n      });\n      const data = await resolved.json().catch(() => null);\n      if (!resolved.ok || typeof data?.destinationUrl !== \"string\") {\n        const message = data?.error || \"This TOG link could not be opened.\";\n        const status = [400, 404, 410, 500, 502, 503].includes(resolved.status) ? resolved.status : 502;\n        return new Response(request.method === \"HEAD\" ? null : errorPage(message), { status, headers });\n      }\n      const destination = new URL(data.destinationUrl);\n      if (![\"http:\", \"https:\"].includes(destination.protocol) || destination.username || destination.password) {\n        return new Response(request.method === \"HEAD\" ? null : errorPage(\"This link has an invalid destination.\"), { status: 502, headers });\n      }\n      return new Response(request.method === \"HEAD\" ? null : viewerPage(destination, requestUrl.origin), { status: 200, headers });\n    } catch {\n      return new Response(request.method === \"HEAD\" ? null : errorPage(\"The TOG link service is temporarily unavailable.\"), { status: 502, headers });\n    }\n  },\n};".replace("__TOG_RESOLVER_URL__", JSON.stringify(target)).replace("__TOG_LINK_CODE__", JSON.stringify(code));
}
async function publishWorkerVersion(workerName: string, code: string): Promise<void> {
  const { accountId } = cfConfig();
  const accountPath = `/accounts/${encodeURIComponent(accountId)}`;
  const workerSource = redirectWorkerSource(code);
  const bytes = new TextEncoder().encode(workerSource);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  const contentBase64 = btoa(binary);

  await cfRequest(
    `${accountPath}/workers/workers/${encodeURIComponent(workerName)}/versions?deploy=true`,
    {
      method: "POST",
      body: JSON.stringify({
        compatibility_date: "2026-12-19",
        main_module: "worker.js",
        modules: [{
          name: "worker.js",
          content_type: "application/javascript+module",
          content_base64: contentBase64,
        }],
      }),
    },
  );
}

async function deployWorker(workerName: string, code: string, subdomain: string): Promise<string> {
  const { accountId } = cfConfig();
  const accountPath = `/accounts/${encodeURIComponent(accountId)}`;
  let workerCreated = false;

  try {
    await cfRequest(`${accountPath}/workers/workers`, {
      method: "POST",
      body: JSON.stringify({
        name: workerName,
        subdomain: { enabled: true },
        observability: { enabled: false },
      }),
    });
    workerCreated = true;
    await publishWorkerVersion(workerName, code);
  } catch (error) {
    if (workerCreated) {
      try {
        await cfRequest(`${accountPath}/workers/workers/${encodeURIComponent(workerName)}`, { method: "DELETE" });
      } catch { /* best-effort cleanup */ }
    }
    throw error;
  }

  return `https://${workerName}.${subdomain}.workers.dev`;
}

async function updateWorker(workerName: string, code: string): Promise<void> {
  await publishWorkerVersion(workerName, code);
}

async function deleteWorker(workerName: string): Promise<void> {
  const { accountId } = cfConfig();
  await cfRequest(`/accounts/${encodeURIComponent(accountId)}/workers/workers/${encodeURIComponent(workerName)}`, { method: "DELETE" });
}

async function requireAdmin(req: Request): Promise<{ id: string } | Response> {
  const token = (req.headers.get("Authorization") ?? "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return json({ error: "Sign in with an administrator account first." }, 401);
  const { data: authData, error: authError } = await db.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "Your session is invalid or expired. Sign in again." }, 401);
  const { data: adminRow, error } = await db.from("admin_users").select("user_id").eq("user_id", authData.user.id).maybeSingle();
  if (error) { console.error("Admin check failed:", error); return json({ error: "Unable to verify administrator access." }, 500); }
  if (!adminRow) return json({ error: "Administrator access is required." }, 403);
  return { id: authData.user.id };
}
function requireBot(req: Request): true | Response {
  const expected = Deno.env.get("TOG_LINKS_BOT_API_KEY");
  const supplied = req.headers.get("x-tog-links-bot-key") ?? "";
  if (!expected) return json({ error: "Add TOG_LINKS_BOT_API_KEY to Supabase Edge Function Secrets before starting the Discord bot." }, 503);
  if (!supplied || expected.length !== supplied.length) return json({ error: "Invalid bot API key." }, 401);
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  return diff === 0 ? true : json({ error: "Invalid bot API key." }, 401);
}

async function resolveCode(code: string): Promise<{ destinationUrl: string } | { error: string; status: number }> {
  if (!isCode(code)) return { error: "This short link is invalid.", status: 404 };
  const { data: link, error } = await db.from("short_links").select("id, destination_url, expires_at").eq("code", code).maybeSingle();
  if (error) { console.error("Link lookup failed:", error); return { error: "Unable to look up this link right now.", status: 500 }; }
  if (!link) return { error: "This short link does not exist.", status: 404 };
  if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) return { error: "This short link has expired.", status: 410 };
  const destinationUrl = safeDestination(link.destination_url);
  if (!destinationUrl) return { error: "This link has an invalid destination.", status: 410 };
  const { error: countError } = await db.rpc("increment_short_link_click", { p_link_id: link.id });
  if (countError) console.error("Click counter update failed:", countError);
  return { destinationUrl };
}

async function createLinks(destinationUrl: string, count: number, createdBy: string | null, createdVia: "web" | "discord", siteTitle: string | null = null): Promise<LinkRow[]> {
  const subdomain = await workersSubdomain();
  const created: LinkRow[] = [];
  try {
    for (let i = 0; i < count; i++) {
      const code = randomCode();
      const workerName = code;
      const shortUrl = await deployWorker(workerName, code, subdomain);
      const { data, error } = await db.from("short_links").insert({
        code, destination_url: destinationUrl, site_title: siteTitle, created_by: createdBy, worker_name: workerName,
        short_url: shortUrl, provider_status: "active", created_via: createdVia,
      }).select("id, code, destination_url, site_title, created_at, click_count, last_clicked_at, expires_at, worker_name, short_url, provider_status, created_via").single();
      if (error || !data) {
        try { await deleteWorker(workerName); } catch { /* best-effort cleanup */ }
        throw new Error(error?.message ?? "Could not save the new short link.");
      }
      created.push(data as LinkRow);
    }
    return created;
  } catch (error) {
    for (const link of created) {
      if (link.worker_name) try { await deleteWorker(link.worker_name); } catch { /* best-effort cleanup */ }
      await db.from("short_links").delete().eq("id", link.id);
    }
    throw error;
  }
}

async function deleteLink(id: string): Promise<boolean> {
  const { data: link, error: lookupError } = await db.from("short_links").select("id, worker_name").eq("id", id).maybeSingle();
  if (lookupError) throw new Error("Unable to find that short link.");
  if (!link) return false;
  if (link.worker_name) await deleteWorker(link.worker_name);
  const { error } = await db.from("short_links").delete().eq("id", id);
  if (error) throw new Error("The Cloudflare Worker was removed, but the database record could not be deleted.");
  return true;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (req.method === "GET") {
      const url = new URL(req.url);
      const parts = url.pathname.split("/").filter(Boolean);
      const code = parts.at(-1) === "short-links" ? url.searchParams.get("code") ?? "" : parts.at(-1) ?? "";
      const result = await resolveCode(code);
      if ("error" in result) return json({ error: result.error }, result.status);
      return new Response(null, { status: 302, headers: { Location: result.destinationUrl, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    }
    if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
    if (Number(req.headers.get("content-length") ?? "0") > 8192) return json({ error: "Request is too large." }, 413);

    let body: Record<string, unknown>;
    try { body = await req.json(); } catch { return json({ error: "The request body must be valid JSON." }, 400); }
    const action = body.action as Action | undefined;

    if (action === "resolve") {
      const result = await resolveCode(String(body.code ?? ""));
      return "error" in result ? json({ error: result.error }, result.status) : json({ destinationUrl: result.destinationUrl });
    }

    if (action === "bot_create" || action === "bot_list" || action === "bot_get" || action === "bot_update" || action === "bot_delete" || action === "bot_refresh_workers") {
      const auth = requireBot(req);
      if (auth instanceof Response) return auth;

      if (action === "bot_create") {
        if (body.permissionConfirmed !== true) return json({ error: "Confirm that you own this website or have permission to embed it." }, 400);
        const destination = safeDestination(body.destinationUrl);
        if (!destination) return json({ error: "Enter a valid http:// or https:// destination URL." }, 400);
        if (!validSiteTitle(body.siteTitle)) return json({ error: "Site titles must be between 1 and 100 characters." }, 400);
        const count = Number(body.count ?? 1);
        if (!Number.isInteger(count) || count < 1 || count > 20) return json({ error: "Choose between 1 and 20 links." }, 400);
        return json({ links: await createLinks(destination, count, null, "discord", cleanSiteTitle(body.siteTitle)) }, 201);
      }

      if (action === "bot_list") {
        const page = Number(body.page ?? 1);
        const pageSize = 10;
        if (!Number.isInteger(page) || page < 1 || page > 10000) return json({ error: "Choose a valid page number." }, 400);
        const titleQuery = typeof body.titleQuery === "string" ? body.titleQuery.trim().slice(0, 80) : "";
        if (titleQuery && !/^[\\p{L}\\p{N} .'-]+$/u.test(titleQuery)) return json({ error: "Use only letters, numbers, spaces, dots, apostrophes or hyphens in a title filter." }, 400);
        const columns = "id, code, destination_url, site_title, created_at, click_count, last_clicked_at, expires_at, worker_name, short_url, provider_status, created_via";
        const applyTitleFilter = (query: any) => titleQuery
          ? query.or("site_title.ilike.%" + titleQuery + "%,destination_url.ilike.%" + titleQuery + "%")
          : query;
        const listQuery = applyTitleFilter(db.from("short_links").select(columns).order("created_at", { ascending: false }));
        const { data, error } = await listQuery.range((page - 1) * pageSize, page * pageSize - 1);
        if (error) {
          console.error("TOG Links bot_list rows query failed:", { code: error.code, message: error.message, details: error.details, hint: error.hint });
          return json({ error: "Unable to load short links. Please try again.", code: error.code || "DATABASE_ERROR" }, 503);
        }
        const countQuery = applyTitleFilter(db.from("short_links").select("id", { count: "exact", head: true }));
        const { count, error: countError } = await countQuery;
        let total = count ?? 0;
        if (countError) {
          console.warn("TOG Links bot_list count query failed; using a safe page estimate:", { code: countError.code, message: countError.message });
          total = data?.length === pageSize ? (page * pageSize) + 1 : ((page - 1) * pageSize) + (data?.length ?? 0);
        }
        return json({ links: data ?? [], total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)), titleQuery: titleQuery || null });
      }

      if (action === "bot_refresh_workers") {
        const { data: workers, error } = await db.from("short_links").select("code, worker_name").not("worker_name", "is", null);
        if (error) {
          console.error("TOG Links worker refresh lookup failed:", error);
          return json({ error: "Unable to load existing TOG link workers." }, 503);
        }
        let updated = 0;
        const failed: Array<{ code: string; error: string }> = [];
        for (const worker of workers ?? []) {
          if (!isCode(worker.code) || worker.worker_name !== worker.code) {
            failed.push({ code: String(worker.code ?? "unknown"), error: "Stored worker name does not match its link code." });
            continue;
          }
          try { await updateWorker(worker.worker_name, worker.code); updated++; }
          catch (error) { failed.push({ code: worker.code, error: error instanceof Error ? error.message : "Cloudflare update failed." }); }
        }
        return json({ updated, total: workers?.length ?? 0, failed });
      }
      const code = String(body.code ?? "").trim();
      if (!isCode(code)) return json({ error: "Enter a valid link code." }, 400);

      if (action === "bot_get") {
        const { data, error } = await db.from("short_links")
          .select("id, code, destination_url, site_title, created_at, click_count, last_clicked_at, expires_at, worker_name, short_url, provider_status, created_via")
          .eq("code", code).maybeSingle();
        if (error) return json({ error: "Unable to load that link." }, 500);
        if (!data) return json({ error: "That link could not be found." }, 404);
        return json({ link: data });
      }

      if (action === "bot_update") {
        const updates: Record<string, unknown> = {};
        if (Object.prototype.hasOwnProperty.call(body, "destinationUrl")) {
          if (body.permissionConfirmed !== true) return json({ error: "Confirm that you own this website or have permission to embed it." }, 400);
          const destination = safeDestination(body.destinationUrl);
          if (!destination) return json({ error: "Enter a valid http:// or https:// destination URL." }, 400);
          updates.destination_url = destination;
        }
        if (Object.prototype.hasOwnProperty.call(body, "siteTitle")) {
          if (!validSiteTitle(body.siteTitle)) return json({ error: "Site titles must be between 1 and 100 characters." }, 400);
          updates.site_title = cleanSiteTitle(body.siteTitle);
        }
        if (Object.prototype.hasOwnProperty.call(body, "expiresAt")) {
          if (body.expiresAt === null) {
            updates.expires_at = null;
          } else if (typeof body.expiresAt === "string") {
            const expiry = Date.parse(body.expiresAt);
            if (!Number.isFinite(expiry) || expiry <= Date.now()) return json({ error: "The expiry date must be a valid future date." }, 400);
            updates.expires_at = new Date(expiry).toISOString();
          } else {
            return json({ error: "The expiry date is invalid." }, 400);
          }
        }
        if (Object.keys(updates).length === 0) return json({ error: "Choose a new destination, site title, or expiry setting." }, 400);
        const { data, error } = await db.from("short_links").update(updates).eq("code", code)
          .select("id, code, destination_url, site_title, created_at, click_count, last_clicked_at, expires_at, worker_name, short_url, provider_status, created_via")
          .maybeSingle();
        if (error) return json({ error: "Unable to update that link." }, 500);
        if (!data) return json({ error: "That link could not be found." }, 404);
        return json({ link: data, success: true });
      }

      const { data: link, error } = await db.from("short_links").select("id").eq("code", code).maybeSingle();
      if (error) return json({ error: "Unable to find that link." }, 500);
      if (!link) return json({ error: "That link could not be found." }, 404);
      return json({ success: await deleteLink(link.id) });
    }

        if (action !== "create" && action !== "list" && action !== "delete" && action !== "refresh_workers") return json({ error: "Unknown short-link action." }, 400);
    const auth = await requireAdmin(req);
    if (auth instanceof Response) return auth;

    if (action === "refresh_workers") {
      const { data: workers, error } = await db.from("short_links").select("code, worker_name").not("worker_name", "is", null);
      if (error) return json({ error: "Unable to load existing Cloudflare Workers." }, 500);
      let updated = 0;
      const failed: Array<{ code: string; error: string }> = [];
      for (const worker of workers ?? []) {
        if (!isCode(worker.code) || worker.worker_name !== worker.code) {
          failed.push({ code: String(worker.code ?? "unknown"), error: "The stored Worker name does not match its link code." });
          continue;
        }
        try {
          await updateWorker(worker.worker_name, worker.code);
          updated++;
        } catch (error) {
          failed.push({ code: worker.code, error: error instanceof Error ? error.message : "Cloudflare update failed." });
        }
      }
      return json({ updated, failed });
    }

    if (action === "list") {
      const { data, error } = await db.from("short_links").select("id, code, destination_url, site_title, created_at, click_count, last_clicked_at, expires_at, worker_name, short_url, provider_status, created_via").order("created_at", { ascending: false }).limit(100);
      if (error) { console.error("Short link list failed:", error); return json({ error: "Unable to load links." }, 500); }
      return json({ links: data ?? [] });
    }
    if (action === "create") {
      if (body.permissionConfirmed !== true) return json({ error: "Confirm that you own this website or have permission to embed it." }, 400);
      const destination = safeDestination(body.destinationUrl);
      if (!destination) return json({ error: "Enter a valid destination URL beginning with http:// or https://." }, 400);
      const count = Number(body.count ?? 1);
      if (!Number.isInteger(count) || count < 1 || count > 20) return json({ error: "You can generate between 1 and 20 links at a time." }, 400);
      if (!validSiteTitle(body.siteTitle)) return json({ error: "Site titles must be between 1 and 100 characters." }, 400);
      return json({ links: await createLinks(destination, count, auth.id, "web", cleanSiteTitle(body.siteTitle)) }, 201);
    }

    const id = body.id;
    if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Choose a valid link to delete." }, 400);
    const deleted = await deleteLink(id);
    return deleted ? json({ success: true }) : json({ error: "That link could not be found." }, 404);
  } catch (error) {
    console.error("Unexpected short-links error:", error);
    return json({ error: error instanceof Error ? error.message : "An unexpected server error occurred." }, 500);
  }
});