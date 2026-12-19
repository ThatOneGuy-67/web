import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft, MonitorUp, MonitorStop, Smartphone, ShieldCheck, ChevronDown, Globe2,
  AlertCircle, Radio, Copy, Check, Users, Link2,
  Pause, Play, Volume2, VolumeX, Maximize, MoreVertical, PictureInPicture2, Send,
} from "lucide-react";
import {
  get, limitToLast, onChildAdded, onChildRemoved, onDisconnect, onValue,
  orderByChild, push, query, ref, remove, runTransaction, set, update, type OnDisconnect, type Unsubscribe,
} from "firebase/database";
import { SCREEN_SHARE_CONFIGURED, screenShareDb, ensureScreenShareGuest } from "@/lib/screenShareFirebase";
import { supabase } from "@/integrations/supabase/client";

type SessionMode = "host" | "viewer";
type CaptureState = "idle" | "starting" | "sharing" | "joining" | "connected" | "reconnecting" | "ended" | "error";
type ChatMessage = {
  id: string;
  uid: string;
  name: string;
  text: string;
  createdAt: number;
};

type PublicRoom = {
  roomCode: string;
  hostUid: string;
  title: string;
  hostName: string;
  createdAt: number;
  viewerCount: number;
};

const MAX_ROOM_PARTICIPANTS = 30;
const PROFANITY_PATTERN = /\b(?:fuck(?:er|ers|ing|ed|s)?|shit(?:ty|head|ting|s)?|bitch(?:es|y)?|asshole(?:s)?|bastard(?:s)?|dick(?:head|s)?|piss(?:ed|ing)?|cunt(?:s)?|motherfucker(?:s)?|slut(?:s)?|whore(?:s)?)\b/gi;

const censorProfanity = (value: string) =>
  value.replace(PROFANITY_PATTERN, "****");

const formatElapsed = (totalSeconds: number) => {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
};

const screenShareEnv = import.meta.env as Record<string, string | undefined>;
const METERED_TURN_DOMAIN = (screenShareEnv.VITE_SCREEN_MIRROR_TURN_DOMAIN ?? "").trim();
const METERED_TURN_API_KEY = (screenShareEnv.VITE_SCREEN_MIRROR_TURN_API_KEY ?? "").trim();
const TURN_RELAY_CONFIGURED = Boolean(METERED_TURN_DOMAIN && METERED_TURN_API_KEY);

let cachedTurnServers: RTCIceServer[] | null = null;
let turnServersExpireAt = 0;

async function getIceConfiguration(preferRelay = false): Promise<RTCConfiguration> {
  const iceServers: RTCIceServer[] = [
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "stun:stun.l.google.com:19302" },
  ];

  let relayServerAvailable = false;
  if (TURN_RELAY_CONFIGURED) {
    try {
      if (!cachedTurnServers || Date.now() >= turnServersExpireAt) {
        const domain = METERED_TURN_DOMAIN
          .replace(/^https?:\/\//i, "")
          .replace(/\/$/, "");
        const response = await fetch(
          "https://" + domain + "/api/v1/turn/credentials?apiKey=" + encodeURIComponent(METERED_TURN_API_KEY),
          { cache: "no-store" },
        );
        if (!response.ok) throw new Error("TURN credential request failed (" + response.status + ").");
        const result: unknown = await response.json();
        if (!Array.isArray(result) || result.length === 0) {
          throw new Error("The TURN service returned no ICE servers.");
        }
        cachedTurnServers = result as RTCIceServer[];
        // Refresh the credential response before it can become stale.
        turnServersExpireAt = Date.now() + 5 * 60 * 1000;
      }
      iceServers.push(...cachedTurnServers);
      relayServerAvailable = cachedTurnServers.length > 0;
    } catch (turnError) {
      // Keep direct STUN connectivity as a fallback if the relay API is down.
      cachedTurnServers = null;
      turnServersExpireAt = 0;
      console.warn("Screen Share TURN setup failed; using direct ICE:", turnError);
    }
  }

  return {
    iceServers,
    iceCandidatePoolSize: 2,
    bundlePolicy: "max-bundle",
    iceTransportPolicy: preferRelay && relayServerAvailable ? "relay" : "all",
  };
}

const VIDEO_QUALITY_PRESETS = [
  { maxBitrate: 1_500_000, maxFramerate: 30, scaleResolutionDownBy: 1 },
  { maxBitrate: 950_000, maxFramerate: 24, scaleResolutionDownBy: 1 },
  { maxBitrate: 650_000, maxFramerate: 20, scaleResolutionDownBy: 1.25 },
  { maxBitrate: 420_000, maxFramerate: 18, scaleResolutionDownBy: 1.5 },
  { maxBitrate: 260_000, maxFramerate: 15, scaleResolutionDownBy: 2 },
] as const;

async function startAdaptiveVideoQuality(
  peer: RTCPeerConnection,
  sender: RTCRtpSender,
): Promise<() => void> {
  let qualityLevel = 1;
  let stableSamples = 0;
  let readingStats = false;

  const applyPreset = async (level: number) => {
    try {
      const parameters = sender.getParameters();
      if (!parameters.encodings?.length) return;
      const preset = VIDEO_QUALITY_PRESETS[level];
      parameters.encodings[0] = {
        ...parameters.encodings[0],
        maxBitrate: preset.maxBitrate,
        maxFramerate: preset.maxFramerate,
        scaleResolutionDownBy: preset.scaleResolutionDownBy,
      };
      (parameters as RTCRtpSendParameters & { degradationPreference?: "balanced" }).degradationPreference = "balanced";
      await sender.setParameters(parameters);
    } catch (qualityError) {
      // Some browsers do not implement every sender tuning parameter.
      console.debug("Screen Share quality adjustment was not supported:", qualityError);
    }
  };

  await applyPreset(qualityLevel);

  const timer = window.setInterval(async () => {
    if (readingStats || peer.connectionState === "closed") return;
    readingStats = true;
    try {
      const stats = await peer.getStats();
      let selectedPair: {
        availableOutgoingBitrate?: number;
        currentRoundTripTime?: number;
      } | null = null;
      let packetLoss = 0;

      stats.forEach((rawReport) => {
        const report = rawReport as RTCStats & {
          state?: string;
          selected?: boolean;
          nominated?: boolean;
          availableOutgoingBitrate?: number;
          currentRoundTripTime?: number;
          fractionLost?: number;
        };
        if (
          report.type === "candidate-pair" &&
          report.state === "succeeded" &&
          (report.selected === true || report.nominated === true)
        ) {
          selectedPair = report;
        }
        if (report.type === "remote-inbound-rtp" && typeof report.fractionLost === "number") {
          packetLoss = Math.max(packetLoss, report.fractionLost);
        }
      });

      const available = selectedPair?.availableOutgoingBitrate;
      const roundTrip = selectedPair?.currentRoundTripTime;
      if (typeof available !== "number") return;

      const preset = VIDEO_QUALITY_PRESETS[qualityLevel];
      const veryPoor = available < 350_000 || (roundTrip ?? 0) > 0.95 || packetLoss > 0.18;
      const poor = available < Math.max(500_000, preset.maxBitrate * 0.9) ||
        (roundTrip ?? 0) > 0.6 || packetLoss > 0.08;

      if (veryPoor || poor) {
        stableSamples = 0;
        const drop = veryPoor ? 2 : 1;
        const nextLevel = Math.min(VIDEO_QUALITY_PRESETS.length - 1, qualityLevel + drop);
        if (nextLevel !== qualityLevel) {
          qualityLevel = nextLevel;
          await applyPreset(qualityLevel);
        }
      } else if (
        available > preset.maxBitrate * 1.7 &&
        (roundTrip === undefined || roundTrip < 0.35) &&
        packetLoss < 0.03
      ) {
        stableSamples += 1;
        // Upgrade slowly so a variable Wi-Fi link does not oscillate.
        if (stableSamples >= 4 && qualityLevel > 0) {
          qualityLevel -= 1;
          stableSamples = 0;
          await applyPreset(qualityLevel);
        }
      } else {
        stableSamples = 0;
      }
    } catch (statsError) {
      console.debug("Screen Share network stats unavailable:", statsError);
    } finally {
      readingStats = false;
    }
  }, 4_000);

  return () => window.clearInterval(timer);
}

const makeRoomCode = () => {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const values = new Uint8Array(8);
  crypto.getRandomValues(values);
  return Array.from(values, (value) => alphabet[value % alphabet.length]).join("");
};

const getErrorMessage = (cause: unknown, phoneShare = false) => {
  const message = cause instanceof Error ? cause.message : String(cause);
  const errorName = cause instanceof Error ? cause.name : "";
  if (phoneShare && errorName === "NotAllowedError") {
    return "Screen sharing was cancelled or blocked. Tap Start sharing again and allow the browser to share your screen.";
  }
  if (phoneShare && errorName === "AbortError") {
    return "Screen sharing was cancelled. Tap Start sharing when you are ready.";
  }
  if (message.includes("auth/operation-not-allowed")) {
    return "Anonymous sign-in is disabled. In Firebase Console, open Authentication → Sign-in method and enable Anonymous.";
  }
  if (
    message.toLowerCase().includes("permission_denied") ||
    message.toLowerCase().includes("permission denied") ||
    message.toLowerCase().includes("insufficient permissions")
  ) {
    return "Firebase denied the request. Check that Anonymous Authentication is enabled and that database.rules.json has been published to Realtime Database.";
  }
  if (message.toLowerCase().includes("not configured")) return message;
  return message || "Something went wrong. Check your Firebase setup and try again.";
};

const getScreenShareServices = () => ({ database: screenShareDb });

const getSignedInUser = async () => ({
  database: screenShareDb,
  user: await ensureScreenShareGuest(),
});

const getAccountDisplayName = async (fallbackName: string): Promise<string> => {
  const fallback = fallbackName.trim().slice(0, 24) || "Guest";
  try {
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return fallback;

    const { data: profile, error: profileError } = await (supabase as any)
      .from("profiles")
      .select("display_name, username")
      .eq("id", user.id)
      .maybeSingle();

    const profileName = !profileError && typeof profile?.display_name === "string"
      ? profile.display_name.trim()
      : "";
    const metadataName = typeof user.user_metadata?.display_name === "string"
      ? user.user_metadata.display_name.trim()
      : "";
    const username = !profileError && typeof profile?.username === "string"
      ? profile.username.trim()
      : "";
    const emailName = user.email?.split("@")[0]?.trim() || "";

    // Firebase's current Public Lives rules cap hostName at 24 characters.
    return (profileName || metadataName || username || emailName || fallback).slice(0, 24);
  } catch {
    return fallback;
  }
};

interface ScreenShareProps {
  mode?: "share" | "phone";
  onBack?: () => void;
}

const ScreenShare = ({ mode = "share", onBack }: ScreenShareProps) => {
  const isPhoneShare = mode === "phone";
  const navigate = useNavigate();
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const viewerPeerRef = useRef<RTCPeerConnection | null>(null);
  const hostPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const unsubscribersRef = useRef<Unsubscribe[]>([]);
  const disconnectsRef = useRef<OnDisconnect[]>([]);
  const modeRef = useRef<SessionMode | null>(null);
  const roomCodeRef = useRef("");
  const userIdRef = useRef("");
  const seatIdRef = useRef("");
  const publicRoomPublishedRef = useRef(false);
  const qualityLoopsRef = useRef<Map<string, () => void>>(new Map());
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectingRef = useRef(false);
  const joinRoomRef = useRef<((code: string, isReconnect?: boolean) => Promise<void>) | null>(null);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [state, setState] = useState<CaptureState>("idle");
  const [connectionNotice, setConnectionNotice] = useState<"reconnecting" | "ended" | null>(null);
  const [role, setRole] = useState<SessionMode | null>(null);
  const [roomCode, setRoomCode] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [viewerCount, setViewerCount] = useState(0);
  const [publicRooms, setPublicRooms] = useState<PublicRoom[]>([]);
  const [listPublicly, setListPublicly] = useState(false);
  const [preferRelay, setPreferRelay] = useState(() => {
    try { return localStorage.getItem("screen-share-prefer-relay") === "1"; }
    catch { return false; }
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [chatError, setChatError] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatName, setChatName] = useState(() => {
    try { return localStorage.getItem("screen-share-chat-name") || "Guest"; }
    catch { return "Guest"; }
  });
  const [playerPaused, setPlayerPaused] = useState(false);
  const [playerMuted, setPlayerMuted] = useState(false);
  const [playerVolume, setPlayerVolume] = useState(1);
  const [playerMenuOpen, setPlayerMenuOpen] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const videoStageRef = useRef<HTMLDivElement>(null);
  const canCaptureScreen = typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";
  const active = role !== null;
  const isHost = role === "host";
  const previewStream = isHost ? localStream : remoteStream;

  const rememberUnsubscribe = (unsubscribe: Unsubscribe) => {
    unsubscribersRef.current.push(unsubscribe);
  };

  const watchRoomChat = (database: ReturnType<typeof getScreenShareServices>["database"], code: string) => {
    const messagesQuery = query(
      ref(database, "screenShareRooms/" + code + "/chat/messages"),
      orderByChild("createdAt"),
      limitToLast(100),
    );
    rememberUnsubscribe(onChildAdded(messagesQuery, (snapshot) => {
      const value = snapshot.val() as Omit<ChatMessage, "id"> | null;
      if (!snapshot.key || !value) return;
      const item: ChatMessage = { id: snapshot.key, ...value };
      setChatMessages((current) =>
        [...current.filter((message) => message.id !== item.id), item]
          .sort((a, b) => a.createdAt - b.createdAt)
          .slice(-100),
      );
    }));
  };

  const stopSession = useCallback(async (reason?: string) => {
    const previousMode = modeRef.current;
    const previousCode = roomCodeRef.current;
    const previousUid = userIdRef.current;
    const previousSeatId = seatIdRef.current;
    modeRef.current = null;
    roomCodeRef.current = "";
    seatIdRef.current = "";
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    reconnectingRef.current = false;
    qualityLoopsRef.current.forEach((stopQualityLoop) => stopQualityLoop());
    qualityLoopsRef.current.clear();
    setConnectionNotice(null);

    unsubscribersRef.current.forEach((unsubscribe) => unsubscribe());
    unsubscribersRef.current = [];

    const peers = Array.from(hostPeersRef.current.values());
    hostPeersRef.current.clear();
    peers.forEach((peer) => peer.close());
    viewerPeerRef.current?.close();
    viewerPeerRef.current = null;

    const stream = localStreamRef.current;
    localStreamRef.current = null;
    stream?.getTracks().forEach((track) => track.stop());

    disconnectsRef.current.forEach((disconnect) => {
      void disconnect.cancel().catch(() => undefined);
    });
    disconnectsRef.current = [];

    if (previousMode && previousCode && SCREEN_SHARE_CONFIGURED) {
      try {
        const { database } = getScreenShareServices();
        if (previousMode === "host") {
          // Remove the public directory entry as well as room and signaling data.
          if (publicRoomPublishedRef.current) {
            await remove(ref(database, "screenSharePublicRooms/" + previousCode));
            publicRoomPublishedRef.current = false;
          }
          await remove(ref(database, "screenShareSignals/" + previousCode));
          await remove(ref(database, "screenShareRooms/" + previousCode));
        } else if (previousUid) {
          await remove(ref(database, "screenShareRooms/" + previousCode + "/participants/" + previousUid));
          if (previousSeatId) {
            await remove(ref(database, "screenShareRooms/" + previousCode + "/seats/" + previousSeatId));
          }
        }
      } catch (cleanupError) {
        console.warn("Screen Share cleanup warning:", cleanupError);
      }
    }

    setLocalStream(null);
    setRemoteStream(null);
    setRole(null);
    setRoomCode("");
    setViewerCount(0);
    setPlaybackBlocked(false);
    setChatMessages([]);
    setChatDraft("");
    setChatError("");
    setPlayerPaused(false);
    setPlayerMuted(false);
    setPlayerVolume(1);
    setElapsedSeconds(0);
    setState("idle");
    setError(reason ?? "");
  }, []);

  useEffect(() => {
    try { localStorage.setItem("screen-share-prefer-relay", preferRelay ? "1" : "0"); }
    catch { /* Storage may be disabled in private browsing. */ }
  }, [preferRelay]);

  useEffect(() => {
    const codeFromLink = new URLSearchParams(window.location.search).get("room");
    if (codeFromLink) setJoinCode(codeFromLink.toUpperCase());
  }, []);

  useEffect(() => {
    if (!SCREEN_SHARE_CONFIGURED) return;
    let mounted = true;
    let unsubscribe: Unsubscribe | undefined;
    void getSignedInUser().then(({ database }) => {
      if (!mounted) return;
      const publicRoomsQuery = query(ref(database, "screenSharePublicRooms"), orderByChild("createdAt"), limitToLast(50));
      unsubscribe = onValue(publicRoomsQuery, (snapshot) => {
        const rooms: PublicRoom[] = [];
        snapshot.forEach((child) => {
          const value = child.val() as Omit<PublicRoom, "roomCode"> | null;
          if (child.key && value) rooms.push({ roomCode: child.key, ...value });
        });
        setPublicRooms(rooms.sort((a, b) => b.createdAt - a.createdAt));
      });
    }).catch((publicRoomError) => console.warn("Could not load public lives:", publicRoomError));
    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
      void localVideoRef.current.play().catch(() => undefined);
    }
  }, [localStream]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
      void remoteVideoRef.current.play()
        .then(() => setPlaybackBlocked(false))
        .catch(() => setPlaybackBlocked(true));
    }
  }, [remoteStream]);

  useEffect(() => () => {
    // Leaving the Screen Share page closes the local stream and its Firebase
    // room. onDisconnect remains the fallback for browser/network crashes.
    void stopSession("Screen Share page closed.");
  }, [stopSession]);

  const startHosting = useCallback(async () => {
    setBusy(true);
    setError("");
    setState("starting");

    let capturedStream: MediaStream | null = null;
    let createdCode = "";
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error(
          "This browser cannot start screen sharing. Use a browser and device that support screen capture, then try again.",
        );
      }

      // iOS screen capture support varies by browser/version. Detect the API
      // instead of relying on a hard-coded iOS version number. Safari's
      // capture prompt must be opened directly from this button gesture.
      const isAppleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      // A 720p / 24–30 FPS target reduces upload and encoding pressure.
      // Browsers may clamp or ignore display-capture constraints on some devices.
      const captureOptions: DisplayMediaStreamOptions = isAppleMobile
        ? { video: true, audio: false }
        : {
            video: {
              width: { ideal: 1280, max: 1600 },
              height: { ideal: 720, max: 900 },
              frameRate: { ideal: 24, max: 30 },
            },
            audio: true,
          };
      capturedStream = await navigator.mediaDevices.getDisplayMedia(captureOptions);
      const capturedVideoTrack = capturedStream.getVideoTracks()[0];
      if (capturedVideoTrack) {
        try { capturedVideoTrack.contentHint = "detail"; } catch { /* Not supported by every capture source. */ }
      }
      const { database, user } = await getSignedInUser();
      if (!capturedStream.getVideoTracks().length) {
        throw new Error("The browser did not provide a video track.");
      }

      for (let attempt = 0; attempt < 5 && !createdCode; attempt += 1) {
        const candidate = makeRoomCode();
        try {
          // Reserve seat00 as part of the initial room write. This avoids a
          // second transaction that can abort if the database returns an
          // unexpected initial seat value or the seat read is denied.
          const seats: Record<string, string> = { seat00: user.uid };
          for (let seat = 1; seat < MAX_ROOM_PARTICIPANTS; seat += 1) {
            seats["seat" + String(seat).padStart(2, "0")] = "open";
          }
          await set(ref(database, "screenShareRooms/" + candidate), {
            hostUid: user.uid,
            createdAt: Date.now(),
            status: "open",
            seats,
          });
          await set(ref(database, "screenShareRooms/" + candidate + "/participants/" + user.uid), {
            role: "host",
            seatId: "seat00",
          });
          createdCode = candidate;
        } catch (createError) {
          await remove(ref(database, "screenShareRooms/" + candidate)).catch(() => undefined);
          if (attempt === 4) throw createError;
        }
      }
      if (!createdCode) throw new Error("Could not create a room. Please try again.");

      modeRef.current = "host";
      roomCodeRef.current = createdCode;
      userIdRef.current = user.uid;
      setChatMessages([]);
      setChatError("");
      watchRoomChat(database, createdCode);
      localStreamRef.current = capturedStream;
      setLocalStream(capturedStream);
      setRoomCode(createdCode);
      setRole("host");
      setState("sharing");

      // Publish a minimal directory card only when the host opts in.
      const publicRoomRef = ref(database, "screenSharePublicRooms/" + createdCode);
      if (listPublicly) {
        const hostName = await getAccountDisplayName(chatName);
        await set(publicRoomRef, {
          hostUid: user.uid,
          title: hostName + "'s live screen",
          hostName,
          roomCode: createdCode,
          createdAt: Date.now(),
          viewerCount: 0,
        });
        publicRoomPublishedRef.current = true;
        const publicRoomDisconnect = onDisconnect(publicRoomRef);
        await publicRoomDisconnect.remove();
        disconnectsRef.current.push(publicRoomDisconnect);
      }

      // Keep the host UID on the signaling node. Its database rule uses
      // this marker so the host can remove stale signaling even if the room
      // record is deleted first during a disconnect.
      await set(ref(database, "screenShareSignals/" + createdCode), { hostUid: user.uid });

      const roomDisconnect = onDisconnect(ref(database, "screenShareRooms/" + createdCode));
      await roomDisconnect.remove();
      disconnectsRef.current.push(roomDisconnect);

      const signalsDisconnect = onDisconnect(ref(database, "screenShareSignals/" + createdCode));
      await signalsDisconnect.remove();
      disconnectsRef.current.push(signalsDisconnect);

      const participantsRef = ref(database, "screenShareRooms/" + createdCode + "/participants");

      const createPeerForViewer = async (viewerUid: string) => {
        if (hostPeersRef.current.has(viewerUid) || !localStreamRef.current) return;

        const outgoingStream = localStreamRef.current;
        if (!outgoingStream) return;
        const peer = new RTCPeerConnection(await getIceConfiguration(preferRelay));
        hostPeersRef.current.set(viewerUid, peer);
        for (const track of outgoingStream.getTracks()) {
          const sender = peer.addTrack(track, outgoingStream);
          if (track.kind === "video") {
            const stopQualityLoop = await startAdaptiveVideoQuality(peer, sender);
            qualityLoopsRef.current.set(viewerUid, stopQualityLoop);
          }
        }

        const viewerCandidates: RTCIceCandidateInit[] = [];
        const addViewerCandidate = async (candidate: RTCIceCandidateInit) => {
          if (peer.remoteDescription) {
            await peer.addIceCandidate(new RTCIceCandidate(candidate));
          } else {
            viewerCandidates.push(candidate);
          }
        };

        peer.onicecandidate = (event) => {
          if (event.candidate) {
            void push(
              ref(database, "screenShareSignals/" + createdCode + "/" + viewerUid + "/candidates/host"),
              event.candidate.toJSON(),
            ).catch((candidateError) => console.warn("Could not send host ICE candidate:", candidateError));
          }
        };

        const candidateUnsubscribe = onChildAdded(
          ref(database, "screenShareSignals/" + createdCode + "/" + viewerUid + "/candidates/viewer"),
          (snapshot) => {
            const candidate = snapshot.val() as RTCIceCandidateInit | null;
            if (candidate) void addViewerCandidate(candidate).catch((candidateError) => console.warn(candidateError));
          },
        );
        rememberUnsubscribe(candidateUnsubscribe);

        let applyingAnswer = false;
        const answerUnsubscribe = onValue(
          ref(database, "screenShareSignals/" + createdCode + "/" + viewerUid + "/answer"),
          async (snapshot) => {
            const answer = snapshot.val() as RTCSessionDescriptionInit | null;
            if (!answer || peer.remoteDescription || applyingAnswer) return;
            applyingAnswer = true;
            try {
              await peer.setRemoteDescription(new RTCSessionDescription(answer));
              for (const candidate of viewerCandidates.splice(0)) {
                await peer.addIceCandidate(new RTCIceCandidate(candidate));
              }
            } catch (answerError) {
              console.warn("Could not apply viewer answer:", answerError);
            }
          },
        );
        rememberUnsubscribe(answerUnsubscribe);

        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        await set(
          ref(database, "screenShareSignals/" + createdCode + "/" + viewerUid + "/offer"),
          peer.localDescription?.toJSON() ?? offer.toJSON(),
        );
      };

      rememberUnsubscribe(onChildAdded(participantsRef, (snapshot) => {
        const viewerUid = snapshot.key;
        if (viewerUid && viewerUid !== user.uid && snapshot.child("role").val() === "viewer") {
          void createPeerForViewer(viewerUid).catch((peerError) => {
            setError("Could not connect a viewer: " + getErrorMessage(peerError));
          });
        }
      }));

      rememberUnsubscribe(onChildRemoved(participantsRef, (snapshot) => {
        const viewerUid = snapshot.key;
        if (!viewerUid || viewerUid === user.uid) return;
        qualityLoopsRef.current.get(viewerUid)?.();
        qualityLoopsRef.current.delete(viewerUid);
        const peer = hostPeersRef.current.get(viewerUid);
        peer?.close();
        hostPeersRef.current.delete(viewerUid);
        void remove(ref(database, "screenShareSignals/" + createdCode + "/" + viewerUid)).catch(() => undefined);
      }));

      rememberUnsubscribe(onValue(participantsRef, (snapshot) => {
        const currentViewers = Math.max(0, snapshot.size - 1);
        setViewerCount(currentViewers);
        if (listPublicly) {
          void update(publicRoomRef, { viewerCount: currentViewers }).catch((updateError) => {
            console.warn("Could not update public live viewer count:", updateError);
          });
        }
      }));

      capturedStream.getVideoTracks()[0].addEventListener("ended", () => {
        void stopSession("Screen capture stopped.");
      }, { once: true });
    } catch (cause) {
      capturedStream?.getTracks().forEach((track) => track.stop());
      if (createdCode && modeRef.current !== "host") {
        const { database } = getScreenShareServices();
        await remove(ref(database, "screenShareRooms/" + createdCode)).catch(() => undefined);
      }
      await stopSession(getErrorMessage(cause, isPhoneShare));
      setState("error");
    } finally {
      setBusy(false);
    }
  }, [stopSession, isPhoneShare, listPublicly, chatName, preferRelay]);

  const joinRoom = useCallback(async (requestedCode = joinCode, isReconnect = false) => {
    const code = requestedCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length !== 8) {
      setError("Enter the 8-character room code.");
      return;
    }

    setBusy(true);
    setError("");
    setConnectionNotice(isReconnect ? "reconnecting" : null);
    reconnectingRef.current = false;
    setState(isReconnect ? "reconnecting" : "joining");

    try {
      const { database, user } = await getSignedInUser();
      const roomRef = ref(database, "screenShareRooms/" + code);
      const seatsRef = ref(database, "screenShareRooms/" + code + "/seats");
      const participantRef = ref(database, "screenShareRooms/" + code + "/participants/" + user.uid);
      const seatsSnapshot = await get(seatsRef);
      if (!seatsSnapshot.exists()) {
        throw new Error("That room is no longer available. Ask the host for a new invite.");
      }

      // Read the available seats once, then claim one atomically. A transaction
      // can initially receive null from the local cache even after get() has
      // returned the server snapshot, so allow null only for seats confirmed
      // as open by the snapshot. The server re-runs the transaction against
      // its current value before committing, preventing two viewers sharing a seat.
      const openSeatIds: string[] = [];
      for (let seat = 1; seat < MAX_ROOM_PARTICIPANTS; seat += 1) {
        const seatId = "seat" + String(seat).padStart(2, "0");
        if (seatsSnapshot.child(seatId).val() === "open") openSeatIds.push(seatId);
      }

      if (openSeatIds.length === 0) {
        throw new Error("That live room is full. A room can have up to 30 people, including the host.");
      }

      let claimedSeatId = "";
      for (const seatId of openSeatIds) {
        const seatRef = ref(database, "screenShareRooms/" + code + "/seats/" + seatId);
        const result = await runTransaction(
          seatRef,
          (current) => (current === "open" || current === null) ? user.uid : undefined,
          { applyLocally: false },
        );
        if (result.committed && result.snapshot.val() === user.uid) {
          claimedSeatId = seatId;
          break;
        }
      }

      if (!claimedSeatId) {
        throw new Error(
          "Firebase found open seats but could not reserve one. This is a database permission or seat-data issue, not a full room. Check the screenShareRooms seat rules.",
        );
      }

      try {
        await set(participantRef, { role: "viewer", seatId: claimedSeatId });
        modeRef.current = "viewer";
        roomCodeRef.current = code;
        userIdRef.current = user.uid;
        seatIdRef.current = claimedSeatId;

        const roomSnapshot = await get(roomRef);
        if (!roomSnapshot.exists() || roomSnapshot.child("status").val() !== "open") {
          throw new Error("That room is no longer available. Ask the host to start a new share.");
        }
      } catch (joinError) {
        await remove(ref(database, "screenShareRooms/" + code + "/seats/" + claimedSeatId)).catch(() => undefined);
        throw joinError;
      }
      setChatMessages([]);
      setChatError("");
      watchRoomChat(database, code);
      setRoomCode(code);
      setRole("viewer");

      const participantDisconnect = onDisconnect(participantRef);
      await participantDisconnect.remove();
      disconnectsRef.current.push(participantDisconnect);

      const seatDisconnect = onDisconnect(ref(database, "screenShareRooms/" + code + "/seats/" + seatIdRef.current));
      await seatDisconnect.remove();
      disconnectsRef.current.push(seatDisconnect);

      const peer = new RTCPeerConnection(await getIceConfiguration(preferRelay));
      viewerPeerRef.current = peer;

      const scheduleViewerReconnect = () => {
        setConnectionNotice("reconnecting");
        setState("reconnecting");
        if (reconnectTimerRef.current !== null || reconnectingRef.current) return;

        const delay = peer.connectionState === "failed" ? 2_500 : 8_000;
        reconnectTimerRef.current = window.setTimeout(async () => {
          reconnectTimerRef.current = null;
          if (peer.connectionState === "connected" || peer.connectionState === "closed" || reconnectingRef.current) return;
          reconnectingRef.current = true;
          try {
            const latestRoom = await get(roomRef);
            if (!latestRoom.exists() || latestRoom.child("status").val() !== "open") {
              await stopSession();
              setError("The host ended this screen share.");
              setConnectionNotice("ended");
              setState("ended");
              return;
            }

            // Recreate the viewer peer and signaling state while keeping the room code.
            await stopSession();
            setConnectionNotice("reconnecting");
            await new Promise<void>((resolve) => window.setTimeout(resolve, 600));
            await joinRoomRef.current?.(code, true);
          } catch (reconnectError) {
            console.warn("Screen Share reconnect attempt failed:", reconnectError);
            setError("The connection dropped. Trying to reconnect…");
            setConnectionNotice("reconnecting");
            setState("reconnecting");
            reconnectTimerRef.current = window.setTimeout(() => {
              reconnectTimerRef.current = null;
              if (peer.connectionState !== "connected" && peer.connectionState !== "closed") {
                scheduleViewerReconnect();
              }
            }, 5_000);
          } finally {
            reconnectingRef.current = false;
          }
        }, delay);
      };

      peer.onconnectionstatechange = () => {
        if (peer.connectionState === "connected") {
          if (reconnectTimerRef.current !== null) {
            window.clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = null;
          }
          reconnectingRef.current = false;
          setConnectionNotice(null);
          setState("connected");
        } else if (peer.connectionState === "disconnected" || peer.connectionState === "failed") {
          scheduleViewerReconnect();
        }
      };

      const hostCandidates: RTCIceCandidateInit[] = [];
      const addHostCandidate = async (candidate: RTCIceCandidateInit) => {
        if (peer.remoteDescription) {
          await peer.addIceCandidate(new RTCIceCandidate(candidate));
        } else {
          hostCandidates.push(candidate);
        }
      };

      peer.ontrack = (event) => {
        const incoming = event.streams[0] ?? new MediaStream([event.track]);
        if (event.track.kind === "video") {
          try {
            (event.receiver as RTCRtpReceiver & { playoutDelayHint?: number }).playoutDelayHint = 0.1;
          } catch { /* Optional low-latency hint; browser may ignore it. */ }
        }
        setRemoteStream(incoming);
        setConnectionNotice(null);
        setState("connected");
      };

      peer.onicecandidate = (event) => {
        if (event.candidate) {
          void push(
            ref(database, "screenShareSignals/" + code + "/" + user.uid + "/candidates/viewer"),
            event.candidate.toJSON(),
          ).catch((candidateError) => console.warn("Could not send viewer ICE candidate:", candidateError));
        }
      };

      rememberUnsubscribe(onChildAdded(
        ref(database, "screenShareSignals/" + code + "/" + user.uid + "/candidates/host"),
        (snapshot) => {
          const candidate = snapshot.val() as RTCIceCandidateInit | null;
          if (candidate) void addHostCandidate(candidate).catch((candidateError) => console.warn(candidateError));
        },
      ));

      let applyingOffer = false;
      rememberUnsubscribe(onValue(
        ref(database, "screenShareSignals/" + code + "/" + user.uid + "/offer"),
        async (snapshot) => {
          const offer = snapshot.val() as RTCSessionDescriptionInit | null;
          if (!offer || peer.remoteDescription || applyingOffer) return;
          applyingOffer = true;
          try {
            await peer.setRemoteDescription(new RTCSessionDescription(offer));
            for (const candidate of hostCandidates.splice(0)) {
              await peer.addIceCandidate(new RTCIceCandidate(candidate));
            }
            const answer = await peer.createAnswer();
            await peer.setLocalDescription(answer);
            await set(
              ref(database, "screenShareSignals/" + code + "/" + user.uid + "/answer"),
              peer.localDescription?.toJSON() ?? answer.toJSON(),
            );
          } catch (offerError) {
            setError("Could not answer the host's connection: " + getErrorMessage(offerError));
          }
        },
      ));

      rememberUnsubscribe(onValue(roomRef, (snapshot) => {
        if (!snapshot.exists() || snapshot.child("status").val() !== "open") {
          void stopSession().then(() => {
            setError("The host ended this screen share.");
            setConnectionNotice("ended");
            setState("ended");
          });
        }
      }));

      setState(isReconnect ? "reconnecting" : "joining");
    } catch (cause) {
      const rawMessage = cause instanceof Error ? cause.message : String(cause);
      const displayMessage = /permission_denied|permission denied/i.test(rawMessage)
        ? "Firebase denied access while joining. The room may be unavailable, or the screenShareRooms read/write rules may not allow this account to reserve a seat."
        : getErrorMessage(cause);
      await stopSession(displayMessage);
      if (isReconnect) {
        setError("The connection is still unavailable. Reconnecting…");
        setConnectionNotice("reconnecting");
        setState("reconnecting");
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          void joinRoomRef.current?.(code, true);
        }, 5_000);
      } else {
        setState("error");
      }
    } finally {
      setBusy(false);
    }
  }, [joinCode, stopSession, preferRelay]);
  joinRoomRef.current = joinRoom;

  const copyInvite = async () => {
    try {
      const invite = new URL(window.location.href);
      invite.searchParams.set("room", roomCode);
      await navigator.clipboard.writeText(invite.toString());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Could not copy automatically. Share the room code instead: " + roomCode);
    }
  };

  useEffect(() => {
    try { localStorage.setItem("screen-share-chat-name", chatName.slice(0, 24)); }
    catch { /* Storage may be disabled in private browsing. */ }
  }, [chatName]);

  useEffect(() => {
    if (!active) {
      setElapsedSeconds(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active, roomCode]);

  useEffect(() => {
    chatScrollRef.current?.scrollTo({
      top: chatScrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [chatMessages]);

  useEffect(() => {
    const video = remoteVideoRef.current;
    if (!video) return;
    try { video.volume = playerVolume; } catch { /* Some mobile browsers control volume at the OS level. */ }
    video.muted = playerMuted;
  }, [playerVolume, playerMuted, remoteStream]);

  const playRemote = async () => {
    if (!remoteVideoRef.current) return;
    try {
      await remoteVideoRef.current.play();
      setPlaybackBlocked(false);
      setPlayerPaused(false);
    } catch {
      setPlaybackBlocked(true);
    }
  };

  const togglePlayerPlayback = async () => {
    const video = remoteVideoRef.current;
    if (!video) return;
    if (video.paused) await playRemote();
    else {
      video.pause();
      setPlayerPaused(true);
    }
  };

  const toggleFullscreen = async () => {
    const stage = videoStageRef.current;
    if (!stage) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (stage.requestFullscreen) await stage.requestFullscreen();
    } catch (fullscreenError) {
      setError("Fullscreen is not available in this browser: " + getErrorMessage(fullscreenError));
    }
  };

  const openMiniPlayer = async () => {
    const video = remoteVideoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
        await video.requestPictureInPicture();
        setPlayerMenuOpen(false);
      } else {
        setPlayerMenuOpen(false);
        setError("Picture-in-Picture is not supported by this browser. Try the fullscreen control instead.");
      }
    } catch {
      setPlayerMenuOpen(false);
      setError("Could not open the mini player. Start playback first, then try again.");
    }
  };

  const sendChatMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const textValue = censorProfanity(chatDraft.trim().slice(0, 500));
    const code = roomCodeRef.current;
    const uid = userIdRef.current;
    if (!textValue || !code || !uid || chatSending) return;

    setChatSending(true);
    setChatError("");
    try {
      const { database } = getScreenShareServices();
      await push(ref(database, "screenShareRooms/" + code + "/chat/messages"), {
        uid,
        name: chatName.trim().slice(0, 24) || "Guest",
        text: textValue,
        createdAt: Date.now(),
      });
      setChatDraft("");
    } catch (sendError) {
      setChatError("Message could not be sent. Check that the latest database rules have been published.");
    } finally {
      setChatSending(false);
    }
  };

  return (
    <div className="min-h-screen relative overflow-hidden">
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
        <div className="absolute -top-32 left-1/3 w-[34rem] h-[34rem] rounded-full bg-primary/10 blur-[110px]" />
        <div className="absolute -bottom-40 right-0 w-[28rem] h-[28rem] rounded-full bg-cyan-500/5 blur-[100px]" />
      </div>

      <main className="relative z-10 max-w-6xl mx-auto px-4 py-6 sm:px-6 lg:px-8">
        <header className="flex items-center justify-between gap-3 mb-8">
          <button onClick={() => (onBack ? onBack() : navigate("/"))} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors">
            <ArrowLeft className="w-4 h-4" /> Back to TOG's Web
          </button>
          <div className="flex items-center gap-2 rounded-full border border-border/60 bg-background/40 px-3 py-1.5 text-xs text-muted-foreground">
            <span className={"w-1.5 h-1.5 rounded-full " + (
              connectionNotice === "ended" ? "bg-muted-foreground/50" :
              connectionNotice === "reconnecting" ? "bg-amber-400 animate-pulse" :
              active ? "bg-emerald-400" : "bg-muted-foreground/50"
            )} />
            {connectionNotice === "ended"
              ? "Stream ended"
              : connectionNotice === "reconnecting"
                ? "Reconnecting…"
                : active
                  ? (isHost ? "You are sharing" : "Watching live")
                  : "Screen Share"}
          </div>
        </header>

        <section className="max-w-3xl mb-8">
          <div className="inline-flex items-center gap-2 text-primary text-xs uppercase tracking-[0.2em] font-semibold mb-3">
            <Radio className="w-4 h-4" /> Screen Share
          </div>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight mb-3">Share your screen</h1>
          <p className="text-muted-foreground text-sm sm:text-base leading-relaxed">
            Share a computer screen from Chrome or Edge, or start a phone screen broadcast from a supported mobile browser. Send the room code or invite link to anyone watching.
          </p>
        </section>

        {isPhoneShare && (
          <div className="mb-5 flex items-start gap-3 rounded-xl border border-primary/25 bg-primary/5 p-4 text-sm">
            <Smartphone className="w-5 h-5 text-primary shrink-0 mt-0.5" />
            <div>
              <strong>Direct phone-to-browser sharing</strong>
              <p className="text-muted-foreground mt-1">Open this same Screen Share page on the phone, tap Start sharing, then join the room from your Chromebook. This is browser screen sharing, not an AirPlay receiver; the Chromebook will not appear in Control Center's AirPlay list.</p>
            </div>
          </div>
        )}

        {isPhoneShare && !canCaptureScreen && (
          <div className="mb-5 flex items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm">
            <AlertCircle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
            <div>
              <strong>This browser cannot start screen sharing.</strong>
              <p className="text-muted-foreground mt-1">The browser does not expose the screen-capture API on this device. You can still join a room as a viewer. Try an updated browser that supports screen capture.</p>
            </div>
          </div>
        )}

        {SCREEN_SHARE_CONFIGURED && !TURN_RELAY_CONFIGURED && (
          <div className="mb-5 rounded-xl border border-amber-400/25 bg-amber-400/5 px-4 py-3 text-xs text-muted-foreground">
            Direct WebRTC mode is active. School and restricted networks may need a TURN relay; add the Metered TURN variables from <strong className="text-foreground">SCREEN_SHARE_SETUP.md</strong> to enable relay connections.
          </div>
        )}

        {!SCREEN_SHARE_CONFIGURED && (
          <div className="mb-5 flex items-start gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm">
            <AlertCircle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
            <div>
              <strong>Firebase is not configured yet.</strong>
              <p className="text-muted-foreground mt-1">Add the Screen Share Firebase settings from the setup instructions, then restart the development server or rebuild the website.</p>
            </div>
          </div>
        )}

        <div className="grid lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,0.8fr)] gap-5 items-start">
          <section className="glass-panel rounded-2xl p-3 sm:p-4">
            <div className="flex items-center justify-between gap-3 px-1 pb-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                {isHost ? <MonitorUp className="w-4 h-4 text-primary" /> : <Users className="w-4 h-4 text-primary" />}
                {active
                  ? (isHost ? "Your shared screen" : "Host's screen")
                  : "Live preview"}
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className={"w-2 h-2 rounded-full " + (state === "sharing" || state === "connected" ? "bg-emerald-400" : "bg-muted-foreground/50")} />
                {state === "sharing" ? "Sharing" : state === "connected" ? "Connected" : state === "joining" ? "Connecting…" : state === "reconnecting" ? "Reconnecting…" : state === "ended" ? "Stream ended" : "Not connected"}
              </div>
            </div>

            <div ref={videoStageRef} className="relative aspect-video rounded-xl overflow-hidden bg-black/90 border border-white/10 flex items-center justify-center">
              {previewStream ? (
                <video
                  ref={isHost ? localVideoRef : remoteVideoRef}
                  autoPlay
                  playsInline
                  muted={isHost || playerMuted}
                  controls={false}
                  onPlay={() => setPlayerPaused(false)}
                  onPause={() => setPlayerPaused(true)}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center px-6 py-12">
                  <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto mb-4">
                    <MonitorUp className="w-8 h-8 text-muted-foreground" />
                  </div>
                  <p className="text-sm font-medium text-white/85">
                    {connectionNotice === "ended"
                      ? "This stream has ended."
                      : connectionNotice === "reconnecting"
                        ? "Reconnecting to the host…"
                        : role === "viewer"
                          ? "Waiting for the host's screen…"
                          : "Your preview will appear here"}
                  </p>
                  <p className="text-xs text-white/45 mt-1">
                    Start sharing from this device or join a room with an 8-character code.
                  </p>
                </div>
              )}
              {isHost && state === "sharing" && (
                <div className="absolute bottom-3 left-3 rounded-lg bg-black/70 border border-white/10 px-2.5 py-1.5 text-[11px] text-white flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse" /> Screen capture active
                </div>
              )}
              {!isHost && remoteStream && (
                <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3 pb-3 pt-8 text-white" onClick={(event) => event.stopPropagation()}>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void togglePlayerPlayback()}
                      className="rounded-md p-1.5 hover:bg-white/15 transition"
                      aria-label={playerPaused ? "Play stream" : "Pause stream"}
                      title={playerPaused ? "Play" : "Pause"}
                    >
                      {playerPaused ? <Play className="w-5 h-5 fill-current" /> : <Pause className="w-5 h-5 fill-current" />}
                    </button>
                    <span className="min-w-10 text-xs font-mono tabular-nums">{formatElapsed(elapsedSeconds)}</span>
                    <span className="rounded bg-red-500/90 px-1.5 py-0.5 text-[9px] font-bold tracking-wider">LIVE</span>
                    <div className="flex-1" />
                    <button
                      type="button"
                      onClick={() => setPlayerMuted((value) => !value)}
                      className="rounded-md p-1.5 hover:bg-white/15 transition"
                      aria-label={playerMuted ? "Unmute stream" : "Mute stream"}
                      title={playerMuted ? "Unmute" : "Mute"}
                    >
                      {playerMuted || playerVolume === 0 ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                    </button>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={playerMuted ? 0 : playerVolume}
                      onChange={(event) => {
                        const nextVolume = Number(event.target.value);
                        setPlayerVolume(nextVolume);
                        setPlayerMuted(nextVolume === 0);
                      }}
                      aria-label="Volume"
                      className="hidden sm:block w-20 accent-white"
                    />
                    <button
                      type="button"
                      onClick={() => void toggleFullscreen()}
                      className="rounded-md p-1.5 hover:bg-white/15 transition"
                      aria-label="Fullscreen"
                      title="Fullscreen"
                    >
                      <Maximize className="w-5 h-5" />
                    </button>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setPlayerMenuOpen((value) => !value)}
                        className="rounded-md p-1.5 hover:bg-white/15 transition"
                        aria-label="More player options"
                        title="More options"
                      >
                        <MoreVertical className="w-5 h-5" />
                      </button>
                      {playerMenuOpen && (
                        <div className="absolute bottom-full right-0 mb-2 min-w-48 overflow-hidden rounded-xl border border-white/10 bg-[#171717] p-1.5 shadow-2xl">
                          <button
                            type="button"
                            onClick={() => void openMiniPlayer()}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs hover:bg-white/10"
                          >
                            <PictureInPicture2 className="w-4 h-4" /> Open mini player
                          </button>
                          <button
                            type="button"
                            onClick={() => { setPlayerMenuOpen(false); void toggleFullscreen(); }}
                            className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-xs hover:bg-white/10"
                          >
                            <Maximize className="w-4 h-4" /> Toggle fullscreen
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
              {playbackBlocked && (
                <button onClick={playRemote} className="absolute inset-0 m-auto z-30 w-fit h-fit rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground">
                  Tap to play stream
                </button>
              )}
            </div>

            {error && (
              <div role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {active ? (
              <div className="mt-4 rounded-xl border border-border/60 bg-background/25 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs text-muted-foreground">{isHost ? "Share this room code" : "You joined room"}</div>
                    <div className="font-mono text-2xl font-bold tracking-[0.2em] mt-1">{roomCode}</div>
                    {isHost && <div className="text-xs text-muted-foreground mt-1">{viewerCount} viewer{viewerCount === 1 ? "" : "s"} · {viewerCount + 1}/{MAX_ROOM_PARTICIPANTS} people</div>}
                  </div>
                  {isHost && (
                    <button onClick={copyInvite} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary/50">
                      {copied ? <Check className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
                      {copied ? "Copied invite" : "Copy invite link"}
                    </button>
                  )}
                </div>
                <button onClick={() => void stopSession()} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-destructive px-4 py-2.5 text-sm font-semibold text-destructive-foreground hover:bg-destructive/90">
                  <MonitorStop className="w-4 h-4" /> {isHost ? "Stop sharing and close room" : "Leave room"}
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <label className="flex items-start gap-2 rounded-xl border border-border/60 bg-background/25 px-3 py-3 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={preferRelay}
                    onChange={(event) => setPreferRelay(event.target.checked)}
                    disabled={!TURN_RELAY_CONFIGURED}
                    className="mt-0.5 accent-primary disabled:opacity-40"
                  />
                  <span>
                    <strong className="text-foreground">Prefer TURN relay</strong>
                    <span className="block mt-0.5">Try this on school Wi-Fi or networks where the stream keeps freezing. It uses a relay route and may add some latency, but can be more reliable. {!TURN_RELAY_CONFIGURED && "Configure Metered TURN first to enable this."}</span>
                  </span>
                </label>
                <div className="grid sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-border/60 bg-background/25 p-4">
                  <div className="flex items-center gap-2 mb-2 text-sm font-semibold"><MonitorUp className="w-4 h-4 text-primary" /> Start sharing</div>
                  <p className="text-xs text-muted-foreground mb-3">
                    Choose a screen or app. Supported iPhones can start from Safari.
                  </p>
                  <label className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
                    <input type="checkbox" checked={listPublicly} onChange={(event) => setListPublicly(event.target.checked)} className="accent-primary" />
                    Show my stream in Public Lives
                  </label>
                  <button onClick={() => void startHosting()} disabled={busy || !SCREEN_SHARE_CONFIGURED || !canCaptureScreen} className="w-full inline-flex justify-center items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                    <MonitorUp className="w-4 h-4" /> {busy && state === "starting" ? "Starting…" : "Start sharing"}
                  </button>
                </div>
                <div className="rounded-xl border border-border/60 bg-background/25 p-4">
                  <div className="flex items-center gap-2 mb-2 text-sm font-semibold"><Users className="w-4 h-4 text-primary" /> Join a room</div>
                  <p className="text-xs text-muted-foreground mb-3">Enter the 8-character code shared by the person streaming.</p>
                  <input
                    value={joinCode}
                    onChange={(event) => setJoinCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8))}
                    placeholder="8-character code"
                    maxLength={8}
                    autoComplete="off"
                    className="w-full rounded-lg border border-border bg-background/60 px-3 py-2.5 text-center font-mono tracking-[0.2em] outline-none focus:ring-2 focus:ring-primary/40"
                  />
                  <button onClick={() => void joinRoom()} disabled={busy || !SCREEN_SHARE_CONFIGURED} className="mt-2 w-full inline-flex justify-center items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-semibold hover:bg-secondary/50 disabled:opacity-50">
                    <Users className="w-4 h-4" /> {busy && state === "joining" ? "Joining…" : "Join room"}
                  </button>
                </div>
                </div>
              </div>
            )}
          </section>

          <aside className="space-y-4">
            <section className="glass-panel rounded-2xl p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Globe2 className="h-4 w-4 text-primary" />
                  <h2 className="text-sm font-semibold">Public Lives</h2>
                </div>
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">{publicRooms.length} live</span>
              </div>
              {publicRooms.length === 0 ? (
                <p className="py-3 text-center text-xs text-muted-foreground">No public streams right now. Start sharing and turn on “Show my stream in Public Lives”.</p>
              ) : (
                <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                  {publicRooms.map((room) => (
                    <div key={room.roomCode} className="rounded-lg border border-border/60 bg-background/25 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold">{room.title}</p>
                          <p className="mt-1 text-[10px] text-muted-foreground">By {room.hostName} · {room.viewerCount} watching</p>
                        </div>
                        <span className="shrink-0 rounded bg-red-500/15 px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-red-400">LIVE</span>
                      </div>
                      <button type="button" onClick={() => void joinRoom(room.roomCode)} disabled={busy || active || room.roomCode === roomCode} className="mt-2 w-full rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:bg-secondary/50 disabled:opacity-40">
                        {room.roomCode === roomCode && isHost ? "Your stream" : "Watch live"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="glass-panel rounded-2xl overflow-hidden flex min-h-[540px] flex-col">
              <div className="flex items-center justify-between border-b border-border/60 px-4 py-3">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-primary" />
                  <h2 className="text-sm font-semibold">Live Chat</h2>
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">ROOM</span>
                </div>
                <span className="text-[10px] text-muted-foreground">{active ? `${chatMessages.length} messages` : "Not connected"}</span>
              </div>

              <div ref={chatScrollRef} className="min-h-[300px] flex-1 space-y-3 overflow-y-auto p-3">
                {!active && (
                  <div className="flex h-full min-h-[250px] flex-col items-center justify-center text-center px-5">
                    <div aria-hidden="true" className="mb-3 text-3xl text-muted-foreground/60">▤</div>
                    <p className="text-sm font-medium">Your room chat lives here</p>
                    <p className="mt-1 text-xs text-muted-foreground">Start sharing or join a room to chat with everyone watching. Inappropriate language is filtered.</p>
                  </div>
                )}
                {active && chatMessages.length === 0 && (
                  <p className="py-10 text-center text-xs text-muted-foreground">No messages yet. Say hello!</p>
                )}
                {chatMessages.map((message) => (
                  <div key={message.id} className="rounded-lg px-2.5 py-2 hover:bg-secondary/25">
                    <div className="mb-1 flex items-center gap-2">
                      <span className="text-xs font-semibold text-primary">
                        {message.uid === userIdRef.current ? "You" : message.name}
                      </span>
                      <time className="text-[10px] text-muted-foreground">
                        {new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      </time>
                    </div>
                    <p className="break-words whitespace-pre-wrap text-xs leading-relaxed text-foreground/90">{censorProfanity(message.text)}</p>
                  </div>
                ))}
              </div>

              <div className="border-t border-border/60 bg-background/20 p-3">
                {active ? (
                  <>
                    <label className="mb-1.5 block text-[10px] text-muted-foreground" htmlFor="screen-share-chat-name">Display name</label>
                    <input
                      id="screen-share-chat-name"
                      value={chatName}
                      onChange={(event) => setChatName(event.target.value.slice(0, 24))}
                      maxLength={24}
                      placeholder="Your name"
                      className="mb-2 w-full rounded-lg border border-border/70 bg-background/50 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-primary/40"
                    />
                    <form onSubmit={sendChatMessage} className="flex items-center gap-2">
                      <input
                        value={chatDraft}
                        onChange={(event) => setChatDraft(event.target.value.slice(0, 500))}
                        maxLength={500}
                        placeholder="Send a message…"
                        aria-label="Chat message"
                        className="min-w-0 flex-1 rounded-lg border border-border/70 bg-background/50 px-3 py-2.5 text-xs outline-none focus:ring-2 focus:ring-primary/40"
                      />
                      <button
                        type="submit"
                        disabled={chatSending || !chatDraft.trim()}
                        aria-label="Send chat message"
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground disabled:opacity-40"
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    </form>
                    {chatError && <p role="alert" className="mt-2 text-[10px] text-destructive">{chatError}</p>}
                    <p className="mt-1.5 text-[10px] text-muted-foreground">Messages are filtered for inappropriate language. 500 characters max.</p>
                  </>
                ) : (
                  <p className="text-center text-xs text-muted-foreground">Join a room to send messages.</p>
                )}
              </div>
            </section>

            <section className="glass-panel rounded-2xl p-4">
              <div className="mb-3 flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-semibold">How to use Screen Share</h2>
              </div>
              <ol className="space-y-2 text-xs text-muted-foreground">
                <li className="flex gap-3"><span className="font-mono text-primary">1.</span><span>On the device you are sharing, tap <strong className="text-foreground">Start sharing</strong>.</span></li>
                <li className="flex gap-3"><span className="font-mono text-primary">2.</span><span>Choose your screen, then copy the invite link.</span></li>
                <li className="flex gap-3"><span className="font-mono text-primary">3.</span><span>Send the link to friends. They open it and tap <strong className="text-foreground">Join room</strong>.</span></li>
              </ol>
            </section>

            <details className="glass-panel rounded-2xl p-4 group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <ShieldCheck className="h-4 w-4 text-primary" /> Requirements
                </span>
                <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
              </summary>
              <ul className="mt-3 space-y-2 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                <li>• To stream: use a browser that supports screen sharing, such as Chrome or Edge on PC, or a supported version of Safari on iPhone.</li>
                <li>• To watch: use an up-to-date Chrome, Edge, or Safari browser.</li>
                <li>• Use an internet connection and allow the browser's screen-sharing permission when prompted.</li>
                <li>• Open Screen Share through its secure HTTPS website link.</li>
              </ul>
            </details>
          </aside>
        </div>

        <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 text-[11px] text-muted-foreground">
          <span>{"Screen Share · Free Firebase signaling + direct WebRTC"}</span>
          <button onClick={() => (onBack ? onBack() : navigate("/"))} className="inline-flex items-center gap-1.5 hover:text-foreground">
            <ArrowLeft className="w-3 h-3" /> Back home
          </button>
        </footer>
      </main>
    </div>
  );
};

export default ScreenShare;
