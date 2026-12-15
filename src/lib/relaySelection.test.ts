import { describe, it, expect, vi, afterEach } from 'vitest';
import { RelaySelector } from './relaySelection';
import { loadSettings, saveSettings } from './settings';

afterEach(() => { vi.useRealTimers(); localStorage.clear(); });
describe('automatic relay selection', () => {
  it('starts with a healthy relay without waiting for an offline relay', async () => {
    const selector = new RelaySelector(url => url === 'offline' ? new Promise(() => {}) : Promise.resolve({ ok: true, message: 'OK', pingMs: 50 }));
    expect((await selector.choose(['offline', 'fast'])).url).toBe('fast');
  });
  it('reuses healthy results without another connection test', async () => {
    const probe = vi.fn(async () => ({ ok: true, message: 'OK', pingMs: 50 }));
    const selector = new RelaySelector(probe);
    await selector.choose(['fast']);
    await selector.choose(['fast']);
    expect(probe).toHaveBeenCalledTimes(1);
  });
  it('uses the lowest measured latency from the cached pool', async () => {
    const selector = new RelaySelector(async url => ({ ok: true, message: 'OK', pingMs: url === 'fast' ? 10 : 200 }));
    await selector.choose(['slow', 'fast']);
    expect((await selector.choose(['slow', 'fast'])).url).toBe('fast');
  });
  it('selects the next healthy relay when a site fails on the current one', async () => {
    const selector = new RelaySelector(async url => ({ ok: true, message: 'OK', pingMs: url === 'fast' ? 10 : 80 }));
    await selector.choose(['fast', 'backup']);
    expect((await selector.choose(['fast', 'backup'], ['fast'])).url).toBe('backup');
  });
  it('retests after cached results expire', async () => {
    vi.useFakeTimers();
    const probe = vi.fn(async () => ({ ok: true, message: 'OK', pingMs: 50 }));
    const selector = new RelaySelector(probe, 1000);
    await selector.choose(['fast']);
    vi.advanceTimersByTime(1001);
    await selector.choose(['fast']);
    expect(probe).toHaveBeenCalledTimes(2);
  });
  it('reports failure when no relay is healthy', async () => {
    const selector = new RelaySelector(async () => ({ ok: false, message: 'offline' }));
    expect((await selector.choose(['offline'])).ok).toBe(false);
  });
  it('defaults to automatic relays and keeps proxy-only optional', () => {
    expect(loadSettings().autoWisp).toBe(true);
    expect(loadSettings().proxyOnly).toBe(false);
  });
  it('turning proxy-only off preserves wallpaper and animation preferences', () => {
    const normal = { ...loadSettings(), backgroundImage: '/wallpaper.gif', uiAnimations: true };
    saveSettings({ ...normal, proxyOnly: true });
    saveSettings({ ...loadSettings(), proxyOnly: false });
    expect(loadSettings().backgroundImage).toBe('/wallpaper.gif');
    expect(loadSettings().uiAnimations).toBe(true);
  });
});