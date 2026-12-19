import { supabase } from "@/integrations/supabase/client";

const VISITOR_KEY = "tog_visitor_id";
const SESSION_KEY = "tog_session_id";
const HEARTBEAT_MS = 30_000;

const trackingClient = supabase;
const VALID_TRACKING_ID = /^[A-Za-z0-9_-]{16,128}$/;

function createTrackingId(): string {
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `id_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function getVisitorId(): string {
  const existing = localStorage.getItem(VISITOR_KEY);
  if (existing && VALID_TRACKING_ID.test(existing)) return existing;

  const id = createTrackingId();
  localStorage.setItem(VISITOR_KEY, id);
  return id;
}

function getSessionId(): string {
  const existing = sessionStorage.getItem(SESSION_KEY);
  if (existing && VALID_TRACKING_ID.test(existing)) return existing;

  const id = createTrackingId();
  sessionStorage.setItem(SESSION_KEY, id);
  return id;
}

function getDeviceType(): "Desktop" | "Mobile" | "Tablet" {
  const userAgent = navigator.userAgent;
  if (/iPad|Tablet|Kindle|Silk/i.test(userAgent)) return "Tablet";
  if (/Mobi|Android|iPhone|iPod/i.test(userAgent)) return "Mobile";
  return "Desktop";
}

function getOperatingSystem(): string {
  const userAgent = navigator.userAgent;
  if (/Windows NT/i.test(userAgent)) return "Windows";
  if (/Android/i.test(userAgent)) return "Android";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "iOS";
  if (/Mac OS X|Macintosh/i.test(userAgent)) return "macOS";
  if (/Linux/i.test(userAgent)) return "Linux";
  return "Unknown";
}

function getBrowser(): string {
  const userAgent = navigator.userAgent;
  if (/Edg\//i.test(userAgent)) return "Microsoft Edge";
  if (/OPR\//i.test(userAgent)) return "Opera";
  if (/Firefox\//i.test(userAgent)) return "Firefox";
  if (/Chrome\//i.test(userAgent) && !/Chromium/i.test(userAgent)) return "Chrome";
  if (/Safari\//i.test(userAgent) && !/Chrome\//i.test(userAgent)) return "Safari";
  return "Unknown";
}

function getReferrerDomain(): string | null {
  if (!document.referrer) return null;
  try {
    return new URL(document.referrer).hostname || null;
  } catch {
    return null;
  }
}

/**
 * This database has one public tracking RPC which creates/updates both the
 * visitor and session rows atomically. The older track_visitor,
 * track_session, and heartbeat_session RPCs are not present in this project.
 */
async function recordActivity(
  client: typeof trackingClient,
  visitorId: string,
  sessionId: string,
) {
  const { error } = await (client as any).rpc("record_visitor_activity", {
    p_visitor_id: visitorId,
    p_session_id: sessionId,
    p_device_type: getDeviceType(),
    p_operating_system: getOperatingSystem(),
    p_browser: getBrowser(),
    p_current_path: `${window.location.pathname}${window.location.search}`,
    p_referrer_domain: getReferrerDomain(),
    p_is_online: true,
    p_last_activity: new Date().toISOString(),
  });

  if (error) throw error;
}

export function startVisitorTracking() {
  if (typeof window === "undefined") return () => {};

  const visitorId = getVisitorId();
  const sessionId = getSessionId();
  const client = trackingClient;

  void recordActivity(client, visitorId, sessionId).catch(error => {
    console.warn("Visitor tracking failed:", error);
  });

  const heartbeatTimer = window.setInterval(() => {
    void recordActivity(client, visitorId, sessionId).catch(error => {
      console.warn("Visitor heartbeat failed:", error);
    });
  }, HEARTBEAT_MS);

  const handlePageChange = () => {
    void recordActivity(client, visitorId, sessionId).catch(error => {
      console.warn("Visitor page tracking failed:", error);
    });
  };

  window.addEventListener("popstate", handlePageChange);
  window.addEventListener("hashchange", handlePageChange);

  return () => {
    window.clearInterval(heartbeatTimer);
    window.removeEventListener("popstate", handlePageChange);
    window.removeEventListener("hashchange", handlePageChange);
  };
}

export function getTrackedVisitorId() {
  if (typeof window === "undefined") return null;
  return getVisitorId();
}

export async function checkVisitorBanned(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const { data, error } = await (trackingClient as any).rpc("is_current_visitor_banned");
  if (error) {
    console.warn("Visitor ban check failed:", error);
    return false;
  }
  return data === true;
}
