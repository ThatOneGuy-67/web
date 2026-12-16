import { describe, it, expect } from 'vitest';
import { classifyError, proxyDocumentError, dedicatedProxyUrl } from './proxyErrors';

describe('proxy diagnostics and recovery', () => {
  it('identifies the reported Service Worker permission denial before generic network errors', () => {
    expect(classifyError('Failed to register a ServiceWorker: The user denied permission to use Service Worker.').tag).toBe('WORKER_BLOCKED');
  });
  it.each([
    ['WebSocket connection failed: Close received after close', 'RELAY'],
    ['hyper client tls handshake eof', 'TLS'],
    ['NotFoundError: IndexedDB object store missing', 'STORAGE'],
    ['WebAssembly CompileError', 'ENGINE'],
    ['There are no bare clients', 'TRANSPORT'],
    ['Failed to find a valid digest in the integrity attribute', 'INTEGRITY'],
    ['Verify you are human: Turnstile', 'SITE_SECURITY'],
    ['Service worker installed but did not take control', 'WORKER'],
    ['Timed out after 25s while loading the page', 'TIMEOUT'],
    ['HTTP 500: There was an error loading tiktok.com', 'UPSTREAM'],
  ])('classifies %s as %s', (message, tag) => expect(classifyError(message).tag).toBe(tag));
  it('does not claim every unknown failure is an engine startup failure', () => {
    expect(classifyError('unrecognized problem').title).toBe('Proxy request failed');
  });
  it('preserves the full worker detail and internal error', () => {
    const doc = new DOMParser().parseFromString('<title>Proxy error</title><h1>There was an error loading TikTok</h1><pre>HTTP 500\nLast internal error: tls handshake eof</pre>', 'text/html');
    expect(proxyDocumentError(doc)).toContain('Last internal error: tls handshake eof');
    expect(classifyError(proxyDocumentError(doc)!).tag).toBe('TLS');
  });
  it('does not mistake a normal website mentioning a captcha for a proxy error', () => {
    const doc = new DOMParser().parseFromString('<title>Example</title><p>Learn about captcha</p>', 'text/html');
    expect(proxyDocumentError(doc)).toBeNull();
  });
  it('retains a GitHub Pages base path and the complete requested website', () => {
    const url = new URL(dedicatedProxyUrl('https://example.com/path?a=1', 'https://fork.example', '/web/'));
    expect(url.pathname).toBe('/web/');
    expect(url.searchParams.get('proxyTarget')).toBe('https://example.com/path?a=1');
  });
  it('rejects script URLs in dedicated-tab recovery', () => {
    expect(() => dedicatedProxyUrl('javascript:alert(1)', 'https://fork.example', '/')).toThrow();
  });
});
