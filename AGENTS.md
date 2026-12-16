The legacy community chat remains in its same-origin document to preserve its existing scripts; its host supplies live theme tokens and the document uses unframed, token-based surfaces to integrate with the site.
Relay health selection lives in src/lib/relaySelection.ts; cache probes and return the first healthy connection so dead relays cannot delay navigation.
Proxy-only mode gates decorative Home content without overwriting appearance preferences, keeping the mode reversible.
Keep the Scramjet controller across relay changes; update the transport instead to avoid repeated WASM and worker startup.
Proxy failure classification and error-document extraction live in src/lib/proxyErrors.ts so diagnostics retain full worker details and distinguish permission errors from upstream failures.
Dedicated-tab proxy recovery uses a validated HTTP(S) proxyTarget query parameter under the deployment base path, preserving the requested website without automatically opening popups.
Scramjet WASM requests with script destination must pass through its worker fetch wrapper; ordinary WASM downloads stay raw, preventing binary data being executed as JavaScript.
