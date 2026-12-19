import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft, Copy, ExternalLink, Link2, Loader2, LogOut, Plus,
  RefreshCw, ShieldCheck, Trash2, WandSparkles,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

type ShortLink = {
  id: string;
  code: string;
  destination_url: string;
  site_title?: string | null;
  created_at: string;
  click_count: number;
  last_clicked_at: string | null;
  expires_at: string | null;
  short_url?: string | null;
  worker_name?: string | null;
  provider_status?: string;
  created_via?: string;
};

type LinkResponse = { links?: ShortLink[]; updated?: number; failed?: Array<{ code: string; error: string }>; error?: string };

const inputClass =
  "mt-2 w-full rounded-xl border border-border bg-background/70 px-4 py-3 text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";

function getShortUrl(link: ShortLink): string {
  // New links use their dedicated workers.dev hostname. Older records keep
  // their original site-based URL so previously generated links still work.
  if (link.short_url) return link.short_url;

  const basePath = import.meta.env.BASE_URL || "/";
  const url = new URL(basePath, window.location.origin);
  url.searchParams.set("go", link.code);
  return url.toString();
}

function siteTitleFromUrl(value: string): string {
  try {
    const host = new URL(value).hostname.toLowerCase().replace(/^www\\./, "");
    const known: Record<string, string> = {
      "youtube.com": "YouTube", "youtu.be": "YouTube", "roblox.com": "Roblox",
      "discord.com": "Discord", "discord.gg": "Discord", "github.com": "GitHub",
      "google.com": "Google", "docs.google.com": "Google Docs", "drive.google.com": "Google Drive",
      "tiktok.com": "TikTok", "twitch.tv": "Twitch", "spotify.com": "Spotify",
      "reddit.com": "Reddit", "wikipedia.org": "Wikipedia", "netflix.com": "Netflix",
      "x.com": "X", "twitter.com": "X", "microsoft.com": "Microsoft", "apple.com": "Apple",
    };
    if (known[host]) return known[host];
    const labels = host.split(".");
    const name = labels.length > 1 ? labels[labels.length - 2] : labels[0];
    return name.replace(/[-_]+/g, " ").replace(/\\b\\w/g, letter => letter.toUpperCase()) || host;
  } catch {
    return "Website";
  }
}
function getSiteTitle(link: ShortLink): string {
  return link.site_title?.trim() || siteTitleFromUrl(link.destination_url);
}

function readableDate(value: string | null): string {
  if (!value) return "Never";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
}

export function ShortLinkRedirect() {
  const { code: pathCode } = useParams<{ code: string }>();
  const [searchParams] = useSearchParams();
  const code = pathCode ?? searchParams.get("go") ?? "";
  const [message, setMessage] = useState("Finding your link…");
  const [destinationUrl, setDestinationUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const resolve = async () => {
      if (!code || !/^[A-Za-z0-9_-]{8,16}$/.test(code)) {
        setMessage("This short link is invalid.");
        return;
      }

      const { data, error } = await supabase.functions.invoke<{ destinationUrl?: string; error?: string }>(
        "short-links",
        { body: { action: "resolve", code } },
      );

      if (!active) return;
      if (error || !data?.destinationUrl) {
        setMessage(data?.error || "This short link does not exist or could not be opened.");
        return;
      }

      try {
        const destination = new URL(data.destinationUrl);
        if (destination.protocol !== "http:" && destination.protocol !== "https:") {
          setMessage("This short link has an invalid destination.");
          return;
        }
        setDestinationUrl(destination.href);
        setMessage("");
      } catch {
        setMessage("This short link has an invalid destination.");
      }
    };

    void resolve();
    return () => { active = false; };
  }, [code]);

  if (destinationUrl) {
    const host = new URL(destinationUrl).hostname;
    return (
      <main className="flex min-h-screen flex-col bg-background">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-primary/15 text-primary"><Link2 className="h-5 w-5" /></div>
            <div><p className="font-bold">TOG Links</p><p className="text-xs text-muted-foreground">Embedded website</p></div>
          </div>
          <span className="max-w-[55vw] truncate rounded-lg bg-secondary px-3 py-2 text-sm font-medium">{host}</span>
        </header>
        <p className="border-b border-border bg-secondary/40 px-4 py-2 text-xs text-muted-foreground">
          The original website is displayed below. Some sites prevent embedding and may appear blank.
        </p>
        <iframe
          className="min-h-[70vh] w-full flex-1 bg-white"
          src={destinationUrl}
          title={`Embedded website: ${host}`}
          sandbox={new URL(destinationUrl).origin === window.location.origin ? "allow-scripts allow-forms allow-popups allow-modals" : "allow-scripts allow-forms allow-same-origin allow-popups allow-modals"}
          allow="autoplay; fullscreen; picture-in-picture"
          allowFullScreen
          referrerPolicy="no-referrer"
        />
      </main>
    );
  }

  return (
    <main className="grid min-h-screen place-items-center p-6">
      <section className="glass-panel w-full max-w-md p-7 text-center">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-primary/15 text-primary">
          <Link2 className="h-6 w-6" />
        </div>
        <h1 className="text-2xl font-bold">TOG Links</h1>
        <p className="mt-3 text-sm text-muted-foreground">{message}</p>
        {message !== "Finding your link…" && (
          <Link to="/" className="mt-6 inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm hover:bg-secondary/60">
            <ArrowLeft className="h-4 w-4" /> Return to TOG's Web
          </Link>
        )}
      </section>
    </main>
  );
}

export default function ShortLinks() {
  const navigate = useNavigate();
  const [session, setSession] = useState<any>(null);
  const [checking, setChecking] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [destinationUrl, setDestinationUrl] = useState("");
  const [siteTitle, setSiteTitle] = useState("");
  const [count, setCount] = useState("1");
  const [permissionConfirmed, setPermissionConfirmed] = useState(false);
  const [links, setLinks] = useState<ShortLink[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [refreshingWorkers, setRefreshingWorkers] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const invoke = useCallback(async (body: Record<string, unknown>) => {
    const { data, error: invokeError } = await supabase.functions.invoke<LinkResponse>("short-links", { body });
    if (invokeError) {
      let detail = invokeError.message || "The short-link service could not be reached.";
      try {
        const response = (invokeError as any).context as Response | undefined;
        const payload = response ? await response.clone().json() : null;
        if (payload?.error) detail = payload.error;
      } catch { /* Use the SDK error message. */ }
      throw new Error(detail);
    }
    if (data?.error) throw new Error(data.error);
    return data ?? {};
  }, []);

  const loadLinks = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await invoke({ action: "list" });
      setLinks(data.links ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load links.");
    } finally {
      setLoading(false);
    }
  }, [invoke]);

  const checkAdmin = useCallback(async (nextSession: any) => {
    setSession(nextSession);
    if (!nextSession) {
      setIsAdmin(false);
      setChecking(false);
      setLinks([]);
      return;
    }

    const { data, error: adminError } = await supabase.rpc("is_admin");
    if (adminError) {
      setError(adminError.message);
      setIsAdmin(false);
    } else {
      setIsAdmin(data === true);
    }
    setChecking(false);
  }, []);

  useEffect(() => {
    let alive = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (alive) void checkAdmin(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (alive) void checkAdmin(nextSession);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, [checkAdmin]);

  useEffect(() => {
    if (session && isAdmin) void loadLinks();
  }, [session, isAdmin, loadLinks]);

  const login = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setLoading(true);
    const { data, error: authError } = await supabase.auth.signInWithPassword({ email, password });
    if (authError) setError(authError.message);
    else await checkAdmin(data.session);
    setLoading(false);
  };

  const createLinks = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setCreating(true);
    try {
      if (!permissionConfirmed) throw new Error("Confirm that you own this website or have permission to embed it.");
      const destination = new URL(destinationUrl.trim());
      if (destination.protocol !== "http:" && destination.protocol !== "https:") {
        throw new Error("Only http:// and https:// destinations are supported.");
      }
      const data = await invoke({
        action: "create",
        destinationUrl: destination.href,
        siteTitle: siteTitle.trim() || null,
        count: Number(count),
        permissionConfirmed: true,
      });
      const created = data.links ?? [];
      setLinks(previous => [...created, ...previous].slice(0, 100));
      setDestinationUrl("");
      setSiteTitle("");
      setCount("1");
      setPermissionConfirmed(false);
      setNotice(`Created ${created.length} embedded link${created.length === 1 ? "" : "s"}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to create links.");
    } finally {
      setCreating(false);
    }
  };

  const refreshExistingLinks = async () => {
    setRefreshingWorkers(true);
    setError("");
    setNotice("");
    try {
      const data = await invoke({ action: "refresh_workers" });
      const failed = data.failed ?? [];
      setNotice(`Updated ${data.updated ?? 0} existing Cloudflare link${(data.updated ?? 0) === 1 ? "" : "s"}.`);
      if (failed.length) {
        setError(failed.map(item => `${item.code}: ${item.error}`).join(" · "));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to update existing links.");
    } finally {
      setRefreshingWorkers(false);
    }
  };

  const deleteLink = async (id: string) => {
    if (!window.confirm("Delete this TOG link? Anyone using it will no longer be able to open it.")) return;
    setDeletingId(id);
    setError("");
    setNotice("");
    try {
      await invoke({ action: "delete", id });
      setLinks(previous => previous.filter(link => link.id !== id));
      setNotice("Short link deleted.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to delete link.");
    } finally {
      setDeletingId(null);
    }
  };

  const copyLink = async (link: ShortLink) => {
    const url = getShortUrl(link);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCode(link.code);
      window.setTimeout(() => setCopiedCode(current => current === link.code ? null : current), 1800);
    } catch {
      setError("Clipboard access was blocked. Copy the link from the address text instead.");
    }
  };

  const totalClicks = useMemo(
    () => links.reduce((total, link) => total + Number(link.click_count || 0), 0),
    [links],
  );

  if (checking) {
    return <main className="grid min-h-screen place-items-center text-muted-foreground"><Loader2 className="mr-2 inline h-5 w-5 animate-spin" /> Checking access…</main>;
  }

  if (!session) {
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <section className="glass-panel w-full max-w-md p-7">
          <Link to="/" className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"><ArrowLeft className="h-4 w-4" /> Back to home</Link>
          <div className="mb-5 flex items-center gap-3"><ShieldCheck className="h-8 w-8 text-primary" /><div><h1 className="text-2xl font-bold">Short Links</h1><p className="text-sm text-muted-foreground">Administrator sign-in required.</p></div></div>
          <form onSubmit={login} className="space-y-4">
            <label className="block text-sm">Email<input className={inputClass} type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></label>
            <label className="block text-sm">Password<input className={inputClass} type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <button disabled={loading} className="w-full rounded-xl bg-primary px-4 py-3 font-semibold text-primary-foreground disabled:opacity-50">{loading ? "Signing in…" : "Sign in"}</button>
          </form>
        </section>
      </main>
    );
  }

  if (!isAdmin) {
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <section className="glass-panel w-full max-w-md p-7 text-center">
          <ShieldCheck className="mx-auto mb-3 h-9 w-9 text-destructive" />
          <h1 className="text-2xl font-bold">Administrator access required</h1>
          <p className="mt-2 text-sm text-muted-foreground">This tool is only available to site administrators.</p>
          <button onClick={() => void supabase.auth.signOut()} className="mt-5 rounded-xl border border-border px-4 py-2 text-sm">Sign out</button>
          <button onClick={() => navigate("/")} className="ml-2 mt-5 rounded-xl bg-primary px-4 py-2 text-sm text-primary-foreground">Home</button>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-7 flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link to="/" className="mb-3 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"><ArrowLeft className="h-4 w-4" /> Back to TOG's Web</Link>
            <div className="flex items-center gap-3"><div className="grid h-11 w-11 place-items-center rounded-2xl bg-primary/15 text-primary"><Link2 className="h-6 w-6" /></div><div><h1 className="text-3xl font-bold tracking-tight">Short Links</h1><p className="text-sm text-muted-foreground">Generate and manage random shareable URLs.</p></div></div>
          </div>
          <button onClick={() => void supabase.auth.signOut()} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm hover:bg-secondary/50"><LogOut className="h-4 w-4" /> Sign out</button>
        </header>

        <section className="glass-panel p-5 md:p-6">
          <div className="mb-5 flex items-center gap-2"><WandSparkles className="h-5 w-5 text-primary" /><h2 className="text-lg font-semibold">Generate embedded links</h2></div>
          <form onSubmit={createLinks} className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(180px,220px)_130px_auto] md:items-end">
            <label className="block text-sm">Website to embed<input className={inputClass} type="url" inputMode="url" placeholder="https://example.com/page" value={destinationUrl} onChange={e => setDestinationUrl(e.target.value)} required maxLength={2048} /></label>
            <label className="block text-sm">Site title (optional)<input className={inputClass} type="text" placeholder="YouTube, Roblox, etc." value={siteTitle} onChange={e => setSiteTitle(e.target.value)} maxLength={100} /></label>
            <label className="block text-sm">How many links?<select className={inputClass} value={count} onChange={e => setCount(e.target.value)}>{Array.from({ length: 20 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n} link{n === 1 ? "" : "s"}</option>)}</select></label>
            <button disabled={creating || !permissionConfirmed} className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"><Plus className="h-4 w-4" />{creating ? "Generating…" : "Generate"}</button>
          </form>
          <label className="mt-4 flex items-start gap-3 text-xs text-muted-foreground">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={permissionConfirmed} onChange={e => setPermissionConfirmed(e.target.checked)} required />
            <span>I own this website or have permission to embed it in TOG Links.</span>
          </label>
          <p className="mt-3 text-xs text-muted-foreground">The Cloudflare link keeps its own address and displays the site in a frame. It does not proxy the site's files. Some websites block being embedded, and this does not bypass network filters.</p>
          {error && <p role="alert" className="mt-4 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="mt-4 rounded-xl border border-primary/30 bg-primary/10 p-3 text-sm text-primary">{notice}</p>}
        </section>

        {links.some(link => link.worker_name) && (
          <section className="glass-panel mt-4 flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <h2 className="font-semibold">Update existing links</h2>
              <p className="mt-1 text-xs text-muted-foreground">Links created before the embedded viewer update need their Cloudflare Worker refreshed once.</p>
            </div>
            <button onClick={() => void refreshExistingLinks()} disabled={refreshingWorkers} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2 text-sm hover:bg-secondary/60 disabled:opacity-50">
              <RefreshCw className={`h-4 w-4 ${refreshingWorkers ? "animate-spin" : ""}`} />
              {refreshingWorkers ? "Updating…" : "Update existing links"}
            </button>
          </section>
        )}

        <section className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className="glass-panel p-4"><p className="text-sm text-muted-foreground">Stored links loaded</p><p className="mt-1 text-3xl font-bold tabular-nums">{links.length}</p></div>
          <div className="glass-panel p-4"><p className="text-sm text-muted-foreground">Total clicks shown</p><p className="mt-1 text-3xl font-bold tabular-nums">{totalClicks.toLocaleString()}</p></div>
          <div className="glass-panel p-4"><p className="text-sm text-muted-foreground">Link provider</p><p className="mt-1 text-lg font-semibold">Cloudflare Workers</p><p className="text-xs text-muted-foreground">Dedicated workers.dev hosts</p></div>
        </section>

        <section className="glass-panel mt-6 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-5">
            <div><h2 className="font-semibold">Your short links</h2><p className="text-xs text-muted-foreground">The latest 100 links, newest first.</p></div>
            <button onClick={() => void loadLinks()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary/50 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh</button>
          </div>
          {loading && links.length === 0 ? <div className="p-8 text-center text-sm text-muted-foreground">Loading links…</div> :
            links.length === 0 ? <div className="p-8 text-center"><Link2 className="mx-auto mb-2 h-8 w-8 text-muted-foreground" /><p className="font-medium">No short links yet</p><p className="mt-1 text-sm text-muted-foreground">Generate your first link above.</p></div> :
              <div className="divide-y divide-border">
                {links.map(link => {
                  const shortUrl = getShortUrl(link);
                  return <article key={link.id} className="grid gap-3 p-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <a href={shortUrl} target="_blank" rel="noreferrer" className="break-all font-mono text-sm font-semibold text-primary hover:underline">{shortUrl}</a>
                        <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] text-muted-foreground">{Number(link.click_count || 0).toLocaleString()} clicks</span>
                      </div>
                      <p className="mt-1 text-sm font-medium">{getSiteTitle(link)}</p>
                      <p className="mt-1 break-all text-xs text-muted-foreground" title={link.destination_url}>{link.destination_url}</p>
                      <p className="mt-2 text-[11px] text-muted-foreground">Created {readableDate(link.created_at)} · Last click {readableDate(link.last_clicked_at)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={() => void copyLink(link)} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs hover:bg-secondary/60"><Copy className="h-3.5 w-3.5" />{copiedCode === link.code ? "Copied" : "Copy"}</button>
                      <a href={shortUrl} target="_blank" rel="noreferrer" aria-label="Open short link" className="rounded-lg border border-border p-2 hover:bg-secondary/60"><ExternalLink className="h-4 w-4" /></a>
                      <button onClick={() => void deleteLink(link.id)} disabled={deletingId === link.id} aria-label="Delete short link" className="rounded-lg border border-destructive/30 p-2 text-destructive hover:bg-destructive/10 disabled:opacity-50">{deletingId === link.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}</button>
                    </div>
                  </article>;
                })}
              </div>}
        </section>
        <p className="mt-5 text-center text-xs text-muted-foreground">Short-link creation is restricted to administrators. Anyone with a generated URL can open it.</p>
      </div>
    </main>
  );
}
