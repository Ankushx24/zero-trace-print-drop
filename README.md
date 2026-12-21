# Zero-Trace Print-Shop & Campus P2P File Drop

A privacy-first pairing and file-drop utility for print shops and campus kiosks. Customers pair directly with a shop PC using a short-lived 6-character code or QR code without logging in, installing an app, or uploading files to persistent cloud storage.

## Day 3 Scope (Print-Only Sandbox, A4 ID-Card Composer & TURN Readiness)

Included on Day 3:
- **Print-Only CSS Sandbox (`client/src/components/PrintSandboxModal.jsx` + `client/src/index.css`)**:
  - Isolated `@media print` and `@page` rules print **only** `#print-sandbox-sheet` (via a body portal + `print:hidden` on app chrome, navigation, tabs, buttons, and overlays).
  - Compact toolbar for images: **Portrait / Landscape**, **Original / B&W Photocopy** (`grayscale` + contrast boost), **Fit to Page / Actual Size**, editable diagonal/footer **Purpose Watermark** (e.g., `For verification only — 21/12/2026`), and **Auto-wipe from memory after print dialog closes** (default ON via `afterprint`).
  - Honest browser notes: `afterprint` fires even when the user cancels the print dialog, OS copy counts must be chosen in the system print dialog, and embedded PDF viewers vary by browser (PDFs render inside an in-tab frame with a "Use viewer's Print button" hint and an explicit **Done — Wipe from Memory** button).
- **A4 ID-Card Front & Back Layout Composer (`client/src/components/IdCardComposer.jsx` + `client/src/utils/printComposer.js`)**:
  - True physical **ID-1 dimensions (`85.6 mm × 53.98 mm`)** laid out on an **A4 sheet (`210 mm × 297 mm`)** with `10 mm` safe margins and dashed crop/cut guides.
  - Supports RAM-only received images plus an in-memory local file picker for solo testing (all created `ObjectURL`s are revoked on clear/replace/unmount).
  - Controls: **Stacked (Vertical) / Side-by-Side**, **Readability Scale (`1.0×`–`1.4×`)** safely clamped inside A4 print margins, **Grayscale B&W**, **Swap Front/Back**, **Rotate 90°** per slot, optional **Purpose Watermark**, **Print A4 Sheet**, and **Clear Sheet & Wipe**.
- **Purpose Watermark Safety**:
  - `formatVerificationWatermark(purpose, date)` strips control characters/newlines, trims, caps length, and omits dangling separators when empty — rendered as a pure DOM overlay in RAM (no canvas uploads or server round-trips).
- **Live WebRTC Candidate-Pair Diagnostics (`client/src/hooks/useWebRTC.js`)**:
  - Runs a lightweight `pc.getStats()` lookup after DataChannel opens (with a single delayed retry if the pair is not yet selected) and displays the active candidate type badge in the status pill: `host` (**Same LAN**), `srflx` (**STUN Direct**), `relay` (**TURN Relay**), or `unknown`.
- **Optional Self-Hosted TURN Readiness (`deploy/turnserver.conf.example`, `deploy/docker-compose.turn.yml`)**:
  - `buildIceServers(import.meta.env)` always keeps public STUN defaults and appends a TURN entry **only** when `VITE_TURN_URL`, `VITE_TURN_USERNAME`, and `VITE_TURN_CREDENTIAL` are all non-empty (partial/blank configs are safely ignored).
  - Example `coturn` configuration and Docker Compose reference are included with placeholders only (no hardcoded credentials).
- Unit tests via Node's built-in `node:test` (`client/tests/printComposer.test.mjs`).

### Optional `coturn` TURN Deployment

1. Copy the example config on a public Linux VPS/VM (never commit real secrets):
   ```bash
   cp deploy/turnserver.conf.example deploy/turnserver.conf
   ```
2. Replace `YOUR_PUBLIC_IP`, `realm`, and `user` credentials in `deploy/turnserver.conf`, and open UDP `3478` plus relay range `49152-65535/udp` (and TCP `5349` if enabling TLS `turns://`).
3. Start `coturn`:
   ```bash
   docker compose -f deploy/docker-compose.turn.yml up -d
   ```
4. Configure `client/.env`:
   ```env
   VITE_TURN_URL=turn:turn.example.com:3478?transport=udp
   VITE_TURN_USERNAME=your-turn-username
   VITE_TURN_CREDENTIAL=your-strong-secret
   ```

### 2-Tab + `Ctrl+P` Print-Sandbox Checklist (WSL Ubuntu)

1. Start signaling server (`cd server && npm start`) and client (`cd client && npm run dev`).
2. Pair Tab 1 (**Receive**) and Tab 2 (**Send**) at `http://localhost:5173`.
3. Confirm the WebRTC status pill displays **P2P Ready** with a candidate badge (e.g., **Same LAN** on localhost/LAN).
4. Send an image and a PDF from Tab 2 to Tab 1 and verify both show **Verified**.
5. On Tab 1, click **Print-Only** on the image, test Orientation / B&W Photocopy / Fit / Purpose Watermark, click **Print & Auto-Wipe** (verify only the isolated sheet appears in Print Preview), close/cancel the dialog, and confirm the image is wiped from RAM.
6. Click **Print-Only** on the PDF, confirm the viewer print hint renders, and click **Done — Wipe from Memory**.
7. Click **ID Card Sheet (A4)**, load Front + Back images (received or local RAM test picker), test Stacked / Side-by-Side, Scale slider clamping, Rotate 90°, Swap, Grayscale B&W, and Watermark, preview via **Print A4 Sheet**, then click **Clear Sheet & Wipe**.

## Day 2 Scope (Native WebRTC DataChannel File Transfer)

Included on Day 2:
- Pure protocol helper module (`client/src/utils/transferProtocol.js`) with chunking/backpressure constants (`16 KiB` chunks, `1 MiB` high / `256 KiB` low watermarks, `100 MiB` RAM cap), formatting helpers, file validation, strict control message parsing, and SHA-256 verification.
- Native browser `RTCPeerConnection` + `RTCDataChannel("file-drop", { ordered: true })` hook (`client/src/hooks/useWebRTC.js`) with zero third-party WebRTC wrappers.
- Glare-free deterministic roles matching Day 1 tabs:
  - **Joiner / Send tab (`sender`)** creates the DataChannel and SDP offer after `room-joined`, relaying `{ kind: "offer", sdp }`.
  - **Creator / Receive tab (`receiver`)** waits for `{ kind: "offer", sdp }`, attaches `ondatachannel`, sets remote description, flushes buffered ICE candidates, and replies `{ kind: "answer", sdp }`.
- Incoming `{ kind: "ice", candidate }` candidates are queued until `remoteDescription` is set and flushed immediately afterward to prevent trickle-ICE races.
- Streaming with `bufferedamountlow` backpressure, sequential transfer protection, clean abort/close handling, and end-to-end Web Crypto `SHA-256` integrity checking (with a clear secure-context warning when `window.crypto.subtle` is unavailable).
- Receiver keeps files strictly in React RAM (no `localStorage`, `IndexedDB`, or auto-download), supports safe in-tab image/PDF preview modals, warns on `beforeunload` while un-wiped files remain, and provides explicit **Wipe from Memory** / **Wipe All** buttons that revoke object URLs.
- Unit tests via Node's built-in `node:test` (`client/tests/transferProtocol.test.mjs`).

Still reserved for Day 3:
- Print-Only CSS sandbox (`window.print()`), A4 ID-card Front/Back layout composer, and TURN relay deployment/credentials.

### WebRTC DataChannel Protocol

JSON control messages alternate with raw `ArrayBuffer` binary chunks (16 KiB slices):

| `type` | Fields | Direction | Purpose |
| --- | --- | --- | --- |
| `file-meta` | `transferId`, `name`, `size`, `mimeType`, `totalChunks`, `sha256` | Sender → Receiver | Announces incoming file metadata and sender SHA-256 digest. |
| `file-complete` | `transferId`, `sha256` | Sender → Receiver | Signals end of binary stream for assembly and verification. |
| `file-ack` | `transferId`, `verified`, `computedSha256` | Receiver → Sender | Confirms SHA-256 match/mismatch after reassembling the Blob in RAM. |
| `file-cancel` | `transferId` | Either | Cancels the active transfer cleanly. |
| `file-error` | `transferId`, `message` | Either | Reports a transfer failure and aborts active streaming. |

### Honest STUN-Only Caveat

Day 2 configures public STUN servers only (`stun:stun.l.google.com:19302` and `stun:stun1.l.google.com:19302`). Same-LAN devices and most standard home/mobile NATs connect directly. Restrictive **symmetric NATs** or strict campus/corporate firewalls may fail ICE negotiation until a **TURN relay** is configured on Day 3.

### 2-Tab End-to-End Test (WSL Ubuntu)

1. Start the signaling server in terminal 1:
   ```bash
   cd ~/Projects/zero-trace-print-drop/server && npm start
   ```
2. Start the Vite dev server in terminal 2:
   ```bash
   cd ~/Projects/zero-trace-print-drop/client && npm run dev
   ```
3. Open two browser tabs at `http://localhost:5173`:
   - Tab 1 (**Receive (Shop PC)**): click **Create Room**.
   - Tab 2 (**Send (Phone)**): paste the join URL (or enter the 6-char code) and click **Join Room**.
4. Confirm both status pills show **Signaling: Peer Connected** and **P2P Ready (ICE connected · DC open)**.
5. On Tab 2, drag-and-drop or choose an image/PDF and click **Send File**. Watch live progress, speed, and ETA.
6. Confirm Tab 1 displays the file with a **Verified** badge and short SHA-256 fingerprint, and Tab 2 updates to **SHA-256 Verified**.
7. Test **Preview** (in-tab modal, no auto-download), **Wipe from Memory** / **Wipe All**, and **Leave / Reset Room**.

### Run Unit Tests & Production Build

```bash
cd ~/Projects/zero-trace-print-drop
node --test client/tests/*.test.mjs
cd client && npm run build
```

## Day 1 Scope (Foundation & Signaling Skeleton)

Included today:
- Pure Node.js `http` + `ws` WebSocket signaling server with in-memory rooms, TTL expiry cleanup, ping/pong heartbeat, origin validation, rate limiting, and graceful shutdown.
- React + Vite + Tailwind CSS frontend with two tabs (**Receive (Shop PC)** and **Send (Phone)**), scannable QR pairing, `?room=CODE` auto-fill, live peer presence status, expiry countdown timer, and **Leave / Reset Room**.

Not built yet (Day 2–3):
- Native WebRTC DataChannel file transfer, chunking, SHA-256 verification, Print-Only preview, A4 ID-card composer, and TURN configuration.
- No database, auth/login, or third-party WebRTC wrappers.

## Repository Structure

```text
zero-trace-print-drop/
├── server/          # Node.js HTTP + WebSocket signaling server
│   ├── src/index.js
│   ├── .env.example
│   └── package.json
├── deploy/          # Optional self-hosted coturn TURN reference
│   ├── docker-compose.turn.yml
│   └── turnserver.conf.example
├── client/          # React + Vite + Tailwind CSS v4 frontend
│   ├── src/
│   │   ├── components/
│   │   │   ├── FilePreviewModal.jsx
│   │   │   ├── IdCardComposer.jsx
│   │   │   ├── PrintSandboxModal.jsx
│   │   │   └── TransferWorkspace.jsx
│   │   ├── hooks/
│   │   │   ├── useSignaling.js
│   │   │   └── useWebRTC.js
│   │   ├── utils/
│   │   │   ├── printComposer.js
│   │   │   └── transferProtocol.js
│   │   ├── App.jsx
│   │   ├── index.css
│   │   └── main.jsx
│   ├── tests/
│   │   ├── printComposer.test.mjs
│   │   └── transferProtocol.test.mjs
│   ├── .env.example
│   ├── index.html
│   ├── vite.config.js
│   └── package.json
├── .gitignore
└── README.md
```

## Running Locally (WSL Ubuntu)

### 1. Start the Signaling Server

```bash
cd ~/Projects/zero-trace-print-drop/server
cp .env.example .env   # optional; defaults match .env.example
npm install
npm start
```

Health check:

```bash
curl http://localhost:8080/health
# {"status":"ok","activeRooms":0}
```

### 2. Start the Frontend

In a second WSL terminal:

```bash
cd ~/Projects/zero-trace-print-drop/client
cp .env.example .env   # optional; defaults to ws://localhost:8080
npm install
npm run dev
```

Open two browser tabs at `http://localhost:5173`:
1. Tab 1 (**Receive (Shop PC)**): click **Create Room**, note the 6-character code or copy the join URL.
2. Tab 2 (**Send (Phone)**): paste the join URL (auto-switches & pre-fills) or enter the code manually and click **Join Room**.
3. Both tabs transition to **Peer Connected**. Closing or resetting either tab returns the other to **Waiting for Peer**.

## Environment Variables

### `server/.env.example`

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP & WebSocket listen port |
| `ROOM_TTL_MS` | `600000` | Room lifetime in ms (10 min) |
| `MAX_MESSAGES_PER_MIN` | `120` | Sliding-window per-socket rate limit |
| `ALLOWED_ORIGIN` | `http://localhost:5173` | Comma-separated allowed CORS/WS origins (missing `Origin` allowed for CLI tests) |

### `client/.env.example`

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_SIGNALING_URL` | `ws://localhost:8080` | WebSocket signaling endpoint |
| `VITE_TURN_URL` | *(optional, unset)* | TURN server URL(s), comma-separated (`turn:` / `turns:`) |
| `VITE_TURN_USERNAME` | *(optional, unset)* | TURN username (all 3 `VITE_TURN_*` vars required to enable) |
| `VITE_TURN_CREDENTIAL` | *(optional, unset)* | TURN credential / password |

## WebSocket Message Contract

All messages are JSON objects with a string `type` field. Room codes are 6 uppercase characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (excluding `0`, `O`, `1`, `I`) and normalized with `trim().toUpperCase()`.

### Client → Server

| `type` | Payload Fields | Description |
| --- | --- | --- |
| `create-room` | — | Creates a new room (max 2 peers) and assigns the socket as creator. |
| `join-room` | `roomCode` | Joins an existing non-expired room with fewer than 2 peers. |
| `signal` | `payload` | Relays an opaque signaling payload (reserved for WebRTC SDP/ICE) to the other peer. |
| `leave-room` | — | Leaves the current room; deletes it immediately if empty or notifies the remaining peer. |

### Server → Client

| `type` | Payload Fields | Description |
| --- | --- | --- |
| `room-created` | `roomCode`, `expiresAt` | Sent to creator after room creation. |
| `room-joined` | `roomCode`, `peerCount`, `expiresAt` | Sent to joining peer upon successful join. |
| `peer-joined` | `peerCount` | Sent to the existing peer when a second peer joins. |
| `peer-left` | `peerCount` | Sent to the remaining peer when the other disconnects or leaves. |
| `signal` | `payload` | Relayed signaling payload from the paired peer. |
| `error` | `code`, `message` | Structured error (`INVALID_MESSAGE`, `INVALID_ROOM_CODE`, `ROOM_NOT_FOUND`, `ROOM_EXPIRED`, `ROOM_FULL`, `ALREADY_IN_ROOM`, `NOT_IN_ROOM`, `NO_PEER`, `RATE_LIMITED`, `UNKNOWN_TYPE`). |
