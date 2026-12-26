# Zero-Trace Print-Shop & Campus P2P File Drop

![Version 1.2.0](https://img.shields.io/badge/Release-v1.2.0-0f172a)
![License: MIT](https://img.shields.io/badge/License-MIT-emerald)
![Node.js 22](https://img.shields.io/badge/Node.js-22_LTS-339933?logo=node.js&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=0f172a)
![WebRTC](https://img.shields.io/badge/WebRTC-DataChannel-0f172a)
![Storage](https://img.shields.io/badge/Persistence-RAM_Only-059669)
![Docker](https://img.shields.io/badge/Docker-Compose_Ready-2496ED?logo=docker&logoColor=white)
![CI](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?logo=githubactions&logoColor=white)

A privacy-first peer-to-peer file drop for print shops and campus kiosks. Customers scan a QR code or enter a 6-character code to send documents **directly from phone to shop PC** over an encrypted WebRTC `RTCDataChannel` — **no login, no cloud uploads, no database, and no files left in `Downloads/`.**

> Documentation: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (Mermaid diagrams, threat model, and module guide) · [docs/PRODUCT_LAUNCH.md](docs/PRODUCT_LAUNCH.md) (`v1.1.0` release notes, launch draft, `#room=` rationale & Docker Hub snippet) · [docs/INTERVIEW_PREP.md](docs/INTERVIEW_PREP.md) (elevator pitch, demo script, Q&A, resume bullets) · [SECURITY.md](SECURITY.md) (vulnerability reporting & guarantees) · [CHANGELOG.md](CHANGELOG.md) (release history) · [LICENSE](LICENSE) (MIT) · [docs/screenshots/README.md](docs/screenshots/README.md) (screenshot capture guide).

## Highlights

- **Zero-Trace Signaling (`server/`)**: Lightweight Node.js `http` + `ws` server with in-memory rooms, 6-character unambiguous codes, strict 2-peer cap, TTL auto-expiry, 30s `ping`/`pong` heartbeat, configurable `ALLOWED_ORIGINS`, sliding-window rate limits, `MAX_PAYLOAD_BYTES` guard, and aggregate-only `GET /healthz` (`{ status, uptimeSec, activeRooms }`). No room codes, filenames, SDP payloads, or IPs are logged.
- **Native WebRTC File Engine (`client/`)**: Direct `RTCPeerConnection` + ordered `RTCDataChannel` with glare-free offer/answer roles, trickle-ICE buffering, `16 KiB` chunks with `bufferedamountlow` backpressure, `100 MiB` RAM cap, live progress/speed/ETA, cancel/abort handling, and end-to-end Web Crypto **SHA-256** verification.
- **Privacy-Safe QR Deep-Linking & Kiosk Auto-Wipe**: Room QR codes encode `<origin>/#room=<CODE>` hash fragments (never sent in HTTP requests, server logs, or `Referer` headers) and scrub the hash on mount via `history.replaceState` after pre-filling the **Send** tab. The **Receive** tab includes a default-ON 10-minute idle auto-wipe toggle that revokes all `ObjectURL`s after inactivity.
- **Zero Persistent Browser Storage**: Received files stay strictly as React RAM `Blob`s — no `localStorage`, `sessionStorage`, `IndexedDB`, caching Service Worker, or automatic disk downloads (enforced by automated tests and CI).
- **Print-Only CSS Sandbox**: Isolated body-portal `@media print` sheet with Portrait/Landscape, **B&W Photocopy** filter, Fit/Actual Size, editable **Purpose Watermark** (`For verification only — DD/MM/YYYY`), and default-ON `afterprint` auto-wipe.
- **A4 ID-Card Sheet Composer**: True physical **ID-1 (`85.6 × 53.98 mm`)** Front & Back layout on **A4 (`210 × 297 mm`)** with dashed cut guides, Stacked/Side-by-Side modes, clamped readability scaling (`1.0×`–`1.4×`), Rotate 90°, Swap, Grayscale, Purpose Watermark, and RAM-only local file testing.
- **NAT Diagnostics & Recovery**: Live `pc.getStats()` badge shows `host` (**Same LAN**), `srflx` (**STUN Direct**), or `relay` (**TURN Relay**). When ICE disconnects or fails, the UI offers **Retry / Create New Room** with guidance for optional `coturn` TURN deployment.
- **Production-Like Packaging & CI**: Multi-stage Dockerfiles (`node:22-alpine` → `nginx:alpine`), strict Nginx CSP/security headers with `/ws` & `/healthz` proxying (access logs disabled), root `docker-compose.yml`, and GitHub Actions CI.

## Quick Start with Docker Compose

Run the full Nginx + signaling stack locally at `http://localhost:8080`:

```bash
docker compose up --build
```

Verify health:

```bash
curl http://localhost:8080/healthz
# {"status":"ok","uptimeSec":5,"activeRooms":0}
```

Open two browser tabs at `http://localhost:8080`:
1. Tab 1 (**Receive (Shop PC)**) → click **Create Room**.
2. Tab 2 (**Send (Phone)**) → paste the join URL (or enter the 6-char code) and click **Join Room**.
3. Send an image or PDF, verify **SHA-256 Verified**, test **Preview** / **Print-Only** / **ID Card Sheet (A4)**, and wipe from memory.

To stop and remove containers:

```bash
docker compose down
```

### Optional TURN Relay (Symmetric NATs / Strict Campus Wi-Fi)

1. On a public Linux host, copy and edit `deploy/turnserver.conf.example` → `deploy/turnserver.conf` (never commit real secrets).
2. Open UDP `3478` and relay range `49152-65535/udp` (plus TCP `5349` for optional `turns://`).
3. Start `coturn`:
   ```bash
   docker compose -f deploy/docker-compose.turn.yml up -d
   ```
4. Pass `VITE_TURN_URL`, `VITE_TURN_USERNAME`, and `VITE_TURN_CREDENTIAL` as build args to `services.web.build.args` in `docker-compose.yml` (or set them in `client/.env` during local dev). All three must be non-empty to enable TURN.

## Cloud Deployment (Render + Vercel)

1. **Signaling Server on Render (`render.yaml`)**:
   - Connect the repository as a Render Blueprint; it deploys `server/` as a Node Web Service (`rootDir: server`, `buildCommand: npm ci`, `startCommand: npm start`, `healthCheckPath: /healthz`).
   - Set `ALLOWED_ORIGINS` in the Render dashboard to your exact deployed frontend origin(s), e.g. `https://your-app.vercel.app` (no trailing slash).
   - Default non-secret env vars (`NODE_ENV=production`, `ROOM_TTL_MS`, `MAX_PAYLOAD_BYTES`, `MAX_MESSAGES_PER_MIN`) match `server/src/index.js`.
2. **Frontend on Vercel (`client/vercel.json`)**:
   - Import the repo with Root Directory set to `client`. `client/vercel.json` configures SPA rewrites to `/index.html` and mirrors the security/privacy headers and CSP from `client/nginx.conf`.
   - Set `VITE_SIGNALING_URL` to your deployed `wss://` Render URL (e.g. `wss://zero-trace-print-drop-signaling.onrender.com`), then redeploy so Vite bakes it into the static bundle.
3. **Post-Deploy Verification (`server/scripts/verify_live.mjs`)**:
   - After both services are live, verify `GET /healthz` (aggregate-only fields), WebSocket handshake with your frontend origin, room pairing, and bidirectional SDP/ICE relay (45s cold-start timeout):
   ```bash
   cd ~/Projects/zero-trace-print-drop/server
   node scripts/verify_live.mjs --api https://<your-signaling-host> --origin https://<your-frontend-host>
   ```
   - Optionally pass `--ws wss://<your-signaling-host>/custom-path` if your WebSocket path differs from `/ws`.
4. **Important Operational Notes**:
   - Free-tier cloud web services typically sleep/cold-start after inactivity, so the first WebSocket handshake may pause briefly while the signaling instance wakes.
   - Strict symmetric NATs or campus Wi-Fi with client isolation may still require configuring a TURN relay (`deploy/turnserver.conf.example`) via `VITE_TURN_URL`, `VITE_TURN_USERNAME`, and `VITE_TURN_CREDENTIAL`.

## Local Development (WSL Ubuntu)

### 1. Signaling Server

```bash
cd ~/Projects/zero-trace-print-drop/server
cp .env.example .env   # optional
npm ci
npm start
```

### 2. Frontend

In a second terminal:

```bash
cd ~/Projects/zero-trace-print-drop/client
cp .env.example .env   # optional; Vite also proxies /ws -> localhost:8080
npm ci
npm run dev
```

Visit `http://localhost:5173`. Note that Web Crypto (`crypto.subtle`) requires `localhost` or HTTPS.

## Testing & Verification

```bash
# Server integration tests (healthz, pairing, ROOM_FULL, SDP/ICE relay, cleanup, origins, payload limit)
cd ~/Projects/zero-trace-print-drop/server && node --test tests/*.test.mjs

# End-to-end signaling smoke check (spawns server on ephemeral port with ALLOWED_ORIGINS)
cd ~/Projects/zero-trace-print-drop/server && node scripts/smoke_check.mjs

# Signaling concurrency & zero-leak benchmark (25 pairs / 50 WS clients)
cd ~/Projects/zero-trace-print-drop/server && node scripts/bench_signaling.mjs

# Client unit tests & zero-storage audit
cd ~/Projects/zero-trace-print-drop/client && node --test tests/*.test.mjs

# Client production build & built-bundle privacy/size audit
cd ~/Projects/zero-trace-print-drop/client && npm run build && npm run audit
```

## Measured Performance & Bundle Audit (`v1.2.0`)

Actual outputs measured locally in WSL Ubuntu (Node.js 22):

### Signaling Benchmark (`server/scripts/bench_signaling.mjs`)

25 concurrent room pairs (50 WebSocket clients), 75 SDP/ICE relays, total runtime **112.78 ms**:

| Metric | Value |
| --- | --- |
| Concurrent pairs / sockets | 25 pairs / 50 WS clients |
| Active rooms at peak | 25 |
| Create room latency (p50 / p95) | 5.23 ms / 8.91 ms |
| Join room latency (p50 / p95) | 2.89 ms / 3.74 ms |
| SDP/ICE relay latency (p50 / p95) | 3.45 ms / 4.60 ms |
| Active rooms after disconnect | 0 (verified 0) |
| Server RSS (boot / peak / post) | 66.41 MiB / 67.91 MiB / 68.29 MiB |
| Server RSS delta (peak / post) | +1.50 MiB / +1.88 MiB |

### Built-Bundle Privacy & Size Audit (`client/scripts/audit_bundle.mjs`)

Sizes reported as `bytes / 1024` (binary KiB; gzip via `zlib.gzipSync`):

| Asset | Raw | Gzip |
| --- | ---: | ---: |
| `assets/index-D4ZoZMyb.js` | 343.72 kB | 100.14 kB |
| `assets/index-DKKWlV2O.css` | 32.62 kB | 6.75 kB |
| `index.html` | 1.16 kB | 0.61 kB |
| **Total (JS/CSS/HTML)** | **377.50 kB** | **107.50 kB** |

- Zero external `http(s)` `<script>` or `<link>` CDN tags in `dist/index.html`.
- Zero `localStorage`/`sessionStorage`/`indexedDB` API calls in `client/src/` (informational scan notes the literal UI copy string `localStorage` in `dist/assets/index-D4ZoZMyb.js`).

## Environment Variables

### Server (`server/.env.example`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP & WebSocket listen port |
| `ALLOWED_ORIGINS` | *(unset = permissive in dev)* | Comma-separated allowed browser `Origin` list (strictly enforced when set) |
| `ROOM_TTL_MS` | `600000` | Room auto-expiry lifetime in ms (10 min) |
| `MAX_PAYLOAD_BYTES` | `65536` | Maximum WebSocket signaling frame size in bytes (64 KiB) |
| `MAX_MESSAGES_PER_MIN` | `120` | Sliding-window per-socket message rate limit |

### Client (`client/.env.example`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_SIGNALING_URL` | *(empty = same-origin `ws(s)://<host>/ws`)* | Explicit WebSocket signaling URL |
| `VITE_TURN_URL` | *(optional)* | Comma-separated `turn:` / `turns:` URL(s) |
| `VITE_TURN_USERNAME` | *(optional)* | TURN username |
| `VITE_TURN_CREDENTIAL` | *(optional)* | TURN password/credential |

## Repository Structure

```text
zero-trace-print-drop/
├── .github/workflows/ci.yml   # Node 22 CI: tests, build, zero-trace hygiene
├── docs/
│   ├── ARCHITECTURE.md        # Mermaid diagrams, threat model, deployment notes
│   ├── INTERVIEW_PREP.md      # Elevator pitch, 60s demo script, 10 Q&As, resume bullets
│   ├── PRODUCT_LAUNCH.md      # v1.1.0 release notes, launch draft & Docker Hub snippet
│   └── screenshots/README.md  # Manual screenshot guide & README snippet
├── deploy/                    # Optional self-hosted coturn TURN reference
├── server/                    # Node.js HTTP + WebSocket signaling server
│   ├── scripts/
│   │   ├── bench_signaling.mjs
│   │   ├── smoke_check.mjs
│   │   └── verify_live.mjs
│   ├── src/index.js
│   ├── tests/signaling.test.mjs
│   ├── Dockerfile
│   └── .env.example
├── client/                    # React 19 + Vite + Tailwind CSS v4 frontend
│   ├── public/favicon.svg     # Minimalist inline SVG favicon
│   ├── scripts/
│   │   └── audit_bundle.mjs   # Built-bundle size, CDN & privacy audit
│   ├── src/
│   │   ├── components/        # Workspace, ErrorBoundary, Preview, Print Sandbox, ID-Card Composer
│   │   ├── hooks/             # useSignaling.js, useWebRTC.js
│   │   └── utils/             # transferProtocol.js, printComposer.js, roomHash.js
│   ├── tests/                 # Protocol, print math, roomHash & zero-trace storage tests
│   ├── Dockerfile
│   ├── nginx.conf
│   ├── vercel.json
│   └── .env.example
├── CHANGELOG.md               # Release notes and milestone history
├── LICENSE                    # MIT License
├── SECURITY.md                # Security policy, guarantees & honest limitations
├── docker-compose.yml         # Local production-like Nginx + signaling stack
├── render.yaml                # Render Blueprint for Node signaling server
└── README.md
```

## Honest Limitations

- **OS print spoolers & cameras**: Once handed to `window.print()`, OS spoolers/printers control retention, and screen captures or phone photos cannot be blocked by the browser.
- **`afterprint` behavior**: Browsers fire `afterprint` even when the print dialog is cancelled.
- **Strict NATs**: STUN-only connections may fail behind symmetric NATs or campus firewalls unless a TURN relay is configured.
- **Embedded PDF viewers**: Printing inside embedded PDF frames varies by browser; use the viewer's Print button and then **Done — Wipe from Memory**.

## Suggested GitHub About & Topics

- **About**: Zero-trace peer-to-peer file drop for print shops & campus kiosks — QR pairing, native WebRTC DataChannel, SHA-256 verification, RAM-only Print-Only sandbox & A4 ID-card composer. No uploads, no DB.
- **Topics**: `webrtc` `datachannel` `p2p` `privacy` `zero-trace` `websocket` `react` `nodejs` `docker` `nginx` `sha256` `campus-tools`
