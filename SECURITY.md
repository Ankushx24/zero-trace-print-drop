# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| `1.0.x` | Yes |
| `< 1.0.0` | No |

## Reporting a Vulnerability

Please report suspected security vulnerabilities responsibly:

1. **Preferred**: Open a private report via **GitHub Security Advisories** in the repository's **Security** tab.
2. **Fallback**: If private advisories are unavailable, open a repository issue describing the issue class and reproduction steps **without posting live credentials, TURN secrets, real personal documents, or active room codes**.

Please include:
- A concise description of the vulnerability and its potential privacy or security impact.
- Exact steps to reproduce (or a minimal proof of concept).
- Affected component (`server/`, `client/`, `client/nginx.conf`, `client/vercel.json`, or `deploy/`).

## Zero-Trace Security Guarantees

Within the browser tab and signaling server boundary, Zero-Trace Print Drop enforces:

- **Direct Encrypted Peer-to-Peer Transfer**: Files travel directly between peers over a WebRTC `RTCDataChannel` (DTLS/SCTP encrypted). The signaling server never receives, buffers, or stores file contents, filenames, or MIME types.
- **No Database or Persistent Server Storage**: The signaling server holds only ephemeral in-memory room state (a 6-character unambiguous room code, active WebSocket references, and expiry timestamps). Rooms are deleted immediately when empty or when `ROOM_TTL_MS` expires.
- **Aggregate-Only Health Telemetry & No Access Logging**: `GET /healthz` returns only `{ status, uptimeSec, activeRooms }`. Nginx disables access logging on `/ws` and `/healthz`. The signaling server does not log room codes, filenames, SDP payloads, or client IP addresses.
- **No Persistent Browser Storage**: Received files remain strictly as React in-memory `Blob`s. No `localStorage`, `sessionStorage`, `IndexedDB`, service worker caching of user files, or external analytics/tracking scripts are used (enforced by automated tests and CI).
- **Hardened Signaling & Web Headers**: Configurable `ALLOWED_ORIGINS` enforcement, strict 2-peer room cap, `MAX_PAYLOAD_BYTES` frame limit (default 64 KiB), sliding-window per-socket rate limiting, 30s `ping`/`pong` heartbeat, and strict CSP/security headers (`Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, restrictive `Permissions-Policy`).
- **End-to-End Integrity Verification**: Transfers verify Web Crypto SHA-256 checksums across the complete received payload before unlocking print/preview actions.
- **RAM-Only Print Workflow**: Default-ON `afterprint` cleanup revokes object URLs and wipes received file blobs from application memory after invoking the print dialog.

## Honest Non-Guarantees & Limitations

Zero-Trace Print Drop cannot control systems outside the browser sandbox:

- **OS Print Spoolers & Printer Memory**: Once a document is sent via `window.print()`, the operating system print spooler, printer driver, and physical printer hardware control caching and retention.
- **Screenshots, Screen Recording & Cameras**: Browsers cannot prevent an operator from taking screenshots, recording the screen, or photographing a monitor or printed page.
- **`afterprint` Fires on Cancel**: Most browsers fire the `afterprint` event even when the user cancels the print dialog, which may trigger an early in-memory wipe when auto-wipe is enabled.
- **Symmetric NATs & Strict Firewalls Without TURN**: STUN-only WebRTC connections can fail behind symmetric NATs or campus Wi-Fi with client isolation unless a TURN relay (e.g., `deploy/turnserver.conf.example`) is configured. When TURN is enabled, encrypted DTLS packets traverse the relay host (the relay still cannot decrypt file contents).
- **Embedded PDF Viewers**: Print behavior inside embedded browser PDF viewers varies across browsers; operators may need to use the viewer's Print button and then explicitly click **Done — Wipe from Memory**.
- **Client Device Compromise**: A compromised browser extension, malware, or privileged shared kiosk OS account can inspect in-memory tab data.
