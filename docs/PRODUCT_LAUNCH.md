# Product Launch Kit — v1.1.0

Ready-to-use release notes, honest launch copy, architectural rationale, and optional container image publish commands for **Zero-Trace Print-Shop & Campus P2P File Drop (`v1.1.0`)**.

---

## GitHub Release Notes (`v1.1.0`)

### What's New

- **Privacy-Safe QR Deep-Linking (`#room=<CODE>`)**: Scanning a room QR code now opens `<origin>/#room=<CODE>` instead of a query string (`?room=...`). Because URL hash fragments stay strictly in the browser, room codes are never sent in HTTP requests, reverse-proxy/CDN logs, or `Referer` headers. On mount, the app switches to the **Send** tab, pre-fills the code, shows a `"Room code loaded from QR — tap Join Room"` hint (without auto-transmitting files), and immediately scrubs the hash from the address bar via `history.replaceState`.
- **Print-Shop Kiosk Idle Auto-Wipe (10 min)**: The **Receive** tab adds a compact **"Auto-wipe idle RAM files (10 min)"** toggle (default ON) with a subtle `MM:SS` countdown shown only while un-wiped files exist in memory. File arrival, preview, and print actions reset the timer. Reaching `00:00` revokes all `ObjectURL`s via the existing Wipe All flow and shows a `"Memory auto-wiped after inactivity"` status note.
- **Safer Modal Keyboard UX**: `Escape` closing on `FilePreviewModal`, `PrintSandboxModal`, and `IdCardComposer` now ignores IME composition, prevented events, and focused text inputs / `<select>` / `<textarea>` fields so typing watermark text or choosing images isn't accidentally interrupted.
- **Pure Helpers & Unit Tests**: Added `client/src/utils/roomHash.js` (`normalizeRoomCode`, `buildRoomShareUrl`, `parseRoomFromHash`, `formatCountdown`) and `client/tests/roomHash.test.mjs` using `node:test` and `node:assert/strict`.

### Privacy & Operational Notes

- No file uploads, database, Redis, `localStorage`, `sessionStorage`, `IndexedDB`, or caching Service Worker touching user blobs.
- Direct peer connections use public STUN by default (`stun.l.google.com`). Symmetric NATs or strict campus Wi-Fi may require an optional `coturn` TURN relay (`deploy/docker-compose.turn.yml`).

---

## LinkedIn / X Launch Post Draft

> Sending an ID or PDF to a print-shop PC shouldn't mean logging into WhatsApp Web or leaving files in `Downloads/`.
>
> I built **Zero-Trace Print Drop** (`v1.1.0`), a small open-source WebRTC file drop for print shops and campus kiosks:
>
> - Pair via 6-character code or QR (`#room=` hash fragment, never sent in HTTP requests or logs) and transfer directly over an encrypted `RTCDataChannel` (16 KiB chunks + `bufferedamountlow` backpressure + end-to-end SHA-256 check).
> - Files stay strictly in React RAM — no uploads, no database, no `localStorage`/`IndexedDB`.
> - Built-in Print-Only CSS sandbox (B&W filter, editable purpose watermark, `afterprint` auto-wipe), an A4 ID-1 card sheet composer, and a default-ON 10-minute idle RAM auto-wipe.
>
> Honest caveat: it uses public STUN by default, so strict symmetric NATs or isolated campus Wi-Fi may still need the included optional `coturn` TURN setup. OS print spoolers also remain outside browser control.
>
> Stack: React 19, Vite, Tailwind v4, Node.js `ws`, Docker/Nginx CSP, GitHub Actions CI. MIT licensed.

---

## Why No Caching Service Worker & Why `#room=` Instead of `?room=`

This app intentionally omits a caching Service Worker and uses URL hash fragments (`#room=<CODE>`) instead of HTTP query strings (`?room=<CODE>`) to keep the browser and network attack surface as small as possible. A Service Worker sits between the page and the network with persistent Cache Storage on disk — on a shared print-shop or campus kiosk machine, any bug or misconfigured route rule risks retaining app responses, user state, or stale security headers across customers, and adds unnecessary complexity for a tool that requires a live WebSocket signaling handshake anyway. Likewise, browsers transmit `?room=` query parameters in every HTTP request line, where they can be recorded in CDN, load-balancer, or reverse-proxy access logs and leaked via `Referer` headers; by contrast, `#room=` fragments are never sent over the wire by the browser and are scrubbed immediately from the address bar via `history.replaceState` after pre-filling the input.

---

## Optional Manual Docker Hub Tag & Push

> Note: Run these commands manually only if you want to publish prebuilt images to Docker Hub. Do not run during local verification.

```bash
# 1. Authenticate (manual)
docker login

# 2. Build & tag server image
docker build -t ankushx24/zero-trace-print-drop-server:1.1.0 -t ankushx24/zero-trace-print-drop-server:latest ./server

# 3. Build & tag web image
docker build -t ankushx24/zero-trace-print-drop-web:1.1.0 -t ankushx24/zero-trace-print-drop-web:latest ./client

# 4. Push versioned and latest tags
docker push ankushx24/zero-trace-print-drop-server:1.1.0
docker push ankushx24/zero-trace-print-drop-server:latest
docker push ankushx24/zero-trace-print-drop-web:1.1.0
docker push ankushx24/zero-trace-print-drop-web:latest
```
