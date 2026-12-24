import assert from "node:assert/strict";
import WebSocket from "ws";

const DEFAULT_TIMEOUT_MS = 45_000;
const RETRY_DELAY_MS = 1_500;
const EXPECTED_HEALTH_KEYS = ["activeRooms", "status", "uptimeSec"];

function printUsage() {
  console.log(`Usage:
  node scripts/verify_live.mjs --api <https-url> [--ws <wss-url>] [--origin <frontend-https-url>]

Options:
  --api <url>      Required base HTTP(S) URL of the signaling server (e.g. https://signal.example.com)
  --ws <url>       Optional WS(S) signaling URL (defaults to ws(s)://<api-host><api-path>/ws)
  --origin <url>   Optional browser Origin header sent for /healthz and WebSocket handshakes
  -h, --help       Show this help message`);
}

function parseArgs(argv) {
  const args = { api: "", ws: "", origin: "", help: false };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "-h" || token === "--help") {
      args.help = true;
      continue;
    }

    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      const key = token.slice(0, eqIdx);
      const value = token.slice(eqIdx + 1);
      if (key === "--api") args.api = value.trim();
      else if (key === "--ws") args.ws = value.trim();
      else if (key === "--origin") args.origin = value.trim();
      else throw new Error(`Unknown flag: ${key}`);
      continue;
    }

    if (token === "--api" || token === "--ws" || token === "--origin") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error(`Missing value for flag ${token}`);
      }
      if (token === "--api") args.api = next.trim();
      else if (token === "--ws") args.ws = next.trim();
      else if (token === "--origin") args.origin = next.trim();
      i += 1;
      continue;
    }

    throw new Error(`Unexpected argument: ${token}`);
  }

  return args;
}

function normalizeHttpBaseUrl(rawApi) {
  if (!rawApi) {
    throw new Error("Missing required flag: --api <https-url>");
  }
  let parsed;
  try {
    parsed = new URL(rawApi);
  } catch {
    throw new Error(`Invalid --api URL: "${rawApi}". Expected e.g. https://signal.example.com`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`--api must use https:// or http:// (got "${parsed.protocol}")`);
  }
  parsed.search = "";
  parsed.hash = "";
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  return parsed;
}

function resolveWsUrl(rawWs, apiUrl) {
  if (rawWs) {
    let parsed;
    try {
      parsed = new URL(rawWs);
    } catch {
      throw new Error(`Invalid --ws URL: "${rawWs}". Expected e.g. wss://signal.example.com/ws`);
    }
    if (parsed.protocol !== "wss:" && parsed.protocol !== "ws:") {
      throw new Error(`--ws must use wss:// or ws:// (got "${parsed.protocol}")`);
    }
    return parsed.toString();
  }

  const derived = new URL(apiUrl.toString());
  derived.protocol = apiUrl.protocol === "https:" ? "wss:" : "ws:";
  const basePath = apiUrl.pathname.replace(/\/+$/, "");
  derived.pathname = `${basePath}/ws`;
  derived.search = "";
  derived.hash = "";
  return derived.toString();
}

function normalizeOrigin(rawOrigin) {
  if (!rawOrigin) return "";
  let parsed;
  try {
    parsed = new URL(rawOrigin);
  } catch {
    throw new Error(`Invalid --origin URL: "${rawOrigin}". Expected e.g. https://app.example.com`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`--origin must use https:// or http:// (got "${parsed.protocol}")`);
  }
  return parsed.origin;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function checkHealthz(healthUrl, origin, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  let attempt = 0;

  while (Date.now() < deadline) {
    attempt += 1;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);

    try {
      const headers = origin ? { Origin: origin } : undefined;
      const res = await fetch(healthUrl, {
        method: "GET",
        headers,
        signal: controller.signal,
      });

      if (res.status === 502 || res.status === 503 || res.status === 504) {
        lastError = new Error(
          `GET ${healthUrl} returned HTTP ${res.status} (server may still be waking from cold start)`
        );
      } else if (res.status !== 200) {
        throw new Error(
          `GET ${healthUrl} returned HTTP ${res.status}. Verify --api points to the signaling server base URL.`
        );
      } else {
        const contentType = res.headers.get("content-type") || "";
        assert.ok(
          contentType.includes("application/json"),
          `Expected JSON content-type from ${healthUrl}, got "${contentType || "none"}"`
        );

        const nosniff = res.headers.get("x-content-type-options");
        assert.equal(
          nosniff,
          "nosniff",
          `Expected x-content-type-options: nosniff from ${healthUrl}, got "${nosniff || "none"}"`
        );

        const body = await res.json();
        assert.ok(
          body && typeof body === "object" && !Array.isArray(body),
          `Expected JSON object from ${healthUrl}`
        );

        const keys = Object.keys(body).sort();
        assert.deepEqual(
          keys,
          EXPECTED_HEALTH_KEYS,
          `Expected aggregate-only keys [${EXPECTED_HEALTH_KEYS.join(", ")}] from /healthz, got [${keys.join(", ")}]`
        );
        assert.equal(body.status, "ok", `Expected status === "ok", got ${JSON.stringify(body.status)}`);
        assert.ok(
          typeof body.uptimeSec === "number" && Number.isFinite(body.uptimeSec) && body.uptimeSec >= 0,
          `Expected non-negative numeric uptimeSec, got ${JSON.stringify(body.uptimeSec)}`
        );
        assert.ok(
          typeof body.activeRooms === "number" && Number.isInteger(body.activeRooms) && body.activeRooms >= 0,
          `Expected non-negative integer activeRooms, got ${JSON.stringify(body.activeRooms)}`
        );

        return { body, attempt };
      }
    } catch (err) {
      if (err?.name === "AssertionError" || String(err?.message || "").includes("returned HTTP")) {
        throw err;
      }
      lastError =
        err?.name === "AbortError"
          ? new Error(`Timed out waiting for ${healthUrl} after ${Math.round(timeoutMs / 1000)}s`)
          : err;
    } finally {
      clearTimeout(timer);
    }

    const waitMs = Math.min(RETRY_DELAY_MS, Math.max(0, deadline - Date.now()));
    if (waitMs > 0) {
      await sleep(waitMs);
    }
  }

  throw new Error(
    `Health check failed after ${Math.round(timeoutMs / 1000)}s (${attempt} attempt(s)). ` +
      `Last error: ${lastError?.message || "unknown error"}. ` +
      `If the host uses a sleeping free tier, retry shortly or confirm the service is deployed and running.`
  );
}

function connectWs(wsUrl, origin, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ws = new WebSocket(wsUrl, {
      handshakeTimeout: timeoutMs,
      headers: origin ? { Origin: origin } : undefined,
    });

    const queue = [];
    const waiters = [];

    const fail = (err) => {
      if (settled) return;
      settled = true;
      try {
        ws.terminate();
      } catch {
        // ignore
      }
      reject(err);
    };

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

    ws.once("unexpected-response", (_req, res) => {
      const code = res?.statusCode;
      if (code === 403) {
        fail(
          new Error(
            `WebSocket handshake rejected with HTTP 403 Forbidden for origin "${origin || "(none)"}". ` +
              `Check ALLOWED_ORIGINS on the signaling server matches your --origin value exactly (no trailing slash).`
          )
        );
        return;
      }
      fail(
        new Error(
          `WebSocket handshake failed with HTTP ${code ?? "unknown"} at ${wsUrl}. ` +
            `Confirm --ws points to a valid WebSocket endpoint.`
        )
      );
    });

    ws.once("error", (err) => {
      fail(
        new Error(
          `WebSocket connection error for ${wsUrl}: ${err?.message || err}. ` +
            `Verify TLS certificates, URL scheme (wss://), and server availability.`
        )
      );
    });

    const nextMessage = (msgTimeoutMs = 15_000) => {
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
          rej(new Error(`Timed out waiting for WebSocket message after ${msgTimeoutMs}ms`));
        }, msgTimeoutMs);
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
        }, 3_000);
        timer.unref();
        ws.once("close", () => {
          clearTimeout(timer);
          res();
        });
        ws.close(1000, "verify_live complete");
      });

    ws.once("open", () => {
      if (settled) return;
      settled = true;
      resolve({ ws, nextMessage, closeClean });
    });
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  const apiUrl = normalizeHttpBaseUrl(args.api);
  const healthUrl = `${apiUrl.toString().replace(/\/+$/, "")}/healthz`;
  const wsUrl = resolveWsUrl(args.ws, apiUrl);
  const origin = normalizeOrigin(args.origin);

  const safetyTimer = setTimeout(() => {
    console.error(`[verify_live] FAILED: exceeded ${DEFAULT_TIMEOUT_MS / 1000}s overall timeout`);
    process.exit(1);
  }, DEFAULT_TIMEOUT_MS + 15_000);
  safetyTimer.unref();

  let creator = null;
  let joiner = null;

  try {
    console.log(`[verify_live] Checking ${healthUrl} (timeout: ${DEFAULT_TIMEOUT_MS / 1000}s)`);
    if (origin) {
      console.log(`[verify_live] Using Origin: ${origin}`);
    }

    const { body: healthBody, attempt } = await checkHealthz(
      healthUrl,
      origin,
      DEFAULT_TIMEOUT_MS
    );
    console.log(
      `[verify_live] PASS: GET /healthz 200 (attempt ${attempt}) — status=${healthBody.status}, uptimeSec=${healthBody.uptimeSec}, activeRooms=${healthBody.activeRooms}`
    );

    console.log(`[verify_live] Connecting two WebSocket peers to ${wsUrl}`);
    creator = await connectWs(wsUrl, origin, DEFAULT_TIMEOUT_MS);
    creator.ws.send(JSON.stringify({ type: "create-room" }));
    const created = await creator.nextMessage();
    assert.equal(created.type, "room-created", `Expected room-created, got ${JSON.stringify(created)}`);
    assert.match(created.roomCode, /^[A-Z2-9]{6}$/, "Expected 6-character unambiguous room code");

    joiner = await connectWs(wsUrl, origin, DEFAULT_TIMEOUT_MS);
    joiner.ws.send(JSON.stringify({ type: "join-room", roomCode: created.roomCode }));
    const joined = await joiner.nextMessage();
    const peerJoined = await creator.nextMessage();
    assert.equal(joined.type, "room-joined", `Expected room-joined, got ${JSON.stringify(joined)}`);
    assert.equal(joined.peerCount, 2, `Expected peerCount=2 on room-joined, got ${joined.peerCount}`);
    assert.equal(peerJoined.type, "peer-joined", `Expected peer-joined, got ${JSON.stringify(peerJoined)}`);
    assert.equal(peerJoined.peerCount, 2, `Expected peerCount=2 on peer-joined, got ${peerJoined.peerCount}`);
    console.log("[verify_live] PASS: WebSocket handshake, room create & join");

    const dummyOffer = {
      kind: "offer",
      sdp: { type: "offer", sdp: "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=-\r\n" },
    };
    joiner.ws.send(JSON.stringify({ type: "signal", payload: dummyOffer }));
    const relayedOffer = await creator.nextMessage();
    assert.equal(relayedOffer.type, "signal", `Expected signal relay, got ${JSON.stringify(relayedOffer)}`);
    assert.deepEqual(relayedOffer.payload, dummyOffer, "Relayed SDP offer payload mismatch");

    const dummyIce = {
      kind: "ice",
      candidate: { candidate: "candidate:0 1 UDP 2122252543 192.0.2.1 50000 typ host" },
    };
    creator.ws.send(JSON.stringify({ type: "signal", payload: dummyIce }));
    const relayedIce = await joiner.nextMessage();
    assert.equal(relayedIce.type, "signal", `Expected signal relay, got ${JSON.stringify(relayedIce)}`);
    assert.deepEqual(relayedIce.payload, dummyIce, "Relayed ICE candidate payload mismatch");
    console.log("[verify_live] PASS: bidirectional SDP & ICE relay");

    await joiner.closeClean();
    joiner = null;
    const peerLeft = await creator.nextMessage();
    assert.equal(peerLeft.type, "peer-left", `Expected peer-left on disconnect, got ${JSON.stringify(peerLeft)}`);
    await creator.closeClean();
    creator = null;
    console.log("[verify_live] PASS: clean peer disconnect");

    console.log("[verify_live] ALL CHECKS PASSED");
  } finally {
    await Promise.all([joiner?.closeClean(), creator?.closeClean()]);
    clearTimeout(safetyTimer);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[verify_live] FAILED:", err?.message || err);
    process.exit(1);
  });
