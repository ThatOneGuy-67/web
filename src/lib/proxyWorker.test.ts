// Exercise the worker handler with isolated runtime stubs, without network access.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, it, expect, vi } from 'vitest';

function worker() {
  const proxyFetch = vi.fn(async () => new Response('self.WASM = "encoded";', { headers: { 'content-type': 'text/javascript' } }));
  const networkFetch = vi.fn(async () => new Response(new Uint8Array([0, 97, 115, 109])));
  const context = {
    console, URL, Response, fetch: networkFetch,
    importScripts: () => {},
    self: { addEventListener: () => {} },
    $scramjetLoadWorker: () => ({ ScramjetServiceWorker: class {
      config = {};
      loadConfig = async () => {};
      route = () => false;
      fetch = proxyFetch;
    } }),
  };
  runInNewContext(readFileSync(`${process.cwd()}/public/sw.js`, 'utf8'), context);
  return { context, proxyFetch, networkFetch };
}

describe('WASM loader routing', () => {
  it('sends injected WASM script requests through the runtime wrapper under a Pages base', async () => {
    const { context, proxyFetch, networkFetch } = worker();
    Object.assign(context, { event: { request: { url: 'https://fork.example/web/scramjet/scramjet.wasm.wasm', destination: 'script' } } });
    const response = await runInNewContext('handleRequest(event)', context);
    expect(await response.text()).toContain('self.WASM');
    expect(proxyFetch).toHaveBeenCalledTimes(1);
    expect(networkFetch).not.toHaveBeenCalled();
  });
  it('keeps ordinary WASM downloads as raw bytes', async () => {
    const { context, proxyFetch, networkFetch } = worker();
    Object.assign(context, { event: { request: { url: 'https://fork.example/web/scramjet/scramjet.wasm.wasm', destination: '' } } });
    const response = await runInNewContext('handleRequest(event)', context);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([0, 97, 115, 109]));
    expect(networkFetch).toHaveBeenCalledTimes(1);
    expect(proxyFetch).not.toHaveBeenCalled();
  });
});
