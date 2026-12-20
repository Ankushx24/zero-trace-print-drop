# Zero-Trace Print-Shop & Campus P2P File Drop

A privacy-first pairing and file-drop utility for print shops and campus kiosks. Customers pair directly with a shop PC using a short-lived 6-character code or QR code without logging in, installing an app, or uploading files to persistent cloud storage.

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
node --test client/tests/transferProtocol.test.mjs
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
├── client/          # React + Vite + Tailwind CSS v4 frontend
│   ├── src/
│   │   ├── components/
│   │   │   ├── FilePreviewModal.jsx
│   │   │   └── TransferWorkspace.jsx
│   │   ├── hooks/
│   │   │   ├── useSignaling.js
│   │   │   └── useWebRTC.js
│   │   ├── utils/
│   │   │   └── transferProtocol.js
│   │   ├── App.jsx
│   │   ├── index.css
│   │   └── main.jsx
│   ├── tests/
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
