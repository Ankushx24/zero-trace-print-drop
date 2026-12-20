import test from "node:test";
import assert from "node:assert/strict";
import {
  BUFFERED_AMOUNT_HIGH,
  BUFFERED_AMOUNT_LOW,
  CHUNK_SIZE,
  CONTROL_TYPES,
  MAX_FILE_SIZE_BYTES,
  bufferToHex,
  formatBytes,
  formatEta,
  formatSpeed,
  getChunkCount,
  parseControlMessage,
  shortHash,
  validateFileForTransfer,
  verifyHashMatch,
} from "../src/utils/transferProtocol.js";

const VALID_SHA256 = "a".repeat(64);
const OTHER_SHA256 = "b".repeat(64);

test("protocol constants match Day 2 spec", () => {
  assert.equal(CHUNK_SIZE, 16 * 1024);
  assert.equal(BUFFERED_AMOUNT_HIGH, 1024 * 1024);
  assert.equal(BUFFERED_AMOUNT_LOW, 256 * 1024);
  assert.equal(MAX_FILE_SIZE_BYTES, 100 * 1024 * 1024);
});

test("getChunkCount computes exact chunk boundaries", () => {
  assert.equal(getChunkCount(0), 0);
  assert.equal(getChunkCount(-10), 0);
  assert.equal(getChunkCount(1), 1);
  assert.equal(getChunkCount(CHUNK_SIZE), 1);
  assert.equal(getChunkCount(CHUNK_SIZE + 1), 2);
  assert.equal(getChunkCount(100, 30), 4);
  assert.throws(() => getChunkCount(100, 0), RangeError);
  assert.throws(() => getChunkCount(100, -1), RangeError);
});

test("formatBytes formats binary units cleanly", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(-5), "0 B");
  assert.equal(formatBytes(NaN), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1024), "1.00 KB");
  assert.equal(formatBytes(1536), "1.50 KB");
  assert.equal(formatBytes(10 * 1024), "10.0 KB");
  assert.equal(formatBytes(100 * 1024), "100 KB");
  assert.equal(formatBytes(1024 * 1024), "1.00 MB");
  assert.equal(formatBytes(100 * 1024 * 1024), "100 MB");
});

test("formatSpeed formats throughput values", () => {
  assert.equal(formatSpeed(0), "0 B/s");
  assert.equal(formatSpeed(-100), "0 B/s");
  assert.equal(formatSpeed(Infinity), "0 B/s");
  assert.equal(formatSpeed(2048), "2.00 KB/s");
  assert.equal(formatSpeed(5 * 1024 * 1024), "5.00 MB/s");
});

test("formatEta formats durations concisely", () => {
  assert.equal(formatEta(null), "--");
  assert.equal(formatEta(undefined), "--");
  assert.equal(formatEta(Infinity), "--");
  assert.equal(formatEta(-1), "--");
  assert.equal(formatEta(0), "0s");
  assert.equal(formatEta(0.4), "< 1s");
  assert.equal(formatEta(12.2), "13s");
  assert.equal(formatEta(65), "1m 05s");
  assert.equal(formatEta(3720), "1h 02m");
});

test("shortHash normalizes and truncates hex fingerprints", () => {
  assert.equal(shortHash(""), "");
  assert.equal(shortHash(null), "");
  assert.equal(shortHash("ABCDEF1234567890"), "abcdef123456");
  assert.equal(shortHash("  0123456789abcdef  ", 8), "01234567");
});

test("validateFileForTransfer enforces size and metadata limits", () => {
  assert.equal(validateFileForTransfer(null).ok, false);
  assert.equal(validateFileForTransfer({ name: "", size: 10 }).code, "INVALID_NAME");
  assert.equal(validateFileForTransfer({ name: "doc.pdf", size: 0 }).code, "EMPTY_FILE");
  assert.equal(
    validateFileForTransfer({ name: "doc.pdf", size: -1 }).code,
    "INVALID_SIZE"
  );
  assert.equal(
    validateFileForTransfer({ name: "big.pdf", size: MAX_FILE_SIZE_BYTES + 1 }).code,
    "FILE_TOO_LARGE"
  );
  assert.deepEqual(
    validateFileForTransfer({ name: "ok.pdf", size: MAX_FILE_SIZE_BYTES }),
    { ok: true, code: null, message: null }
  );
});

test("parseControlMessage accepts all valid Day 2 control types", () => {
  const meta = parseControlMessage(
    JSON.stringify({
      type: CONTROL_TYPES.FILE_META,
      transferId: "tx-1",
      name: "id-card.png",
      size: 20000,
      mimeType: "image/png",
      totalChunks: 2,
      sha256: VALID_SHA256.toUpperCase(),
    })
  );
  assert.equal(meta?.type, "file-meta");
  assert.equal(meta?.sha256, VALID_SHA256);

  const complete = parseControlMessage(
    JSON.stringify({
      type: CONTROL_TYPES.FILE_COMPLETE,
      transferId: "tx-1",
      sha256: VALID_SHA256,
    })
  );
  assert.equal(complete?.type, "file-complete");

  const ack = parseControlMessage(
    JSON.stringify({
      type: CONTROL_TYPES.FILE_ACK,
      transferId: "tx-1",
      verified: true,
      computedSha256: VALID_SHA256,
    })
  );
  assert.equal(ack?.verified, true);

  const cancel = parseControlMessage(
    JSON.stringify({ type: CONTROL_TYPES.FILE_CANCEL, transferId: "tx-1" })
  );
  assert.equal(cancel?.type, "file-cancel");

  const errMsg = parseControlMessage(
    JSON.stringify({
      type: CONTROL_TYPES.FILE_ERROR,
      transferId: "tx-1",
      message: "Channel closed unexpectedly",
    })
  );
  assert.equal(errMsg?.message, "Channel closed unexpectedly");
});

test("parseControlMessage rejects malformed or mismatched messages", () => {
  assert.equal(parseControlMessage("{not-json"), null);
  assert.equal(parseControlMessage(null), null);
  assert.equal(parseControlMessage([]), null);
  assert.equal(parseControlMessage({ type: "unknown" }), null);

  // Wrong chunk count
  assert.equal(
    parseControlMessage({
      type: "file-meta",
      transferId: "tx-1",
      name: "a.pdf",
      size: CHUNK_SIZE + 1,
      mimeType: "application/pdf",
      totalChunks: 1,
      sha256: VALID_SHA256,
    }),
    null
  );

  // Oversized file-meta
  assert.equal(
    parseControlMessage({
      type: "file-meta",
      transferId: "tx-1",
      name: "huge.bin",
      size: MAX_FILE_SIZE_BYTES + 1,
      mimeType: "application/octet-stream",
      totalChunks: getChunkCount(MAX_FILE_SIZE_BYTES + 1),
      sha256: VALID_SHA256,
    }),
    null
  );

  // Invalid hash
  assert.equal(
    parseControlMessage({
      type: "file-complete",
      transferId: "tx-1",
      sha256: "not-a-sha256",
    }),
    null
  );

  // Missing verified boolean
  assert.equal(
    parseControlMessage({
      type: "file-ack",
      transferId: "tx-1",
      verified: "yes",
      computedSha256: VALID_SHA256,
    }),
    null
  );

  // Empty error message
  assert.equal(
    parseControlMessage({
      type: "file-error",
      transferId: "tx-1",
      message: "   ",
    }),
    null
  );
});

test("verifyHashMatch performs case-insensitive strict SHA-256 comparison", () => {
  assert.equal(verifyHashMatch(VALID_SHA256, VALID_SHA256.toUpperCase()), true);
  assert.equal(verifyHashMatch(VALID_SHA256, OTHER_SHA256), false);
  assert.equal(verifyHashMatch("short", "short"), false);
  assert.equal(verifyHashMatch(VALID_SHA256, null), false);
  assert.equal(verifyHashMatch(undefined, VALID_SHA256), false);
});

test("bufferToHex encodes raw digest bytes as lowercase hex", () => {
  assert.equal(
    bufferToHex(new Uint8Array([0x00, 0x0f, 0xab, 0xff])),
    "000fabff"
  );
});
