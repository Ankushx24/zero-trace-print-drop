import crypto from "node:crypto";
import http from "node:http";
import dotenv from "dotenv";
import { WebSocket, WebSocketServer } from "ws";

dotenv.config();

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const PORT = parsePositiveInt(process.env.PORT, 8080);
const ROOM_TTL_MS = parsePositiveInt(process.env.ROOM_TTL_MS, 600_000);
const MAX_MESSAGES_PER_MIN = parsePositiveInt(
  process.env.MAX_MESSAGES_PER_MIN,
  120
);
const MAX_PAYLOAD_BYTES = parsePositiveInt(
  process.env.MAX_PAYLOAD_BYTES,
  64 * 1024
);

const RAW_ALLOWED_ORIGINS =
  process.env.ALLOWED_ORIGINS ?? process.env.ALLOWED_ORIGIN ?? "";
const ALLOWED_ORIGINS = RAW_ALLOWED_ORIGINS.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const ALLOW_ANY_ORIGIN =
  ALLOWED_ORIGINS.length === 0 || ALLOWED_ORIGINS.includes("*");

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 chars; excludes 0, O, 1, I
const ROOM_CODE_LENGTH = 6;
const MAX_PEERS_PER_ROOM = 2;
const CLEANUP_INTERVAL_MS = Math.min(
  60_000,
  Math.max(1_000, Math.floor(ROOM_TTL_MS / 2))
);
const HEARTBEAT_INTERVAL_MS = 30_000;
const RATE_WINDOW_MS = 60_000;
const STARTED_AT_MS = Date.now();

/** @type {Map<string, { code: string, creator: WebSocket | null, peer: WebSocket | null, createdAt: number, lastActivityAt: number, expiresAt: number }>} */
const rooms = new Map();

/**
 * Check whether an Origin header is allowed.
 * Missing Origin header is permitted so non-browser clients/smoke tests work.
 * When ALLOWED_ORIGINS is unset/empty, default permissive for local development.
 * @param {string | undefined} origin
 */
function isOriginAllowed(origin) {
  if (!origin) return true;
  if (ALLOW_ANY_ORIGIN) return true;
  return ALLOWED_ORIGINS.includes(origin);
}

/**
 * Resolve Access-Control-Allow-Origin header value for HTTP responses.
 * @param {string | undefined} requestOrigin
 */
function resolveCorsOrigin(requestOrigin) {
  if (ALLOW_ANY_ORIGIN) return requestOrigin || "*";
  if (requestOrigin && ALLOWED_ORIGINS.includes(requestOrigin)) {
    return requestOrigin;
  }
  return "";
}

/**
 * Generate a unique 6-character unambiguous uppercase room code.
 */
function generateRoomCode() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const bytes = crypto.randomBytes(ROOM_CODE_LENGTH);
    let code = "";
    for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
      code += ROOM_CODE_ALPHABET[bytes[i] & 31];
    }
    if (!rooms.has(code)) {
      return code;
    }
  }
  throw new Error("Failed to generate a unique room code");
}

/**
 * Normalize an incoming room code.
 * @param {unknown} value
 */
function normalizeRoomCode(value) {
  if (typeof value !== "string") return "";
  return value.trim().toUpperCase();
}

/**
 * Safely send a JSON payload to a WebSocket client.
 * @param {WebSocket | null | undefined} ws
 * @param {Record<string, unknown>} payload
 */
function sendJson(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

/**
 * Send a structured error message to a WebSocket client.
 * @param {WebSocket} ws
 * @param {string} code
 * @param {string} message
 */
function sendError(ws, code, message) {
  sendJson(ws, { type: "error", code, message });
}

/**
 * Count active sockets currently attached to a room.
 * @param {{ creator: WebSocket | null, peer: WebSocket | null }} room
 */
function getPeerCount(room) {
  return (room.creator ? 1 : 0) + (room.peer ? 1 : 0);
}

/**
 * Get the other socket in a room relative to `ws`.
 * @param {{ creator: WebSocket | null, peer: WebSocket | null }} room
 * @param {WebSocket} ws
 */
function getOtherPeer(room, ws) {
  if (room.creator === ws) return room.peer;
  if (room.peer === ws) return room.creator;
  return null;
}

/**
 * Remove a socket from its current room, notifying any remaining peer and
 * deleting the room immediately if empty.
 * @param {WebSocket & { roomCode?: string | null }} ws
 */
function leaveCurrentRoom(ws) {
  const code = ws.roomCode;
  if (!code) return;

  ws.roomCode = null;
  const room = rooms.get(code);
  if (!room) return;

  const otherPeer = getOtherPeer(room, ws);
  if (room.creator === ws) {
    room.creator = null;
  } else if (room.peer === ws) {
    room.peer = null;
  }

  const remaining = getPeerCount(room);
  if (remaining === 0) {
    rooms.delete(code);
    return;
  }

  room.lastActivityAt = Date.now();
  sendJson(otherPeer, { type: "peer-left", peerCount: remaining });
}

/**
 * Enforce sliding-window per-socket rate limiting.
 * @param {WebSocket & { msgTimestamps?: number[] }} ws
 */
function isRateLimited(ws) {
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  const timestamps = ws.msgTimestamps || [];

  while (timestamps.length > 0 && timestamps[0] <= cutoff) {
    timestamps.shift();
  }

  if (timestamps.length >= MAX_MESSAGES_PER_MIN) {
    ws.msgTimestamps = timestamps;
    return true;
  }

  timestamps.push(now);
  ws.msgTimestamps = timestamps;
  return false;
}

/**
 * Remove expired rooms and notify attached sockets.
 */
function cleanupExpiredRooms() {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (now >= room.expiresAt) {
      rooms.delete(code);
      for (const socket of [room.creator, room.peer]) {
        if (socket) {
          socket.roomCode = null;
          sendError(socket, "ROOM_EXPIRED", "Room expired due to TTL limit.");
        }
      }
    }
  }
}

/**
 * Handle a parsed client protocol message.
 * @param {WebSocket & { roomCode?: string | null }} ws
 * @param {Record<string, unknown>} message
 */
function handleMessage(ws, message) {
  const { type } = message;
  const now = Date.now();

  switch (type) {
    case "create-room": {
      if (ws.roomCode) {
        leaveCurrentRoom(ws);
      }

      const roomCode = generateRoomCode();
      const expiresAt = now + ROOM_TTL_MS;
      const room = {
        code: roomCode,
        creator: ws,
        peer: null,
        createdAt: now,
        lastActivityAt: now,
        expiresAt,
      };

      rooms.set(roomCode, room);
      ws.roomCode = roomCode;

      sendJson(ws, {
        type: "room-created",
        roomCode,
        expiresAt,
      });
      return;
    }

    case "join-room": {
      const roomCode = normalizeRoomCode(message.roomCode);
      if (roomCode.length !== ROOM_CODE_LENGTH) {
        sendError(
          ws,
          "INVALID_ROOM_CODE",
          "Room code must be a 6-character alphanumeric code."
        );
        return;
      }

      const room = rooms.get(roomCode);
      if (!room) {
        sendError(ws, "ROOM_NOT_FOUND", `Room "${roomCode}" does not exist.`);
        return;
      }

      if (now >= room.expiresAt) {
        rooms.delete(roomCode);
        for (const socket of [room.creator, room.peer]) {
          if (socket) {
            socket.roomCode = null;
            if (socket !== ws) {
              sendError(socket, "ROOM_EXPIRED", "Room expired due to TTL limit.");
            }
          }
        }
        sendError(ws, "ROOM_EXPIRED", `Room "${roomCode}" has expired.`);
        return;
      }

      if (ws.roomCode === roomCode) {
        sendError(
          ws,
          "ALREADY_IN_ROOM",
          `You are already connected to room "${roomCode}".`
        );
        return;
      }

      if (getPeerCount(room) >= MAX_PEERS_PER_ROOM) {
        sendError(
          ws,
          "ROOM_FULL",
          `Room "${roomCode}" already has the maximum of 2 peers.`
        );
        return;
      }

      if (ws.roomCode) {
        leaveCurrentRoom(ws);
      }

      if (!room.peer) {
        room.peer = ws;
      } else {
        room.creator = ws;
      }

      ws.roomCode = roomCode;
      room.lastActivityAt = now;

      const peerCount = getPeerCount(room);
      const otherPeer = getOtherPeer(room, ws);

      sendJson(ws, {
        type: "room-joined",
        roomCode,
        peerCount,
        expiresAt: room.expiresAt,
      });
      sendJson(otherPeer, {
        type: "peer-joined",
        peerCount,
      });
      return;
    }

    case "signal": {
      if (!ws.roomCode) {
        sendError(ws, "NOT_IN_ROOM", "Join or create a room before signaling.");
        return;
      }

      const room = rooms.get(ws.roomCode);
      if (!room || now >= room.expiresAt) {
        if (room) {
          rooms.delete(ws.roomCode);
        }
        ws.roomCode = null;
        sendError(ws, "ROOM_EXPIRED", "Room is no longer active.");
        return;
      }

      room.lastActivityAt = now;
      const otherPeer = getOtherPeer(room, ws);
      if (!otherPeer) {
        sendError(ws, "NO_PEER", "No peer is currently connected in this room.");
        return;
      }

      sendJson(otherPeer, {
        type: "signal",
        payload: message.payload,
      });
      return;
    }

    case "leave-room": {
      leaveCurrentRoom(ws);
      return;
    }

    default: {
      sendError(
        ws,
        "UNKNOWN_TYPE",
        `Unsupported message type: "${String(type)}".`
      );
    }
  }
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  const origin = req.headers.origin;
  const corsOrigin = resolveCorsOrigin(origin);

  const setCorsHeaders = () => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    if (corsOrigin) {
      res.setHeader("Access-Control-Allow-Origin", corsOrigin);
    }
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  };

  if (urlPath === "/healthz" || urlPath === "/health") {
    setCorsHeaders();
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "GET") {
      const uptimeSec = Math.max(0, Math.floor((Date.now() - STARTED_AT_MS) / 1000));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "ok",
          uptimeSec,
          activeRooms: rooms.size,
        })
      );
      return;
    }
    res.writeHead(405, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
});

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: MAX_PAYLOAD_BYTES,
});

server.on("upgrade", (req, socket, head) => {
  const origin = req.headers.origin;
  if (!isOriginAllowed(origin)) {
    socket.write("HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\n\r\nForbidden origin\n");
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws.roomCode = null;
  ws.msgTimestamps = [];

  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("message", (rawData) => {
    if (isRateLimited(ws)) {
      sendError(
        ws,
        "RATE_LIMITED",
        `Rate limit exceeded (${MAX_MESSAGES_PER_MIN} messages/minute).`
      );
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(rawData.toString("utf8"));
    } catch {
      sendError(ws, "INVALID_MESSAGE", "Malformed JSON message.");
      return;
    }

    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      typeof parsed.type !== "string"
    ) {
      sendError(
        ws,
        "INVALID_MESSAGE",
        'Message must be a JSON object with a string "type" field.'
      );
      return;
    }

    handleMessage(ws, parsed);
  });

  ws.on("close", () => {
    leaveCurrentRoom(ws);
  });

  ws.on("error", (err) => {
    console.error("[ws] Socket error:", err.message);
    leaveCurrentRoom(ws);
  });
});

const cleanupInterval = setInterval(cleanupExpiredRooms, CLEANUP_INTERVAL_MS);
cleanupInterval.unref();

const heartbeatInterval = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      leaveCurrentRoom(ws);
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, HEARTBEAT_INTERVAL_MS);
heartbeatInterval.unref();

let shuttingDown = false;
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[server] Received ${signal}, shutting down gracefully...`);

  clearInterval(cleanupInterval);
  clearInterval(heartbeatInterval);

  for (const ws of wss.clients) {
    try {
      ws.close(1001, "Server shutting down");
    } catch {
      ws.terminate();
    }
  }

  rooms.clear();

  const forceExitTimer = setTimeout(() => {
    console.error("[server] Force exiting after shutdown timeout.");
    process.exit(1);
  }, 5000);
  forceExitTimer.unref();

  wss.close(() => {
    server.close(() => {
      console.log("[server] Shutdown complete.");
      process.exit(0);
    });
  });
}

process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));

server.listen(PORT, () => {
  const originPolicy = ALLOW_ANY_ORIGIN
    ? "permissive (dev default)"
    : ALLOWED_ORIGINS.join(", ");
  console.log(
    `[server] Zero-Trace signaling server listening on http://localhost:${PORT} (origins: ${originPolicy}, maxPayloadBytes: ${MAX_PAYLOAD_BYTES}, roomTtlMs: ${ROOM_TTL_MS})`
  );
});
