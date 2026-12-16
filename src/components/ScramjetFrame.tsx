import { useEffect, useRef, useState } from 'react';
import { Loader2, CheckCircle2, ExternalLink } from 'lucide-react';
import {
  getController, findWorkingRelay, checkEnvironment, getWispUrl,
  describeEndpoint, type ProxyEndpoint, switchRelay, currentRelay, ensureTransport,
} from '@/lib/scramjet';
import { loadSettings } from '@/lib/settings';
import { perfStart } from '@/lib/perf';
import ProxyErrorScreen from './ProxyErrorScreen';
import RelayStatus from './RelayStatus';
import { classifyError, proxyDocumentError, dedicatedProxyUrl } from '@/lib/proxyErrors';

interface Props {
  url: string;
}

type Status = 'checking' | 'booting' | 'loading' | 'ready' | 'error';

const ScramjetFrame = ({ url }: Props) => {
  const ref = useRef<HTMLIFrameElement>(null);
  const frameRef = useRef<{ go: (target: string) => void } | null>(null);
  const controllerRef = useRef<any>(null);
  const [status, setStatus] = useState<Status>('checking');
  const [error, setError] = useState<string | null>(null);
  const [encoded, setEncoded] = useState<string | null>(null);
  const [endpoint, setEndpoint] = useState<ProxyEndpoint>(() => describeEndpoint(url));
  const [bootKey, setBootKey] = useState(0); // bump to retry
  const triedFallback = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setStatus('checking');
    triedFallback.current = false;
    setError(null);
    setEncoded(null);
    setEndpoint(describeEndpoint(url));

    const done = perfStart(`proxy.navigate ${url}`);
    try { localStorage.setItem('lastFailedUrl', url); } catch {
      // Storage may be blocked (private mode); non-fatal.
    }

    (async () => {
      try {
        const env = checkEnvironment();
        if (!env.ok) throw new Error(env.message);

        const [relay, controller] = await Promise.all([findWorkingRelay(), getController()]);
        if (cancelled) return;
        if (!relay.ok) {
          throw new Error(`Wisp relay unreachable: ${relay.message} (tried ${relay.tried.join(', ')})`);
        }
        setEndpoint(describeEndpoint(url, relay.url));

        setStatus('booting');
        await switchRelay(relay.url);
        await ensureTransport();
        if (cancelled) return;
        controllerRef.current = controller;

        const target = url.startsWith('http') ? url : `https://${url}`;
        const enc = controller.encodeUrl(target);
        if (cancelled) return;
        setEncoded(enc);
        setEndpoint(describeEndpoint(url, relay.url, enc));
        setStatus('loading');
        done({ url, wispPingMs: relay.pingMs });
      } catch (e: unknown) {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : String(e ?? 'Failed to initialise proxy');
          setError(msg);
          setStatus('error');
          done({ url, ok: false, error: msg });
        }
      }
    })();

    return () => { cancelled = true; };
  }, [url, bootKey]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!encoded || !controller || !ref.current) return;
    // Scramjet v1 requires its frame wrapper. Directly assigning an encoded
    // URL leaves nested frames without the metadata Scramjet needs.
    frameRef.current = controller.createFrame(ref.current);
    frameRef.current.go(url.startsWith('http') ? url : `https://${url}`);
  }, [encoded, url]);

  // Stop spinning forever: if the proxy hasn't finished within the budget,
  // surface the error screen (retry / open in new tab / about:blank).
  useEffect(() => {
    if (status !== 'checking' && status !== 'booting' && status !== 'loading') return;
    const limit = status === 'loading' ? 25000 : 15000;
    const t = setTimeout(() => {
      setError(`Timed out after ${limit / 1000}s while ${status === 'loading' ? 'loading the page' : status === 'booting' ? 'starting the proxy' : 'testing the relay'}`);
      setStatus('error');
    }, limit);
    return () => clearTimeout(t);
  }, [status, bootKey]);

  const directUrl = url.startsWith('http') ? url : `https://${url}`;

  if (status === 'error') {
    return (
      <div className="w-full h-full glass-panel relative">
        <div className="absolute top-2 right-2 z-20"><RelayStatus /></div>
        <ProxyErrorScreen
          url={url}
          errorMessage={error || 'Unknown error'}
          endpoint={endpoint}
          onRetry={() => setBootKey(k => k + 1)}
        />
      </div>
    );
  }


  const StatusBadge = () => {
    const map: Record<Exclude<Status, 'error'>, { label: string; icon: JSX.Element; cls: string }> = {
      checking: { label: 'Testing relay…', icon: <Loader2 className="w-3 h-3 animate-spin" />, cls: 'text-yellow-300' },
      booting:  { label: 'Booting Scramjet…', icon: <Loader2 className="w-3 h-3 animate-spin" />, cls: 'text-yellow-300' },
      loading:  { label: 'Loading page…', icon: <Loader2 className="w-3 h-3 animate-spin" />, cls: 'text-primary' },
      ready:    { label: 'Scramjet on', icon: <CheckCircle2 className="w-3 h-3" />, cls: 'text-emerald-400' },
    };
    const s = map[status as Exclude<Status, 'error'>];
    return (
      <div className={`flex items-center gap-1.5 px-2 py-1 rounded-md bg-background/70 backdrop-blur-md border border-border/50 text-[11px] font-mono ${s.cls}`}>
        {s.icon}<span>{s.label}</span>
      </div>
    );
  };

  const showOverlay = status === 'checking' || status === 'booting' || status === 'loading';

  return (
    <div className="w-full h-full glass-panel overflow-hidden relative">
      <div className="absolute top-2 right-2 z-20 flex items-center gap-2">
        <StatusBadge />
        <RelayStatus />
      </div>
      {showOverlay && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background/40 backdrop-blur-sm">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground font-mono">
            {status === 'checking' && 'Testing Wisp relay…'}
            {status === 'booting' && 'Booting Scramjet proxy…'}
            {status === 'loading' && 'Loading page…'}
          </p>
          <a href={dedicatedProxyUrl(directUrl, location.origin, import.meta.env.BASE_URL)} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary transition-colors">
            <ExternalLink className="w-3.5 h-3.5" /> Open app in dedicated tab
          </a>
          <a href={directUrl} target="_blank" rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary transition-colors">
            <ExternalLink className="w-3.5 h-3.5" /> Open in new tab instead
          </a>
        </div>
      )}
      {encoded && (
        <iframe
          ref={ref}
          onLoad={() => {
            // Detect Scramjet's built-in error page and surface our recovery UI
            try {
              const doc = ref.current?.contentDocument;
              // The initial empty iframe load is not a successful navigation.
              if (doc?.URL === 'about:blank') return;
              if (doc) {
                const pageError = proxyDocumentError(doc);
                if (pageError) {
                  // Try to extract a more specific message
                  // Relay blocked this site (TikTok etc.): retry once on another relay.
                  if (loadSettings().autoWisp && !triedFallback.current && ['UPSTREAM', 'TLS', 'RELAY', 'RESET', 'NETWORK', 'TIMEOUT'].includes(classifyError(pageError).tag)) {
                    triedFallback.current = true;
                    setStatus('loading');
                    findWorkingRelay(getWispUrl(), undefined, [currentRelay()]).then(async alt => {
                      if (!alt.ok) throw new Error(alt.message);
                      await switchRelay(alt.url);
                      setEndpoint(describeEndpoint(url, alt.url, encoded));
                      frameRef.current?.go(url.startsWith('http') ? url : `https://${url}`);
                    }).catch(e => { setError(String(e)); setStatus('error'); });
                    return;
                  }
                  setError(pageError);
                  setStatus('error');
                  return;
                }
              }
            } catch {
              // cross-origin (shouldn't happen via SW) — ignore
            }
            setStatus('ready');
          }}
          className="w-full h-full border-none bg-background"
          title="Proxy Content"
        />
      )}

    </div>
  );
};

export default ScramjetFrame;
