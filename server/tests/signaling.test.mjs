import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.resolve(__dirname, "../src/index.js");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealthz(baseUrl, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) return await res.json();
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms`);
}

async function startServer(extraEnv = {}) {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  const child = spawn(process.execPath, [SERVER_ENTRY], {
    env: {
      ...process.env,
      PORT: String(port),
      ROOM_TTL_MS: "60000",
      MAX_MESSAGES_PER_MIN: "120",
      MAX_PAYLOAD_BYTES: "65536",
      ALLOWED_ORIGINS: "",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  await waitForHealthz(baseUrl);

  const stop = async () => {
    if (child.exitCode !== null) return;
    await new Promise((resolve) => {
      child.once("exit", resolve);
      child.kill("SIGTERM");
    });
  };

  return { port, baseUrl, wsUrl, child, stop };
}

function connectWs(url, options = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, options);
    const queue = [];
    const waiters = [];

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8"));
      if (waiters.length > 0) {
        const next = waiters.shift();
        next.resolve(msg);
      } else {
        queue.push(msg);
      }
    });

    const nextMessage = (timeoutMs = 3000) => {
      if (queue.length > 0) {
        return Promise.resolve(queue.shift());
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(entry);
          if (idx >= 0) waiters.splice(idx, 1);
          rej(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
        }, timeoutMs);
        const entry = {
          resolve: (val) => {
            clearTimeout(timer);
            res(val);
          },
        };
        waiters.push(entry);
      });
    };

    const closeClean = () =>
      new Promise((res) => {
        if (ws.readyState === WebSocket.CLOSED) return res();
        ws.once("close", res);
        ws.close();
      });

    ws.once("open", () => resolve({ ws, nextMessage, closeClean }));
    ws.once("error", reject);
  });
}

test("GET /healthz returns aggregate status without leaking metadata", async () => {
  const srv = await startServer();
  try {
    const res = await fetch(`${srv.baseUrl}/healthz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    const body = await res.json();
    assert.equal(body.status, "ok");
    assert.equal(typeof body.uptimeSec, "number");
    assert.ok(body.uptimeSec >= 0);
    assert.equal(body.activeRooms, 0);
    assert.deepEqual(Object.keys(body).sort(), ["activeRooms", "status", "uptimeSec"]);
  } finally {
    await srv.stop();
  }
});

test("room create, join, 3rd peer rejection, SDP/ICE relay, and disconnect cleanup", async () => {
  const srv = await startServer();
  let creator;
  let joiner;
  let third;

  try {
    creator = await connectWs(srv.wsUrl);
    creator.ws.send(JSON.stringify({ type: "create-room" }));
    const created = await creator.nextMessage();
    assert.equal(created.type, "room-created");
    assert.match(created.roomCode, /^[A-Z2-9]{6}$/);
    assert.equal(typeof created.expiresAt, "number");

    const healthDuring = await (await fetch(`${srv.baseUrl}/healthz`)).json();
    assert.equal(healthDuring.activeRooms, 1);
    assert.equal(JSON.stringify(healthDuring).includes(created.roomCode), false);

    // Second peer joins
    joiner = await connectWs(srv.wsUrl);
    joiner.ws.send(JSON.stringify({ type: "join-room", roomCode: created.roomCode }));
    const joined = await joiner.nextMessage();
    const peerJoined = await creator.nextMessage();
    assert.equal(joined.type, "room-joined");
    assert.equal(joined.roomCode, created.roomCode);
    assert.equal(joined.peerCount, 2);
    assert.equal(peerJoined.type, "peer-joined");
    assert.equal(peerJoined.peerCount, 2);

    // Third peer rejected with ROOM_FULL
    third = await connectWs(srv.wsUrl);
    third.ws.send(JSON.stringify({ type: "join-room", roomCode: created.roomCode }));
    const rejected = await third.nextMessage();
    assert.equal(rejected.type, "error");
    assert.equal(rejected.code, "ROOM_FULL");

    // Bidirectional SDP / ICE signaling relay
    const offerPayload = { kind: "offer", sdp: { type: "offer", sdp: "v=0\r\n" } };
    joiner.ws.send(JSON.stringify({ type: "signal", payload: offerPayload }));
    const relayedOffer = await creator.nextMessage();
    assert.equal(relayedOffer.type, "signal");
    assert.deepEqual(relayedOffer.payload, offerPayload);

    const icePayload = { kind: "ice", candidate: { candidate: "candidate:1 1 udp 123" } };
    creator.ws.send(JSON.stringify({ type: "signal", payload: icePayload }));
    const relayedIce = await joiner.nextMessage();
    assert.equal(relayedIce.type, "signal");
    assert.deepEqual(relayedIce.payload, icePayload);

    // Joiner disconnects -> creator gets peer-left, room stays until creator disconnects
    await joiner.closeClean();
    joiner = null;
    const peerLeft = await creator.nextMessage();
    assert.equal(peerLeft.type, "peer-left");
    assert.equal(peerLeft.peerCount, 1);

    // Creator disconnects -> room cleaned up immediately
    await creator.closeClean();
    creator = null;

    await new Promise((r) => setTimeout(r, 80));
    const healthAfter = await (await fetch(`${srv.baseUrl}/healthz`)).json();
    assert.equal(healthAfter.activeRooms, 0);
  } finally {
    await Promise.all([
      creator?.closeClean(),
      joiner?.closeClean(),
      third?.closeClean(),
    ]);
    await srv.stop();
  }
});

test("ALLOWED_ORIGINS strictly blocks disallowed origins when configured", async () => {
  const srv = await startServer({
    ALLOWED_ORIGINS: "https://allowed.example.com,http://localhost:8080",
  });
  let allowedClient;
  try {
    await assert.rejects(
      () =>
        connectWs(srv.wsUrl, {
          headers: { Origin: "https://evil.example.com" },
        }),
      /403/
    );

    allowedClient = await connectWs(srv.wsUrl, {
      headers: { Origin: "https://allowed.example.com" },
    });
    allowedClient.ws.send(JSON.stringify({ type: "create-room" }));
    const created = await allowedClient.nextMessage();
    assert.equal(created.type, "room-created");
  } finally {
    await allowedClient?.closeClean();
    await srv.stop();
  }
});

test("MAX_PAYLOAD_BYTES rejects oversized signaling frames", async () => {
  const srv = await startServer({ MAX_PAYLOAD_BYTES: "256" });
  let client;
  try {
    client = await connectWs(srv.wsUrl);
    const closePromise = new Promise((resolve) => {
      client.ws.once("close", (code) => resolve(code));
    });
    client.ws.send(
      JSON.stringify({ type: "signal", payload: "x".repeat(1024) })
    );
    const closeCode = await closePromise;
    assert.equal(closeCode, 1009);
  } finally {
    await client?.closeClean();
    await srv.stop();
  }
});
