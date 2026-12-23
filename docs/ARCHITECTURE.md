# Architecture & Threat Model

**Zero-Trace Print-Shop & Campus P2P File Drop** pairs a customer's phone with a print-shop PC using a short-lived 6-character code or QR link, then streams files directly between browsers over an encrypted **WebRTC `RTCDataChannel`**. Files never touch a backend server, database, cloud bucket, or persistent browser storage.

## High-Level Architecture

```mermaid
flowchart LR
    subgraph Shop["Shop PC Browser (Receiver / Creator)"]
        RUI["React UI + Print-Only Sandbox"]
        RAM["React RAM Blob + ObjectURL"]
        RUI --- RAM
    end

    subgraph Phone["Customer Phone Browser (Sender / Joiner)"]
        SUI["React UI + File Picker"]
        HASH["Web Crypto SHA-256"]
        SUI --- HASH
    end

    subgraph Edge["Docker Compose / Production Edge"]
        NGINX["Nginx Reverse Proxy (:8080)"]
        SIG["Node.js Signaling Server (:8080 internal)<br/>In-Memory Rooms · TTL · Heartbeat · Rate Guard"]
        NGINX -->|"/ws (Upgrade)"| SIG
        NGINX -->|"/healthz (aggregate)"| SIG
    end

    subgraph NAT["NAT Traversal"]
        STUN["Public STUN<br/>(host / srflx)"]
        TURN["Optional Self-Hosted coturn<br/>(relay for symmetric NATs)"]
    end

    Phone -->|"HTTPS / Static Assets"| NGINX
    Shop -->|"HTTPS / Static Assets"| NGINX
    Phone <-->|"WebSocket SDP & ICE only"| NGINX
    Shop <-->|"WebSocket SDP & ICE only"| NGINX
    Phone -.->|"Candidate discovery"| STUN
    Shop -.->|"Candidate discovery"| STUN
    Phone -.->|"Fallback relay (optional)"| TURN
    Shop -.->|"Fallback relay (optional)"| TURN
    Phone <==>|"Direct DTLS/SRTP RTCDataChannel<br/>16 KiB Chunks + SHA-256"| Shop
```

## End-to-End Transfer & Wipe Sequence

```mermaid
sequenceDiagram
    autonumber
    participant S as Sender Browser (Phone)
    participant W as Signaling Server (RAM Only)
    participant R as Receiver Browser (Shop PC)

    R->>W: create-room
    W-->>R: room-created { roomCode, expiresAt }
    Note over R: Renders 6-char code & QR (?room=CODE)

    S->>W: join-room { roomCode }
    W-->>S: room-joined { roomCode, peerCount: 2 }
    W-->>R: peer-joined { peerCount: 2 }

    Note over S,R: Glare-free roles: Joiner creates DataChannel & Offer
    S->>W: signal { kind: "offer", sdp }
    W-->>R: signal { kind: "offer", sdp }
    R->>W: signal { kind: "answer", sdp }
    W-->>S: signal { kind: "answer", sdp }
    S->>W: signal { kind: "ice", candidate }
    W-->>R: signal { kind: "ice", candidate }
    R->>W: signal { kind: "ice", candidate }
    W-->>S: signal { kind: "ice", candidate }

    Note over S,R: Direct DTLS/SRTP RTCDataChannel ("file-drop") opens
    S->>S: Read file in RAM & compute Web Crypto SHA-256
    S->>R: file-meta { transferId, name, size, mimeType, totalChunks, sha256 }
    loop Every 16 KiB chunk (bufferedamountlow backpressure)
        S->>R: Binary ArrayBuffer chunk
    end
    S->>R: file-complete { transferId, sha256 }

    R->>R: Reassemble Blob in RAM & recompute SHA-256
    R->>S: file-ack { transferId, verified, computedSha256 }

    R->>R: Preview via ObjectURL or Print-Only CSS Sandbox
    Note over R: Manual Wipe / Clear Sheet / afterprint fires
    R->>R: URL.revokeObjectURL() & drop Blob reference from React state
```

## Design Guarantees

- **Zero server file handling**: The signaling server relays only JSON room-lifecycle events and opaque SDP/ICE payloads (`maxPayload: 64 KiB` by default). It never receives file bytes, filenames, MIME types, or SHA-256 digests.
- **Zero persistent storage**: Neither server nor client uses a database, Redis, filesystem uploads, cookies, `localStorage`, `sessionStorage`, or `IndexedDB`.
- **No metadata logging**: Server logs contain only lifecycle startup/shutdown messages and socket error strings — never room codes, filenames, SDP payloads, or client IPs. Nginx disables access logs on `/ws` and `/healthz`.
- **Aggregate-only health check**: `GET /healthz` returns strictly `{ status, uptimeSec, activeRooms }`.
- **Glare-free WebRTC handshake**: The joiner (**Send**) always creates the `RTCDataChannel` and SDP offer; the creator (**Receive**) always answers and queues early trickle-ICE candidates until `remoteDescription` is set.
- **Integrity verification**: Sender and receiver both compute `SHA-256` via Web Crypto (`crypto.subtle`) and exchange a `file-ack` verdict before displaying **Verified**.

## Threat Model & Honest Limitations

| Threat / Scenario | Protected? | Notes & Mitigation |
| --- | --- | --- |
| Files left in shop PC `Downloads/` folder | **Yes** | Received files stay strictly in React RAM as `Blob`s with no auto-download button. |
| Server operator inspecting transferred files | **Yes** | Files travel peer-to-peer over DTLS-encrypted `RTCDataChannel`; server only relays SDP/ICE. |
| Passive network eavesdropping on Wi-Fi | **Yes** | WebRTC mandates DTLS encryption for `RTCDataChannel` payloads; deploy behind TLS (`https://` / `wss://`) for signaling privacy. |
| Silent corruption or truncation in transit | **Yes** | End-to-end Web Crypto `SHA-256` hash check with strict byte-size and chunk-count validation. |
| Persistent browser storage leakage | **Yes** | Zero `localStorage`, `sessionStorage`, or `IndexedDB` calls (enforced by automated test and CI grep). |
| Room hijacking by a 3rd party | **Partial** | Rooms cap strictly at 2 peers (`ROOM_FULL`), use 6-char unambiguous crypto-random codes, and auto-expire (`ROOM_TTL_MS`). |
| OS print spoolers & printer memory | **No** | Once sent to `window.print()`, the OS spooler and printer firmware control caching/retention. |
| Screenshots, screen recorders, or phone cameras | **No** | Any visible document can be photographed or screen-captured; purpose watermarks deter misuse but do not prevent capture. |
| `afterprint` firing when print is cancelled | **No** | Browsers do not distinguish "printed" from "cancelled" in `afterprint`, so auto-wipe triggers when the dialog closes either way. |
| Symmetric NATs / strict campus Wi-Fi | **No (STUN-only)** | Direct `host`/`srflx` connections may fail without a TURN relay; configure `VITE_TURN_URL` using `deploy/turnserver.conf.example`. |
| Compromised kiosk OS or malicious extensions | **No** | Browser extensions or malware on the shop PC can read DOM/RAM while a file is open. |
| Embedded PDF viewer behavior | **Partial** | PDF printing varies by browser inside `<object>`/`<iframe>`; the sandbox surfaces an explicit **Done — Wipe from Memory** button. |

## Deployment Notes

- Set `VITE_SIGNALING_URL` on the static frontend host (e.g., Vercel) to the deployed `wss://` signaling server URL (e.g., Render). When omitted, the client falls back to same-origin `ws(s)://<host>/ws` for Nginx/Docker Compose and Vite dev proxying.
- Free-tier cloud web services typically sleep or cold-start after inactivity, so the first WebSocket connection or `/healthz` probe may take several seconds to wake.
- Strict symmetric NATs or campus Wi-Fi with client isolation may still block direct STUN connections and require configuring a TURN relay (`deploy/turnserver.conf.example`) via `VITE_TURN_URL`, `VITE_TURN_USERNAME`, and `VITE_TURN_CREDENTIAL`.

## File-by-File Module Guide (Interview Prep)

### Signaling Server (`server/`)

| Path | Responsibility |
| --- | --- |
| `server/src/index.js` | Pure Node `http` + `ws` signaling server: in-memory room map, 6-char unambiguous code generator, strict 2-peer cap, TTL auto-expiry sweep, 30s `ping`/`pong` heartbeat, `ALLOWED_ORIGINS` enforcement, sliding-window rate limiter, `MAX_PAYLOAD_BYTES` guard, aggregate `GET /healthz`, and graceful `SIGINT`/`SIGTERM` shutdown. |
| `server/tests/signaling.test.mjs` | Integration tests (`node:test` + `ws`) covering `/healthz`, room create/join, 3rd-peer `ROOM_FULL` rejection, bidirectional SDP/ICE relay, disconnect cleanup, `ALLOWED_ORIGINS` blocking, and `MAX_PAYLOAD_BYTES` close code `1009`. |
| `server/Dockerfile` | Slim `node:22-alpine` image running as non-root `USER node` with `/healthz` `HEALTHCHECK`. |

### Frontend (`client/`)

| Path | Responsibility |
| --- | --- |
| `client/src/App.jsx` | Shell UI with **Receive (Shop PC)** and **Send (Phone)** tabs, QR code pairing (`?room=CODE`), room expiry countdown, Signaling & WebRTC candidate-type status pills, and reset/retry wiring. |
| `client/src/hooks/useSignaling.js` | WebSocket lifecycle hook + exported `resolveSignalingUrl()` supporting explicit `VITE_SIGNALING_URL` or same-origin `ws(s)://<host>/ws`. |
| `client/src/hooks/useWebRTC.js` | Native `RTCPeerConnection` + `RTCDataChannel` engine: deterministic offer/answer, trickle-ICE buffering, `16 KiB` chunk streaming with `bufferedamountlow` backpressure, Web Crypto `SHA-256`, `pc.getStats()` candidate diagnostics, `beforeunload` warning, and `ObjectURL` registry/revocation. |
| `client/src/utils/transferProtocol.js` | Pure protocol constants, formatting helpers (`formatBytes`, `formatSpeed`, `formatEta`, `shortHash`), file validation, strict JSON control message parsing, and SHA-256 comparison. |
| `client/src/utils/printComposer.js` | Pure A4/ID-1 physical millimeter layout math, safe margin clamping, watermark sanitization, `buildIceServers()` (STUN default + opt-in TURN), and candidate-type labels. |
| `client/src/components/TransferWorkspace.jsx` | Send/Receive workspace UI: drag-and-drop picker, live progress/ETA card, ICE failure/disconnect recovery banner (**Retry / Create New Room**), sent/received lists, and preview/print/wipe actions. |
| `client/src/components/FilePreviewModal.jsx` | RAM-only in-tab preview modal for images and PDFs with direct wipe action. |
| `client/src/components/PrintSandboxModal.jsx` | Body-portal `@media print` sandbox isolating `#print-sandbox-sheet` with orientation, B&W photocopy filter, fit/actual size, purpose watermark, and `afterprint` auto-wipe. |
| `client/src/components/IdCardComposer.jsx` | True ID-1 (`85.6 × 53.98 mm`) Front/Back composer on A4 (`210 × 297 mm`) with cut guides, stacked/side-by-side layouts, clamped readability scale, rotate 90°, swap, grayscale, watermark, and RAM-only local test picker. |
| `client/tests/*.test.mjs` | Unit tests for `transferProtocol.js`, `printComposer.js`, `resolveSignalingUrl()`, and automated zero-storage static audit (`zeroTrace.test.mjs`). |
| `client/Dockerfile` & `client/nginx.conf` | Multi-stage `node:22-alpine` → `nginx:alpine` build with SPA fallback, `/ws` & `/healthz` reverse proxy (access logs off), strict security headers, and CSP allowing Vite assets, `blob:`/`data:` previews, and `ws:`/`wss:` signaling. |

### Packaging, CI & Optional TURN

| Path | Responsibility |
| --- | --- |
| `docker-compose.yml` | Local production-like stack wiring `signaling` (internal only) and `web` on `http://localhost:8080` with healthcheck gating. |
| `deploy/docker-compose.turn.yml` & `deploy/turnserver.conf.example` | Reference self-hosted `coturn` deployment for symmetric NATs and strict campus networks. |
| `.github/workflows/ci.yml` | GitHub Actions workflow on Node 22 running server tests, client tests, Vite production build, tracked-`.env` check, and forbidden browser storage API check. |
