# Changelog

All notable changes to Zero-Trace Print-Shop & Campus P2P File Drop are documented in this file.

## [1.2.0] - 2026-12-26

### Added
- Signaling concurrency & zero-leak benchmark (`server/scripts/bench_signaling.mjs`) using Node stdlib + `ws` (25 concurrent room pairs / 50 WS clients, 75 SDP/ICE relays, p50/p95 latencies, `/proc/<pid>/status` RSS sampling, and `activeRooms === 0` verification with 30s safety timeout).
- Built-bundle privacy & size audit (`client/scripts/audit_bundle.mjs`) using Node stdlib (`fs`, `path`, `zlib`), wired as `npm run audit` in `client/package.json` and executed after `npm run build` in `.github/workflows/ci.yml`.
- React `ErrorBoundary` (`client/src/components/ErrorBoundary.jsx`) wrapping the main workspace in `App.jsx` with a **"Reset & Wipe Memory"** recovery action.
- Compact `aria-live="polite"` status announcements in `TransferWorkspace.jsx` for peer DataChannel connection, file SHA-256 verification/mismatch, manual wipe, and idle auto-wipe events.

### Changed
- Improved unexpected WebSocket disconnect handling in `useSignaling.js` (`CONNECTION_LOST` error state with `disconnected` status when a room socket drops unexpectedly) and added inline **Reconnect** / **Create New Room** recovery actions in `App.jsx`.
- Added mount/unmount focus restoration (`previousFocusRef`) on `FilePreviewModal`, `PrintSandboxModal`, and `IdCardComposer`.
- Bumped `server/package.json` and `client/package.json` (and matching `package-lock.json` files) to `1.2.0` and documented measured benchmark and bundle audit results in `README.md`.

## [1.1.0] - 2026-12-25

### Added
- Privacy-safe QR deep-linking helper (`client/src/utils/roomHash.js`) exporting `normalizeRoomCode`, `buildRoomShareUrl`, `parseRoomFromHash`, and `formatCountdown`, plus unit tests (`client/tests/roomHash.test.mjs`).
- Kiosk **Auto-wipe idle RAM files (10 min)** toggle (default ON) in the Receive tab with a subtle `MM:SS` countdown shown only when un-wiped files exist in memory, timer reset on file arrival/preview/print, automatic `ObjectURL` revocation on expiry, and a `"Memory auto-wiped after inactivity"` status note.
- Product launch kit (`docs/PRODUCT_LAUNCH.md`) with `v1.1.0` release notes, honest launch post draft, Service Worker / `#room=` rationale, and optional Docker Hub publish snippet.

### Changed
- Switched QR share URLs from `?room=<CODE>` to URL hash fragments (`#room=<CODE>`). On mount, `App.jsx` parses `#room=`, switches to the **Send** tab, pre-fills the room code with a `"Room code loaded from QR — tap Join Room"` hint (no auto-send), and immediately scrubs the hash via `history.replaceState`. Query-string `?room=` values are explicitly ignored.
- Hardened `Escape` key handling across `FilePreviewModal`, `PrintSandboxModal`, and `IdCardComposer` to ignore IME composition, prevented events, and focused text inputs / `<select>` / `<textarea>` controls.
- Bumped `server/package.json` and `client/package.json` (and matching `package-lock.json` files) to `1.1.0` and updated `README.md`.

## [1.0.0] - 2026-12-24

### Added
- Root release and trust documents: `LICENSE` (MIT), `SECURITY.md`, and `CHANGELOG.md`.
- Minimalist inline SVG favicon (`client/public/favicon.svg`) with zero external requests.
- Browser metadata and Open Graph tags in `client/index.html` (`description`, `theme-color`, `icon`, `og:title`, `og:description`, `og:type`).
- Live deployment verification script (`server/scripts/verify_live.mjs`) using Node stdlib and `ws`, supporting `--api`, optional `--ws`, optional `--origin`, and a 45s timeout for sleeping free-tier cold starts.

### Changed
- Bumped `server/package.json` and `client/package.json` (and matching `package-lock.json` files) to `1.0.0`.
- Finalized `README.md` with links to trust/release docs, architecture and interview guides, and the post-deploy verification CLI command.

### Verified
- Confirmed CSP rules in `client/nginx.conf` and `client/vercel.json` allow the local SVG favicon and Vite assets without relaxing privacy headers.

## Milestones (Pre-1.0.0)

### Day 5 — Deploy Configs, Smoke Checks & Interview Prep (`bfca872`, 2026-12-23)
- Added Render Blueprint (`render.yaml`) for the Node.js WebSocket signaling server.
- Added Vercel SPA routing and mirrored CSP/security headers in `client/vercel.json`.
- Added automated signaling smoke check (`server/scripts/smoke_check.mjs`).
- Added `docs/INTERVIEW_PREP.md` and `docs/screenshots/README.md`.
- Minor UI refinements in `client/src/App.jsx` and `client/src/components/TransferWorkspace.jsx`.

### Day 4 — Docker Compose, Nginx CSP, Server Hardening & CI (`1c56639`, 2026-12-22)
- Added multi-stage Dockerfiles for `server/` and `client/`, root `docker-compose.yml`, and `.dockerignore` files.
- Configured `client/nginx.conf` with strict CSP/privacy headers and `access_log off` proxies for `/ws` and `/healthz`.
- Hardened `server/src/index.js` and added integration tests in `server/tests/signaling.test.mjs`.
- Added GitHub Actions CI workflow (`.github/workflows/ci.yml`) covering tests, build, and zero-trace hygiene checks.
- Added `docs/ARCHITECTURE.md` and client zero-trace storage tests (`client/tests/zeroTrace.test.mjs`).

### Day 3 — Print-Only Sandbox, A4 ID-Card Composer & TURN Diagnostics (`e064e77`, 2026-12-21)
- Added isolated `PrintSandboxModal.jsx` with Portrait/Landscape, B&W Photocopy filter, Fit/Actual Size, editable Purpose Watermark, and default-ON `afterprint` auto-wipe.
- Added `IdCardComposer.jsx` and `printComposer.js` for physical ID-1 (`85.6 × 53.98 mm`) front/back layout on A4 (`210 × 297 mm`) with cut guides, rotation, swap, grayscale, and unit tests (`client/tests/printComposer.test.mjs`).
- Added live WebRTC `getStats()` NAT diagnostics badge and optional self-hosted `coturn` configuration under `deploy/`.

### Day 2 — Native WebRTC DataChannel & SHA-256 Verification (`e32035e`, 2026-12-20)
- Added native `RTCPeerConnection` + ordered `RTCDataChannel` engine (`client/src/hooks/useWebRTC.js`, `client/src/utils/transferProtocol.js`) with `16 KiB` chunks, `bufferedamountlow` backpressure, `100 MiB` RAM cap, live progress/speed/ETA, and cancel/abort handling.
- Added end-to-end Web Crypto SHA-256 integrity verification and unit tests (`client/tests/transferProtocol.test.mjs`).
- Added `TransferWorkspace.jsx` and RAM-only `FilePreviewModal.jsx`.

### Day 1 — Signaling Server & QR Pairing UI (`d92f195`, 2026-12-19)
- Built Node.js `http` + `ws` signaling server (`server/src/index.js`) with in-memory rooms, 6-character unambiguous codes, 2-peer cap, TTL expiry, 30s heartbeat, origin checks, and rate limiting.
- Built React 19 + Vite + Tailwind CSS v4 frontend with `useSignaling.js` and QR code pairing UI.
