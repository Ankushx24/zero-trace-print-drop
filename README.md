# Zero-Trace Print-Shop & Campus P2P File Drop

A privacy-first pairing and file-drop utility for print shops and campus kiosks. Customers pair directly with a shop PC using a short-lived 6-character code or QR code without logging in, installing an app, or uploading files to persistent cloud storage.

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
│   │   ├── hooks/useSignaling.js
│   │   ├── App.jsx
│   │   ├── index.css
│   │   └── main.jsx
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
