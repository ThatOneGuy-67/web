/** Classify observed failures, not assumptions about a particular website. */
export function classifyError(message: string): { title: string; hint: string; tag: string } {
  const m = (message || '').toLowerCase();
  const result = (title: string, hint: string, tag: string) => ({ title, hint, tag });
  if (/service\s*worker/.test(m) && /denied|permission|securityerror|disallowed|disabled|unavailable|not supported/.test(m))
    return result('Service Worker blocked', 'Open this app in a dedicated tab. If it still fails, check site-data permissions or browser policy. Changing relays cannot fix this permission error.', 'WORKER_BLOCKED');
  if (/service\s*worker/.test(m))
    return result('Service Worker unavailable', 'Reload the app normally. Check that sw.js loads under the deployed base path; Repair Cache can replace an outdated worker.', 'WORKER');
  if (/indexeddb|notfounderror|versionerror|object store|database|quotaexceeded/.test(m))
    return result('Proxy storage error', 'Allow site data and check available storage. Close other app tabs before using Repair Cache; it clears proxy cookies and sessions.', 'STORAGE');
  if (/webassembly|wasm|compileerror/.test(m))
    return result('Proxy engine could not load', 'Check browser support and the deployed runtime files. Reload normally after updating the app.', 'ENGINE');
  if (/failed to load .*scramjet|loader global missing|failed to fetch dynamically imported module|module script|mime type|unexpected token/.test(m))
    return result('Proxy runtime file failed', 'A runtime file may be missing or served as the wrong type. Check the deployment base path and reload the app.', 'RUNTIME');
  if (/integrity|digest|sri mismatch/.test(m))
    return result('Website script verification failed', 'Rewritten website scripts may fail integrity checks. Try the original website in a new tab.', 'INTEGRITY');
  if (/captcha|turnstile|verify you are human|access denied|unusual traffic/.test(m))
    return result('Website security check', 'The website reported a security check. A proxy cannot guarantee login or challenge compatibility; try the original site in a new tab.', 'SITE_SECURITY');
  if (/tls|handshake|certificate/.test(m))
    return result('Secure connection failed', 'The relay could not establish a secure connection to the website. Try another relay or open the original site.', 'TLS');
  if (/headers is not iterable|no bare clients|there are no bare|bare-mux|baremux|transport/.test(m))
    return result('Proxy connection interrupted', 'The browser may have restarted the proxy connection. Retry first; use Repair Cache if it keeps failing.', 'TRANSPORT');
  if (/websocket|wisp|close received after close/.test(m))
    return result('Relay connection failed', 'Try a different relay. Browser or network rules may block relay connections; retrying cannot override those rules.', 'RELAY');
  if (/timeout|timed out/.test(m)) return result('Request timed out', 'The request took too long. Retry, switch relay, or open the original website in a new tab.', 'TIMEOUT');
  if (/connection_reset|connection reset/.test(m)) return result('Connection reset', 'The website or relay closed the connection. Retry or switch relay.', 'RESET');
  if (/name_not_resolved|dns/.test(m)) return result('DNS failure', 'Could not resolve the hostname. Check the address or try another relay.', 'DNS');
  if (/x-frame-options|frame-ancestors|refused.*frame|embedding/.test(m)) return result('Embedding blocked', 'The website refuses to be embedded. Try opening the original site in a new tab.', 'FRAME');
  if (/failed to fetch|network|offline/.test(m)) return result('Network error', 'Check your connection and try another relay. The network may restrict proxy traffic.', 'NETWORK');
  if (/error loading|http 5\d\d|returned no response/.test(m)) return result('Website failed to load', 'The proxy received a website or relay failure. Read the error below, then retry or switch relay.', 'UPSTREAM');
  return result('Proxy request failed', 'Read the error below to identify the failure. Retry, or open this app in a dedicated tab.', 'UNKNOWN');
}

/** Preserve the worker's detailed message, not only its heading. */
export function proxyDocumentError(doc: Document): string | null {
  const text = (doc.body?.innerText || doc.body?.textContent || '').slice(0, 12000);
  const title = doc.title.toLowerCase();
  const knownError = title === 'proxy error' || title.includes('scramjet error') ||
    (/uh oh!/i.test(text) && /updating scramjet|wisp|verify the server|administrator/i.test(text));
  if (!knownError) return null;
  return [doc.querySelector('h1')?.textContent, doc.querySelector('pre')?.textContent || text]
    .filter(Boolean).join('\n').slice(0, 12000) || 'Scramjet returned an error page without details';
}

export function dedicatedProxyUrl(target: string, origin: string, base: string): string {
  const url = new URL(base, origin);
  const site = new URL(target);
  if (!['http:', 'https:'].includes(site.protocol)) throw new Error('Only HTTP and HTTPS websites are supported');
  url.searchParams.set('proxyTarget', site.href);
  return url.href;
}
