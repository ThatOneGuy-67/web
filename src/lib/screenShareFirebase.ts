import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, signInAnonymously, type Auth, type User } from "firebase/auth";
import { getDatabase, type Database } from "firebase/database";

const env = import.meta.env as Record<string, string | undefined>;

const config = {
  apiKey: (env.VITE_SCREEN_MIRROR_FIREBASE_API_KEY ?? "").trim(),
  authDomain: (env.VITE_SCREEN_MIRROR_FIREBASE_AUTH_DOMAIN ?? "").trim(),
  databaseURL: (env.VITE_SCREEN_MIRROR_FIREBASE_DATABASE_URL ?? "").trim(),
  projectId: (env.VITE_SCREEN_MIRROR_FIREBASE_PROJECT_ID ?? "").trim(),
  appId: (env.VITE_SCREEN_MIRROR_FIREBASE_APP_ID ?? "").trim(),
};

export const SCREEN_SHARE_CONFIGURED = Boolean(config.apiKey && config.databaseURL);

let app: ReturnType<typeof initializeApp> | null = null;
let database: Database | null = null;
let auth: Auth | null = null;

function getScreenShareApp() {
  if (!SCREEN_SHARE_CONFIGURED) {
    throw new Error("Screen Share Firebase is not configured. Add the VITE_SCREEN_MIRROR_FIREBASE_* repository variables and rebuild the website.");
  }
  app ??= getApps().some((item) => item.name === "screen-share")
    ? getApp("screen-share")
    : initializeApp(config, "screen-share");
  return app;
}

export const screenShareDb = new Proxy({} as Database, {
  get(_target, property) {
    database ??= getDatabase(getScreenShareApp());
    const value = (database as unknown as Record<string | symbol, unknown>)[property];
    return typeof value === "function" ? value.bind(database) : value;
  },
});

export async function ensureScreenShareGuest(): Promise<User> {
  auth ??= getAuth(getScreenShareApp());
  return auth.currentUser ?? (await signInAnonymously(auth)).user;
}
