import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  Compass,
  Gamepad2,
  MessageCircle,
  Search,
  Settings,
  Sparkles,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import "./WebsiteTour.css";

const VERSION = "3";
const KEY = "tog.website-tour";

const steps: {
  icon: LucideIcon;
  title: string;
  description: string;
  target?: string;
  path: string;
}[] = [
  {
    icon: Sparkles,
    title: "Welcome to TOG's Web",
    description:
      "A customizable hub for browsing apps, games, entertainment, chat, and AI.",
    path: "/",
  },
  {
    icon: Compass,
    title: "Find your way around",
    description:
      "Use the home controls and menu to open apps, bookmarks, history, downloads, and settings.",
    target: '[data-tour-target="main-navigation"]',
    path: "/",
  },
  {
    icon: Search,
    title: "Search and browse",
    description:
      "The address bar can search the web or open a URL. Browser controls and tabs stay available above.",
    target:
      '[data-tour-target="address-bar"], [data-tour-target="search-bar"]',
    path: "/",
  },
  {
    icon: Gamepad2,
    title: "Explore your favorites",
    description:
      "Open Games in the hub to browse and launch available games.",
    target: '[data-tour-target="hub-games"]',
    path: "/",
  },
  {
    icon: MessageCircle,
    title: "Chat and AI",
    description:
      "Chat and AI are optional features. Their availability depends on the site's configured services.",
    target: '[data-tour-target="hub-chat"]',
    path: "/",
  },
  {
    icon: Settings,
    title: "Make it yours",
    description:
      "Settings includes themes, wallpapers, proxy preferences, privacy choices, and browser behavior.",
    target: '[data-tour-target="settings-area"]',
    path: "/settings",
  },
  {
    icon: UserRound,
    title: "Your account",
    description:
      "Accounts are optional. Create one to use the account features available on this site, or continue as a guest.",
    target:
      '[data-tour-target="account-profile"], [data-tour-target="account-area"]',
    path: "/account",
  },
];

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export function restartWebsiteTour() {
  localStorage.removeItem(KEY);
  window.dispatchEvent(new Event("tog:restart-tour"));
}

function visible(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    getComputedStyle(element).visibility !== "hidden"
  );
}

function connectorPath(card: DOMRect, target: DOMRect) {
  const cardCenter = {
    x: card.left + card.width / 2,
    y: card.top + card.height / 2,
  };
  const targetCenter = {
    x: target.left + target.width / 2,
    y: target.top + target.height / 2,
  };
  const dx = targetCenter.x - cardCenter.x;
  const dy = targetCenter.y - cardCenter.y;

  if (dx === 0 && dy === 0) return "";

  const cardScale =
    1 /
    Math.max(
      Math.abs(dx) / Math.max(card.width / 2, 1),
      Math.abs(dy) / Math.max(card.height / 2, 1),
    );
  const targetScale =
    1 /
    Math.max(
      Math.abs(dx) / Math.max(target.width / 2, 1),
      Math.abs(dy) / Math.max(target.height / 2, 1),
    );

  const start = {
    x: cardCenter.x + dx * cardScale,
    y: cardCenter.y + dy * cardScale,
  };
  const end = {
    x: targetCenter.x - dx * targetScale,
    y: targetCenter.y - dy * targetScale,
  };

  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (length < 8) return "";

  const unitX = (end.x - start.x) / length;
  const unitY = (end.y - start.y) / length;
  const bend = Math.min(42, length * 0.12);
  const control1 = {
    x: start.x + unitX * length * 0.34 - unitY * bend,
    y: start.y + unitY * length * 0.34 + unitX * bend,
  };
  const control2 = {
    x: end.x - unitX * length * 0.34 - unitY * bend,
    y: end.y - unitY * length * 0.34 + unitX * bend,
  };

  return `M ${start.x} ${start.y} C ${control1.x} ${control1.y}, ${control2.x} ${control2.y}, ${end.x} ${end.y}`;
}

export default function WebsiteTour() {
  const location = useLocation();
  const navigate = useNavigate();
  const locationRef = useRef(location);
  const originalLocation = useRef("/");
  const cardRef = useRef<HTMLElement>(null);

  const [step, setStep] = useState<number | null>(null);
  const [accountPrompt, setAccountPrompt] = useState(false);
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [targetMissing, setTargetMissing] = useState(false);
  const [spot, setSpot] = useState<Rect | null>(null);
  const [cardPosition, setCardPosition] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [arrowPath, setArrowPath] = useState("");

  useEffect(() => {
    locationRef.current = location;
  }, [location]);

  useEffect(() => {
    const open = (force = false) => {
      const current = locationRef.current;
      // A visitor opening a direct link (for example, a Screen Share invite)
      // should see that page immediately, not a tour dialog over it.
      if (!force && current.pathname !== "/") return;
      if (localStorage.getItem(KEY) === VERSION) return;

      originalLocation.current =
        `${current.pathname}${current.search}${current.hash}`;

      setStep(0);
      setAccountPrompt(false);
      window.dispatchEvent(new Event("tog:tour-start"));
    };
    const restart = () => open(true);

    open();
    window.addEventListener("tog:restart-tour", restart);
    return () => window.removeEventListener("tog:restart-tour", restart);
  }, []);

  useEffect(() => {
    if (step === null || accountPrompt) return;

    const current = steps[step];
    setTarget(null);
    setSpot(null);
    setCardPosition(null);
    setArrowPath("");
    setTargetMissing(false);

    if (location.pathname !== current.path) {
      navigate(current.path);
      return;
    }

    if (!current.target) return;

    window.dispatchEvent(
      new CustomEvent("tog:tour-step", { detail: { step } }),
    );

    let attempts = 0;
    let timer = 0;

    const findTarget = () => {
      const element = Array.from(
        document.querySelectorAll<HTMLElement>(current.target!),
      ).find(visible);

      if (element) {
        element.scrollIntoView({
          behavior: "smooth",
          block: "center",
          inline: "nearest",
        });
        setTarget(element);
        return;
      }

      attempts += 1;
      if (attempts >= 80) {
        setTargetMissing(true);
        return;
      }
      timer = window.setTimeout(findTarget, 100);
    };

    timer = window.setTimeout(findTarget, 100);
    return () => window.clearTimeout(timer);
  }, [accountPrompt, location.pathname, navigate, step]);

  useLayoutEffect(() => {
    if (!target || !cardRef.current) return;

    const updateCard = () => {
      const rect = target.getBoundingClientRect();
      const card = cardRef.current?.getBoundingClientRect();
      if (!card || rect.width === 0 || rect.height === 0) return;

      const padding = 8;
      const gap = 18;
      const spotlight = {
        x: rect.left - padding,
        y: rect.top - padding,
        width: rect.width + padding * 2,
        height: rect.height + padding * 2,
      };

      const positions = [
        {
          x: spotlight.x + spotlight.width + gap,
          y: spotlight.y + spotlight.height / 2 - card.height / 2,
        },
        {
          x: spotlight.x - card.width - gap,
          y: spotlight.y + spotlight.height / 2 - card.height / 2,
        },
        {
          x: spotlight.x + spotlight.width / 2 - card.width / 2,
          y: spotlight.y + spotlight.height + gap,
        },
        {
          x: spotlight.x + spotlight.width / 2 - card.width / 2,
          y: spotlight.y - card.height - gap,
        },
      ];

      const margin = 14;
      const fits = positions.find(
        ({ x, y }) =>
          x >= margin &&
          x + card.width <= window.innerWidth - margin &&
          y >= margin &&
          y + card.height <= window.innerHeight - margin,
      );

      const chosen =
        fits ??
        positions
          .map((position) => ({
            ...position,
            score:
              Math.max(0, margin - position.x) +
              Math.max(0, position.x + card.width - window.innerWidth + margin) +
              Math.max(0, margin - position.y) +
              Math.max(0, position.y + card.height - window.innerHeight + margin),
          }))
          .sort((a, b) => a.score - b.score)[0];

      setSpot(spotlight);
      setCardPosition({
        x: Math.max(
          margin,
          Math.min(chosen.x, window.innerWidth - card.width - margin),
        ),
        y: Math.max(
          margin,
          Math.min(chosen.y, window.innerHeight - card.height - margin),
        ),
      });
    };

    updateCard();
    const observer = new ResizeObserver(updateCard);
    observer.observe(target);
    if (cardRef.current) observer.observe(cardRef.current);

    window.addEventListener("resize", updateCard);
    window.addEventListener("scroll", updateCard, true);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateCard);
      window.removeEventListener("scroll", updateCard, true);
    };
  }, [target, step]);

  useLayoutEffect(() => {
    if (!target || !spot || !cardPosition || !cardRef.current) {
      setArrowPath("");
      return;
    }

    let frame = 0;

    const updateArrow = () => {
      const card = cardRef.current?.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      if (card && targetRect.width > 0 && targetRect.height > 0) {
        setArrowPath(connectorPath(card, targetRect));
      }
    };

    const scheduleUpdate = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateArrow);
    };

    scheduleUpdate();
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(target);
    if (cardRef.current) observer.observe(cardRef.current);

    window.addEventListener("resize", scheduleUpdate);
    window.addEventListener("scroll", scheduleUpdate, true);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("scroll", scheduleUpdate, true);
    };
  }, [target, spot, cardPosition, step]);

  const complete = () => {
    localStorage.setItem(KEY, VERSION);
    setStep(null);
    setTarget(null);
    setArrowPath("");
    window.dispatchEvent(new Event("tog:tour-finish"));
  };

  const finish = () => {
    complete();
    navigate(originalLocation.current);
  };

  const createAccount = () => {
    complete();
    navigate("/account?mode=sign-up");
  };

  if (step === null) return null;

  const current = steps[step];
  const Icon = accountPrompt ? UserRound : current.icon;
  const centered = step === 0 || accountPrompt || targetMissing || !spot;
  const hasSpotlight = !!spot && !!target && !accountPrompt;
  const cardStyle = centered
    ? undefined
    : cardPosition
      ? { left: cardPosition.x, top: cardPosition.y }
      : { visibility: "hidden" as const };

  return (
    <div className="website-tour-layer" aria-live="polite">
      <svg
        className="website-tour-dimmer"
        viewBox={`0 0 ${window.innerWidth} ${window.innerHeight}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <mask id="website-tour-mask">
            <rect width="100%" height="100%" fill="white" />
            {hasSpotlight && (
              <rect
                x={spot!.x}
                y={spot!.y}
                width={spot!.width}
                height={spot!.height}
                rx="14"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill="rgba(3, 3, 12, 0.72)"
          mask="url(#website-tour-mask)"
        />
      </svg>

      {hasSpotlight && (
        <>
          <div
            className="website-tour-spotlight"
            style={{
              left: spot!.x,
              top: spot!.y,
              width: spot!.width,
              height: spot!.height,
            }}
            aria-hidden="true"
          />
          {arrowPath && (
            <svg
              className="website-tour-arrow"
              viewBox={`0 0 ${window.innerWidth} ${window.innerHeight}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="website-tour-arrowhead"
                  markerWidth="10"
                  markerHeight="10"
                  refX="8"
                  refY="5"
                  orient="auto"
                >
                  <path
                    d="M 0 0 L 10 5 L 0 10 z"
                    fill="hsl(var(--primary))"
                  />
                </marker>
              </defs>
              <path
                d={arrowPath}
                pathLength="1"
                markerEnd="url(#website-tour-arrowhead)"
              />
            </svg>
          )}
        </>
      )}

      <section
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label="Website tour"
        className={`website-tour-card ${
          centered ? "website-tour-card-centered" : ""
        }`}
        style={cardStyle}
      >
        <div
          className="website-tour-progress"
          aria-label={`Step ${step + 1} of ${steps.length}`}
        >
          {steps.map((_, index) => (
            <span
              key={index}
              className={index <= step ? "website-tour-progress-active" : ""}
            />
          ))}
        </div>

        {accountPrompt ? (
          <>
            <div className="website-tour-heading">
              <Icon aria-hidden="true" />
              <h2>Want to make an account?</h2>
            </div>
            <p className="website-tour-description">
              An account lets you use the account and profile features supported
              by TOG&apos;s Web. You can keep using guest-friendly features
              without one.
            </p>
            <div className="website-tour-account-actions">
              <button
                type="button"
                onClick={finish}
                className="website-tour-secondary"
              >
                Continue as Guest
              </button>
              <button
                type="button"
                onClick={createAccount}
                className="website-tour-primary"
              >
                Create an Account
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="website-tour-heading">
              <Icon aria-hidden="true" />
              <div>
                <p className="website-tour-step">
                  Step {step + 1} of {steps.length}
                </p>
                <h2>{current.title}</h2>
              </div>
            </div>
            <p className="website-tour-description">{current.description}</p>

            {targetMissing && (
              <p className="website-tour-unavailable">
                This feature is unavailable in the current view, so no broken
                spotlight is displayed.
              </p>
            )}

            <div className="website-tour-actions">
              <button
                type="button"
                onClick={finish}
                className="website-tour-skip"
              >
                Skip tour
              </button>
              <div className="website-tour-buttons">
                {step > 0 && (
                  <button
                    type="button"
                    onClick={() => setStep(step - 1)}
                    className="website-tour-back"
                  >
                    Back
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    step === steps.length - 1
                      ? setAccountPrompt(true)
                      : setStep(step + 1)
                  }
                  className="website-tour-primary"
                >
                  {step === steps.length - 1 ? "Finish" : "Next →"}
                </button>
              </div>
            </div>
          </>
        )}

        <button
          type="button"
          onClick={finish}
          className="website-tour-close"
          aria-label="Close tour"
        >
          ×
        </button>
      </section>
    </div>
  );
}