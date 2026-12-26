import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_ENTRY = path.resolve(__dirname, "../src/index.js");
const ROOM_PAIRS = 25; // 50 concurrent WebSocket clients
const OVERALL_TIMEOUT_MS = 30_000;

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

function readProcessRssMb(pid) {
  if (!pid) return null;
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
    const match = status.match(/^VmRSS:\s+(\d+)\s+kB$/m);
    if (!match) return null;
    return Number(match[1]) / 1024;
  } catch {
    return null;
  }
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  const idx = Math.max(0, Math.min(sorted.length - 1, rank));
  return sorted[idx];
}

function formatMs(val) {
  return `${val.toFixed(2)} ms`;
}

function formatMb(val) {
  return val === null ? "n/a" : `${val.toFixed(2)} MiB`;
}

async function waitForHealthz(baseUrl, timeoutMs = 6_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) return await res.json();
    } catch {
      // Server still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/healthz`);
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue = [];
    const waiters = [];

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString("utf8"));
      } catch (err) {
        if (waiters.length > 0) waiters.shift().reject(err);
        return;
      }
      const receivedAt = performance.now();
      if (waiters.length > 0) {
        waiters.shift().resolve({ msg, receivedAt });
      } else {
        queue.push({ msg, receivedAt });
      }
    });

    const nextMessage = (timeoutMs = 5_000) => {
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
        }, 1_500);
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

async function waitForZeroRooms(baseUrl, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs;
  let lastBody = null;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/healthz`);
    lastBody = await res.json();
    if (lastBody.activeRooms === 0) return lastBody;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return lastBody;
}

async function main() {
  const safetyTimer = setTimeout(() => {
    console.error(`[bench] FAILED: exceeded ${OVERALL_TIMEOUT_MS}ms safety timeout`);
    process.exit(1);
  }, OVERALL_TIMEOUT_MS);
  safetyTimer.unref();

  let child = null;
  const clients = [];

  try {
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const wsUrl = `ws://127.0.0.1:${port}/ws`;

    child = spawn(process.execPath, [SERVER_ENTRY], {
      env: {
        ...process.env,
        PORT: String(port),
        ROOM_TTL_MS: "60000",
        MAX_PAYLOAD_BYTES: "65536",
        MAX_MESSAGES_PER_MIN: "120",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.resume();
    let stderrBuf = "";
    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
    });

    const initialHealth = await waitForHealthz(baseUrl);
    assert.equal(initialHealth.activeRooms, 0, "Expected 0 active rooms at boot");
    const rssBeforeMb = readProcessRssMb(child.pid);

    const benchStart = performance.now();

    // Phase 1: Create 25 rooms concurrently.
    const createLatencies = [];
    const pairs = await Promise.all(
      Array.from({ length: ROOM_PAIRS }, async (_, idx) => {
        const creator = await connectWs(wsUrl);
        clients.push(creator);
        const t0 = performance.now();
        creator.ws.send(JSON.stringify({ type: "create-room" }));
        const { msg, receivedAt } = await creator.nextMessage();
        assert.equal(msg.type, "room-created");
        assert.match(msg.roomCode, /^[A-Z2-9]{6}$/);
        createLatencies.push(receivedAt - t0);
        return { idx, roomCode: msg.roomCode, creator, joiner: null };
      })
    );

    // Phase 2: Join all 25 rooms concurrently (50 active sockets).
    const joinLatencies = [];
    await Promise.all(
      pairs.map(async (pair) => {
        const joiner = await connectWs(wsUrl);
        pair.joiner = joiner;
        clients.push(joiner);
        const t0 = performance.now();
        joiner.ws.send(
          JSON.stringify({ type: "join-room", roomCode: pair.roomCode })
        );
        const [{ msg: joined, receivedAt }, { msg: peerJoined }] =
          await Promise.all([
            joiner.nextMessage(),
            pair.creator.nextMessage(),
          ]);
        assert.equal(joined.type, "room-joined");
        assert.equal(joined.peerCount, 2);
        assert.equal(peerJoined.type, "peer-joined");
        assert.equal(peerJoined.peerCount, 2);
        joinLatencies.push(receivedAt - t0);
      })
    );

    const midHealth = await (await fetch(`${baseUrl}/healthz`)).json();
    assert.equal(
      midHealth.activeRooms,
      ROOM_PAIRS,
      `Expected ${ROOM_PAIRS} active rooms during load`
    );

    // Phase 3: Exchange dummy SDP offer, answer, and ICE candidate per pair.
    const relayLatencies = [];
    await Promise.all(
      pairs.map(async (pair) => {
        const offer = {
          kind: "offer",
          sdp: { type: "offer", sdp: `v=0\r\no=- ${pair.idx} 2 IN IP4 127.0.0.1\r\n` },
        };
        const tOffer = performance.now();
        pair.joiner.ws.send(JSON.stringify({ type: "signal", payload: offer }));
        const offerRes = await pair.creator.nextMessage();
        assert.equal(offerRes.msg.type, "signal");
        assert.deepEqual(offerRes.msg.payload, offer);
        relayLatencies.push(offerRes.receivedAt - tOffer);

        const answer = {
          kind: "answer",
          sdp: { type: "answer", sdp: `v=0\r\no=- ${pair.idx} 3 IN IP4 127.0.0.1\r\n` },
        };
        const tAnswer = performance.now();
        pair.creator.ws.send(JSON.stringify({ type: "signal", payload: answer }));
        const answerRes = await pair.joiner.nextMessage();
        assert.equal(answerRes.msg.type, "signal");
        assert.deepEqual(answerRes.msg.payload, answer);
        relayLatencies.push(answerRes.receivedAt - tAnswer);

        const ice = {
          kind: "ice",
          candidate: { candidate: `candidate:${pair.idx} 1 udp 2122260223 127.0.0.1 50000 typ host` },
        };
        const tIce = performance.now();
        pair.joiner.ws.send(JSON.stringify({ type: "signal", payload: ice }));
        const iceRes = await pair.creator.nextMessage();
        assert.equal(iceRes.msg.type, "signal");
        assert.deepEqual(iceRes.msg.payload, ice);
        relayLatencies.push(iceRes.receivedAt - tIce);
      })
    );

    const rssPeakMb = readProcessRssMb(child.pid);
    const totalDurationMs = performance.now() - benchStart;

    // Phase 4: Disconnect all clients and verify zero leaked rooms.
    await Promise.all(clients.map((c) => c.closeClean()));
    clients.length = 0;

    const afterHealth = await waitForZeroRooms(baseUrl);
    assert.equal(
      afterHealth.activeRooms,
      0,
      `Expected activeRooms === 0 after disconnect, got ${afterHealth.activeRooms}`
    );
    const rssAfterMb = readProcessRssMb(child.pid);
    const rssDeltaPeak =
      rssBeforeMb !== null && rssPeakMb !== null ? rssPeakMb - rssBeforeMb : null;
    const rssDeltaAfter =
      rssBeforeMb !== null && rssAfterMb !== null ? rssAfterMb - rssBeforeMb : null;

    console.log("# Signaling Concurrency & Zero-Leak Benchmark");
    console.log("");
    console.log(
      `Simulated **${ROOM_PAIRS} concurrent room pairs** (${ROOM_PAIRS * 2} WebSocket clients), ` +
        `${relayLatencies.length} SDP/ICE relays, total runtime **${formatMs(totalDurationMs)}**.`
    );
    console.log("");
    console.log("| Metric | Value |");
    console.log("| --- | --- |");
    console.log(`| Concurrent pairs / sockets | ${ROOM_PAIRS} pairs / ${ROOM_PAIRS * 2} WS clients |`);
    console.log(`| Active rooms at peak | ${midHealth.activeRooms} |`);
    console.log(`| Create room latency (p50 / p95) | ${formatMs(percentile(createLatencies, 50))} / ${formatMs(percentile(createLatencies, 95))} |`);
    console.log(`| Join room latency (p50 / p95) | ${formatMs(percentile(joinLatencies, 50))} / ${formatMs(percentile(joinLatencies, 95))} |`);
    console.log(`| SDP/ICE relay latency (p50 / p95) | ${formatMs(percentile(relayLatencies, 50))} / ${formatMs(percentile(relayLatencies, 95))} |`);
    console.log(`| Active rooms after disconnect | ${afterHealth.activeRooms} (verified 0) |`);
    console.log(`| Server RSS (boot / peak / post) | ${formatMb(rssBeforeMb)} / ${formatMb(rssPeakMb)} / ${formatMb(rssAfterMb)} |`);
    console.log(
      `| Server RSS delta (peak / post) | ${rssDeltaPeak === null ? "n/a" : `+${rssDeltaPeak.toFixed(2)} MiB`} / ${rssDeltaAfter === null ? "n/a" : `${rssDeltaAfter >= 0 ? "+" : ""}${rssDeltaAfter.toFixed(2)} MiB`} |`
    );
    console.log("");
    console.log(
      "Note: RSS is sampled from `/proc/<pid>/status` (`VmRSS`) on Linux without adding heap introspection to `/healthz`, preserving the aggregate-only health contract."
    );

    if (stderrBuf.trim()) {
      console.warn("[bench] note: server stderr was non-empty:", stderrBuf.trim());
    }
  } finally {
    await Promise.all(clients.map((c) => c.closeClean()));
    await stopChild(child);
    clearTimeout(safetyTimer);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[bench] FAILED:", err?.message || err);
    process.exit(1);
  });
