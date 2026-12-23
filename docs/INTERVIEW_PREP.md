# Interview Prep & Demo Script

Grounded strictly in the implementation of **Zero-Trace Print-Shop & Campus P2P File Drop**.

## 30-Second Elevator Pitch

> "When students print ID cards or documents at a campus print shop, files end up scattered across WhatsApp chats, emails, and shared `Downloads/` folders. I built **Zero-Trace Print Drop**, a browser-to-browser P2P tool where customers scan a QR code or enter a 6-character code to stream files directly over a DTLS-encrypted **WebRTC `RTCDataChannel`** — no login, no uploads, no database, and no persistent browser storage. The Node.js signaling server holds only ephemeral in-memory room metadata and relays SDP/ICE. On the receiver, files stay strictly in React RAM as `Blob`s, get verified end-to-end with Web Crypto **SHA-256**, can be printed via an isolated **Print-Only CSS Sandbox** or **A4 ID-Card Composer** (`85.6 × 53.98 mm` ID-1 cards), and are wiped cleanly by revoking their `ObjectURL`s."

## 60-Second Live Demo Script

1. **Pair (0:00–0:15)**: Open two tabs side-by-side (`Receive (Shop PC)` and `Send (Phone)`). Click **Create Room** on Receive to show the 6-char unambiguous code, QR code, and TTL countdown. Join from Send using the code or `?room=CODE` URL. Point out the signaling pill switching to `Peer Connected` and the WebRTC pill switching to `P2P Ready` with its live `pc.getStats()` candidate badge (`Same LAN` / `STUN Direct` / `TURN Relay`).
2. **Send & Verify (0:15–0:35)**: Drop a dummy image or PDF in **Send** and click **Send File**. Highlight the live progress bar/speed/ETA (`16 KiB` chunks with `bufferedamountlow` backpressure) and both tabs landing on **SHA-256 Verified**. Mention there is intentionally no auto-download button.
3. **Print-Only & A4 ID Card (0:35–0:50)**: On **Receive**, open **Print-Only** to show the isolated `@media print` sheet, B&W photocopy filter, and editable purpose watermark (`For verification only — DD/MM/YYYY`). Then open **ID Card Sheet (A4)** to show physical ID-1 (`85.6 × 53.98 mm`) Front/Back layout with cut guides, clamped scaling, and rotate/swap.
4. **Wipe from Memory (0:50–1:00)**: Click **Wipe from Memory** (or mention `afterprint` auto-wipe). Explain that `URL.revokeObjectURL()` runs and the `Blob` reference is dropped from React state, leaving zero `localStorage`, `sessionStorage`, or `IndexedDB` footprint.

## 10 Likely Interview Cross-Questions

### 1. How do you avoid SDP offer/answer glare in WebRTC?
In `client/src/hooks/useWebRTC.js`, peer roles are deterministic and tied directly to signaling roles: the **joiner** (Send tab) *always* creates the ordered `RTCDataChannel` (`"file-drop"`) and initiates the SDP offer upon `room-joined`. The **creator** (Receive tab) *never* sends an offer; it waits for the incoming offer, attaches `ondatachannel`, sets the remote description, and replies with an answer. Because only one side ever calls `createOffer()`, simultaneous-offer glare cannot occur.

### 2. How do you handle the trickle-ICE candidate buffering race condition?
Trickle-ICE candidates can arrive over WebSocket before `pc.setRemoteDescription()` finishes (or even before `handleOffer()` instantiates the `RTCPeerConnection`). In `useWebRTC.js`, `handleIce()` checks whether `pc && pc.remoteDescription?.type` is ready; if not, it pushes the candidate into `iceQueueRef`. In `handleOffer()`, any `preOfferCandidates` already buffered are preserved across `teardownConnection()` and re-attached to `iceQueueRef`. Once `setRemoteDescription()` succeeds, `flushIceQueue()` drains the queue sequentially (guarded by `generationRef` so stale sessions are ignored).

### 3. Why do you use `bufferedAmountLow` backpressure during file transfer?
Calling `dc.send()` in a tight loop over a `100 MiB` file can overflow the browser's SCTP send buffer, balloon memory, or abruptly close the DataChannel. Using constants from `transferProtocol.js` (`CHUNK_SIZE = 16 KiB`, `BUFFERED_AMOUNT_HIGH = 1 MiB`, `BUFFERED_AMOUNT_LOW = 256 KiB`), the sender checks `dc.bufferedAmount >= BUFFERED_AMOUNT_HIGH` and awaits `waitForBufferedAmountLow(dc, signal)`. That promise listens to `bufferedamountlow` as well as `close`, `error`, and `abort`, with a synchronous re-check guard so it can never hang if the buffer drains before listener registration.

### 4. WebRTC already uses DTLS/SCTP — why add application-level SHA-256 verification?
DTLS/SCTP protects data against transit eavesdropping, tampering, and packet loss between peers, but it does not give the application layer an explicit end-to-end receipt over the reassembled file. Both sender and receiver hash the full `ArrayBuffer` with Web Crypto (`window.crypto.subtle.digest("SHA-256", ...)`), validate exact byte length and `totalChunks` in `file-meta`, compare digests on `file-complete`, and return a `file-ack` verdict. This catches truncation, chunk-assembly bugs, or malformed metadata and surfaces a verifiable badge on both sides.

### 5. How do you prevent memory leaks with `ObjectURL`s and received `Blob`s?
`useWebRTC.js` stores object URLs lazily in a `previewUrlsRef` `Map` (keyed by `transferId`) instead of creating new URLs on every render. Calling `wipeReceivedFile(id)` invokes `URL.revokeObjectURL()` and removes the `Blob` from React state; `wipeAllReceivedFiles()`, `teardownConnection()`, and hook unmount revoke every remaining URL. While un-wiped files remain in RAM (`receivedFilesCountRef.current > 0`), a `beforeunload` handler warns the user before accidentally refreshing or closing the tab.

### 6. What is the `afterprint` cancel caveat in the Print-Only Sandbox?
In `PrintSandboxModal.jsx`, `window.addEventListener("afterprint", ...)` triggers auto-wipe when `pendingAutoWipeRef.current` is true. Browsers do not distinguish between the user clicking **Print** and clicking **Cancel** — `afterprint` fires as soon as the dialog closes either way. We document this honestly and also provide a manual **Done — Wipe from Memory** button (essential for embedded PDFs where print behavior varies across browsers).

### 7. What happens after `window.print()` — can a web app guarantee zero traces on the OS/printer?
No. A browser cannot control the OS print spooler, printer RAM/firmware logs, screenshots, phone cameras, or a compromised kiosk OS/extension. Zero-Trace Print Drop guarantees zero traces in **app servers, databases, browser persistent storage, and `Downloads/`** while using purpose watermarks (`For verification only — DD/MM/YYYY`) to deter misuse of visible documents.

### 8. When is STUN enough versus when do you need TURN?
`buildIceServers()` in `client/src/utils/printComposer.js` uses public STUN (`stun.l.google.com`) by default, which works for same-LAN (`host`) and most cone NAT (`srflx`) connections. Strict symmetric NATs or campus Wi-Fi with client isolation can block direct UDP hole-punching, causing ICE failure. `useWebRTC.js` inspects `pc.getStats()` to display the active candidate type (`host`, `srflx`, `relay`) and surfaces recovery guidance when ICE fails. Supplying all three `VITE_TURN_URL`, `VITE_TURN_USERNAME`, and `VITE_TURN_CREDENTIAL` variables appends an optional self-hosted `coturn` relay (`deploy/turnserver.conf.example`).

### 9. How do your CSP, Nginx, and Vercel headers protect the app?
Both `client/nginx.conf` and `client/vercel.json` enforce:
- `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY` (plus CSP `frame-ancestors 'none'`) against MIME sniffing and clickjacking.
- `Referrer-Policy: no-referrer` so `?room=CODE` query parameters are never leaked via `Referer`.
- `Permissions-Policy: camera=(self), microphone=(), geolocation=()` limiting device access strictly to same-origin camera scanning if needed.
- `Content-Security-Policy` restricting scripts to `'self'`, allowing `blob:`/`data:` for RAM previews and print sheets, and permitting `ws:`/`wss:` for signaling.
In Nginx, `access_log off` is also set on `/ws` and `/healthz` to avoid logging client IPs or request metadata.

### 10. How do you continuously verify the "zero persistent storage" guarantee?
Two layers enforce it:
1. `client/tests/zeroTrace.test.mjs` recursively scans `client/src/` using regex patterns for `localStorage`, `sessionStorage`, and `indexedDB` access (and tests `resolveSignalingUrl()`).
2. `.github/workflows/ci.yml` runs both server and client tests, builds the Vite bundle, fails if any non-`.example` `.env` file is tracked in git (`git ls-files`), and re-runs the forbidden storage API grep on every push and pull request.

## 3 Resume Bullets (No Fabricated Metrics)

- Built **Zero-Trace Print Drop**, a peer-to-peer file-transfer web app (React 19, Vite, Node.js, WebSocket, WebRTC `RTCDataChannel`) featuring glare-free offer/answer signaling, trickle-ICE buffering, `16 KiB` chunk streaming with `bufferedAmountLow` backpressure, and end-to-end Web Crypto `SHA-256` verification.
- Engineered a zero-persistence RAM-only document workflow with an isolated `@media print` sandbox, purpose watermarking, `afterprint` auto-wipe (`URL.revokeObjectURL`), and a physical-millimeter A4 ID-card sheet composer (`85.6 × 53.98 mm` ID-1 layout), enforced by automated tests and GitHub Actions CI.
- Hardened deployment readiness with an in-memory Node signaling server (6-char crypto-random rooms, 2-peer cap, TTL expiry, `ALLOWED_ORIGINS` enforcement, rate limiting, `MAX_PAYLOAD_BYTES` guard, aggregate `/healthz`), multi-stage Docker/Nginx CSP packaging, Render/Vercel configs, optional `coturn` TURN guide, and an automated WebSocket smoke check.
