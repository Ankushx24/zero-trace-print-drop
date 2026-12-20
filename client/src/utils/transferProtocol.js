export const CHUNK_SIZE = 16 * 1024; // 16 KiB
export const BUFFERED_AMOUNT_HIGH = 1024 * 1024; // 1 MiB
export const BUFFERED_AMOUNT_LOW = 256 * 1024; // 256 KiB
export const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024; // 100 MiB in-memory safety cap

export const CONTROL_TYPES = Object.freeze({
  FILE_META: "file-meta",
  FILE_COMPLETE: "file-complete",
  FILE_ACK: "file-ack",
  FILE_CANCEL: "file-cancel",
  FILE_ERROR: "file-error",
});

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isNonNegativeInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function isSha256Hex(value) {
  return typeof value === "string" && SHA256_HEX_RE.test(value.trim());
}

/**
 * Compute the number of chunks needed for a byte length.
 * @param {number} size
 * @param {number} [chunkSize=CHUNK_SIZE]
 * @returns {number}
 */
export function getChunkCount(size, chunkSize = CHUNK_SIZE) {
  if (typeof chunkSize !== "number" || !Number.isFinite(chunkSize) || chunkSize <= 0) {
    throw new RangeError("chunkSize must be a positive finite number");
  }
  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) {
    return 0;
  }
  return Math.ceil(size / chunkSize);
}

/**
 * Format a byte count into a concise human-readable string (binary 1024 units).
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  if (unitIndex === 0) {
    return `${Math.round(value)} B`;
  }
  if (value >= 100) {
    return `${value.toFixed(0)} ${units[unitIndex]}`;
  }
  if (value >= 10) {
    return `${value.toFixed(1)} ${units[unitIndex]}`;
  }
  return `${value.toFixed(2)} ${units[unitIndex]}`;
}

/**
 * Format throughput in bytes per second.
 * @param {number} bytesPerSec
 * @returns {string}
 */
export function formatSpeed(bytesPerSec) {
  if (
    typeof bytesPerSec !== "number" ||
    !Number.isFinite(bytesPerSec) ||
    bytesPerSec <= 0
  ) {
    return "0 B/s";
  }
  return `${formatBytes(bytesPerSec)}/s`;
}

/**
 * Format an estimated remaining duration in seconds.
 * @param {number | null | undefined} seconds
 * @returns {string}
 */
export function formatEta(seconds) {
  if (
    typeof seconds !== "number" ||
    !Number.isFinite(seconds) ||
    seconds < 0
  ) {
    return "--";
  }
  if (seconds === 0) {
    return "0s";
  }
  if (seconds < 1) {
    return "< 1s";
  }
  const totalSec = Math.ceil(seconds);
  if (totalSec < 60) {
    return `${totalSec}s`;
  }
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, "0")}m`;
  }
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

/**
 * Return a compact display fingerprint for a SHA-256 hex digest.
 * @param {string | null | undefined} hex
 * @param {number} [length=12]
 * @returns {string}
 */
export function shortHash(hex, length = 12) {
  if (typeof hex !== "string") {
    return "";
  }
  const normalized = hex.trim().toLowerCase();
  if (!normalized) {
    return "";
  }
  const safeLength =
    typeof length === "number" && Number.isInteger(length) && length > 0
      ? length
      : 12;
  return normalized.slice(0, safeLength);
}

/**
 * Validate a File-like object before starting an in-memory WebRTC transfer.
 * @param {{ name?: unknown, size?: unknown, type?: unknown } | null | undefined} file
 * @returns {{ ok: boolean, code: string | null, message: string | null }}
 */
export function validateFileForTransfer(file) {
  if (!file || typeof file !== "object") {
    return {
      ok: false,
      code: "NO_FILE",
      message: "Please choose a file to send.",
    };
  }
  if (!isNonEmptyString(file.name)) {
    return {
      ok: false,
      code: "INVALID_NAME",
      message: "Selected file must have a valid filename.",
    };
  }
  if (typeof file.size !== "number" || !Number.isFinite(file.size) || file.size < 0) {
    return {
      ok: false,
      code: "INVALID_SIZE",
      message: "Selected file has an invalid size.",
    };
  }
  if (file.size === 0) {
    return {
      ok: false,
      code: "EMPTY_FILE",
      message: "Cannot send an empty (0 B) file.",
    };
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      ok: false,
      code: "FILE_TOO_LARGE",
      message: `File exceeds the ${formatBytes(MAX_FILE_SIZE_BYTES)} in-memory transfer limit.`,
    };
  }
  return { ok: true, code: null, message: null };
}

/**
 * Parse and strictly validate a JSON DataChannel control message.
 * Returns null for malformed or unsupported payloads.
 * @param {string | Record<string, unknown>} raw
 * @returns {Record<string, unknown> | null}
 */
export function parseControlMessage(raw) {
  let msg = raw;
  if (typeof raw === "string") {
    try {
      msg = JSON.parse(raw);
    } catch {
      return null;
    }
  }

  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    return null;
  }

  const { type } = msg;
  if (typeof type !== "string") {
    return null;
  }

  switch (type) {
    case CONTROL_TYPES.FILE_META: {
      if (
        !isNonEmptyString(msg.transferId) ||
        !isNonEmptyString(msg.name) ||
        !isNonNegativeInt(msg.size) ||
        msg.size === 0 ||
        msg.size > MAX_FILE_SIZE_BYTES ||
        typeof msg.mimeType !== "string" ||
        !isNonNegativeInt(msg.totalChunks) ||
        msg.totalChunks !== getChunkCount(msg.size, CHUNK_SIZE) ||
        !isSha256Hex(msg.sha256)
      ) {
        return null;
      }
      return {
        type: CONTROL_TYPES.FILE_META,
        transferId: msg.transferId,
        name: msg.name,
        size: msg.size,
        mimeType: msg.mimeType || "application/octet-stream",
        totalChunks: msg.totalChunks,
        sha256: msg.sha256.trim().toLowerCase(),
      };
    }

    case CONTROL_TYPES.FILE_COMPLETE: {
      if (!isNonEmptyString(msg.transferId) || !isSha256Hex(msg.sha256)) {
        return null;
      }
      return {
        type: CONTROL_TYPES.FILE_COMPLETE,
        transferId: msg.transferId,
        sha256: msg.sha256.trim().toLowerCase(),
      };
    }

    case CONTROL_TYPES.FILE_ACK: {
      if (
        !isNonEmptyString(msg.transferId) ||
        typeof msg.verified !== "boolean" ||
        !isSha256Hex(msg.computedSha256)
      ) {
        return null;
      }
      return {
        type: CONTROL_TYPES.FILE_ACK,
        transferId: msg.transferId,
        verified: msg.verified,
        computedSha256: msg.computedSha256.trim().toLowerCase(),
      };
    }

    case CONTROL_TYPES.FILE_CANCEL: {
      if (!isNonEmptyString(msg.transferId)) {
        return null;
      }
      return {
        type: CONTROL_TYPES.FILE_CANCEL,
        transferId: msg.transferId,
      };
    }

    case CONTROL_TYPES.FILE_ERROR: {
      if (!isNonEmptyString(msg.transferId) || !isNonEmptyString(msg.message)) {
        return null;
      }
      return {
        type: CONTROL_TYPES.FILE_ERROR,
        transferId: msg.transferId,
        message: msg.message,
      };
    }

    default:
      return null;
  }
}

/**
 * Verify that two SHA-256 hex digests are valid and match (case-insensitive).
 * @param {string | null | undefined} expected
 * @param {string | null | undefined} actual
 * @returns {boolean}
 */
export function verifyHashMatch(expected, actual) {
  if (!isSha256Hex(expected) || !isSha256Hex(actual)) {
    return false;
  }
  return expected.trim().toLowerCase() === actual.trim().toLowerCase();
}

/**
 * Convert an ArrayBuffer or Uint8Array digest to lowercase hex.
 * @param {ArrayBuffer | Uint8Array} buffer
 * @returns {string}
 */
export function bufferToHex(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}
