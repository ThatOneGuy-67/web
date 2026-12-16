# Roadmap
- [ ] Fix preview not loading
- [ ] Search/proxy reliability + open externally
- [ ] Cloak/about:blank fixes
- [ ] Chat moderation (offline ban/mute lists)
- [ ] Owner username protection

## Current request
- [x] Automatic, cached relay selection and prewarming
- [x] Reversible proxy-only performance setting
- [x] Tests and preview verification (automatic defaults, persistence, real example.com load, normal Home restored)

## Proxy diagnostics and recovery
- [x] Distinguish worker permission, runtime, storage, transport, relay, TLS and upstream errors
- [x] Preserve detailed worker errors and offer dedicated-tab, direct-tab and about:blank recovery
- [x] Run regression tests and exercise permission-denied recovery in the preview
