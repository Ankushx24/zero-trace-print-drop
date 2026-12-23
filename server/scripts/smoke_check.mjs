import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.resolve(__dirname, "../src/index.js");
const ALLOWED_ORIGIN = "https://smoke-allowed.example.com";
const DISALLOWED_ORIGIN = "https://smoke-blocked.example.com";
const OVERALL_TIMEOUT_MS = 15_000;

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

async function waitForHealthz(baseUrl, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) {
        return res;
      }
    } catch {
      // Server still booting
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/healthz`);
}

function connectWs(url, origin) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: origin ? { Origin: origin } : undefined,
    });
    const queue = [];
    const waiters = [];

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString("utf8"));
      } catch (err) {
        if (waiters.length > 0) {
          waiters.shift().reject(err);
        }
        return;
      }
      if (waiters.length > 0) {
        waiters.shift().resolve(msg);
      } else {
        queue.push(msg);
      }
    });

    const nextMessage = (timeoutMs = 3_000) => {
      if (queue.length > 0) {
        return Promise.resolve(queue.shift());
      }
      return new Promise((res, rej) => {
        const entry = {
          resolve: (value) => {
            clearTimeout(timer);
            res(value);
          },
          reject: (err) => {
            clearTimeout(timer);
            rej(err);
          },
        };
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(entry);
          if (idx >= 0) waiters.splice(idx, 1);
          rej(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
        }, timeoutMs);
        waiters.push(entry);
      });
    };

    const closeClean = () =>
      new Promise((res) => {
        if (ws.readyState === WebSocket.CLOSED) return res();
        const timer = setTimeout(() => {
          try {
            ws.terminate();
          } catch {
            // ignore
          }
          res();
        }, 1_000);
        timer.unref();
        ws.once("close", () => {
          clearTimeout(timer);
          res();
        });
        ws.close();
      });

    ws.once("open", () => resolve({ ws, nextMessage, closeClean }));
    ws.once("error", reject);
  });
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  await new Promise((resolve) => {
    const forceTimer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      resolve();
    }, 2_000);
    forceTimer.unref();
    child.once("exit", () => {
      clearTimeout(forceTimer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}

async function main() {
  const safetyTimer = setTimeout(() => {
    console.error(`[smoke] FAILED: exceeded ${OVERALL_TIMEOUT_MS}ms safety timeout`);
    process.exit(1);
  }, OVERALL_TIMEOUT_MS);
  safetyTimer.unref();

  let child = null;
  let creator = null;
  let joiner = null;
  let third = null;

  try {
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    child = spawn(process.execPath, [SERVER_ENTRY], {
      env: {
        ...process.env,
        PORT: String(port),
        ALLOWED_ORIGINS: ALLOWED_ORIGIN,
        ROOM_TTL_MS: "60000",
        MAX_PAYLOAD_BYTES: "65536",
        MAX_MESSAGES_PER_MIN: "120",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    // Drain stdio so buffers never stall the child process.
    child.stdout.resume();
    let stderrBuf = "";
    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
    });

    // 1. Health check (200 + aggregate-only JSON)
    const healthRes = await waitForHealthz(baseUrl);
    assert.equal(healthRes.status, 200, "Expected GET /healthz to return 200");
    assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
    const healthBody = await healthRes.json();
    assert.equal(healthBody.status, "ok");
    assert.equal(typeof healthBody.uptimeSec, "number");
    assert.equal(typeof healthBody.activeRooms, "number");
    assert.deepEqual(
      Object.keys(healthBody).sort(),
      ["activeRooms", "status", "uptimeSec"],
      "Expected aggregate-only keys from /healthz"
    );
    console.log("[smoke] PASS: GET /healthz aggregate-only 200");

    // 2. Disallowed origin rejection
    await assert.rejects(
      () => connectWs(wsUrl, DISALLOWED_ORIGIN),
      /403/,
      "Expected disallowed origin to be rejected with HTTP 403"
    );
    console.log("[smoke] PASS: disallowed origin rejected (403)");

    // 3. Create room + join room (allowed origin)
    creator = await connectWs(wsUrl, ALLOWED_ORIGIN);
    creator.ws.send(JSON.stringify({ type: "create-room" }));
    const created = await creator.nextMessage();
    assert.equal(created.type, "room-created");
    assert.match(created.roomCode, /^[A-Z2-9]{6}$/);

    joiner = await connectWs(wsUrl, ALLOWED_ORIGIN);
    joiner.ws.send(JSON.stringify({ type: "join-room", roomCode: created.roomCode }));
    const joined = await joiner.nextMessage();
    const peerJoined = await creator.nextMessage();
    assert.equal(joined.type, "room-joined");
    assert.equal(joined.peerCount, 2);
    assert.equal(peerJoined.type, "peer-joined");
    assert.equal(peerJoined.peerCount, 2);
    console.log("[smoke] PASS: room create & join");

    // 4. SDP/ICE relay delivery
    const offerPayload = {
      kind: "offer",
      sdp: { type: "offer", sdp: "v=0\r\n" },
    };
    joiner.ws.send(JSON.stringify({ type: "signal", payload: offerPayload }));
    const relayedOffer = await creator.nextMessage();
    assert.equal(relayedOffer.type, "signal");
    assert.deepEqual(relayedOffer.payload, offerPayload);

    const icePayload = {
      kind: "ice",
      candidate: { candidate: "candidate:1 1 udp 123" },
    };
    creator.ws.send(JSON.stringify({ type: "signal", payload: icePayload }));
    const relayedIce = await joiner.nextMessage();
    assert.equal(relayedIce.type, "signal");
    assert.deepEqual(relayedIce.payload, icePayload);
    console.log("[smoke] PASS: SDP & ICE relay delivery");

    // 5. Third peer rejected (ROOM_FULL)
    third = await connectWs(wsUrl, ALLOWED_ORIGIN);
    third.ws.send(JSON.stringify({ type: "join-room", roomCode: created.roomCode }));
    const rejected = await third.nextMessage();
    assert.equal(rejected.type, "error");
    assert.equal(rejected.code, "ROOM_FULL");
    console.log("[smoke] PASS: 3rd peer rejected (ROOM_FULL)");

    // 6. Disconnect both peers & verify cleanup
    await joiner.closeClean();
    joiner = null;
    const peerLeft = await creator.nextMessage();
    assert.equal(peerLeft.type, "peer-left");
    assert.equal(peerLeft.peerCount, 1);

    await creator.closeClean();
    creator = null;

    await new Promise((resolve) => setTimeout(resolve, 100));
    const afterRes = await fetch(`${baseUrl}/healthz`);
    const afterBody = await afterRes.json();
    assert.equal(afterBody.activeRooms, 0, "Expected room cleanup after disconnect");
    console.log("[smoke] PASS: peer disconnect cleanup");

    if (stderrBuf.trim()) {
      console.warn("[smoke] note: server stderr was non-empty:", stderrBuf.trim());
    }
    console.log("[smoke] ALL CHECKS PASSED");
  } finally {
    await Promise.all([
      third?.closeClean(),
      joiner?.closeClean(),
      creator?.closeClean(),
    ]);
    await stopChild(child);
    clearTimeout(safetyTimer);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[smoke] FAILED:", err?.message || err);
    process.exit(1);
  });
