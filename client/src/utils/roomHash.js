export const ROOM_CODE_LENGTH = 6;

/**
 * Normalize and validate a room code.
 * Trims whitespace, uppercases, strips non-alphanumeric characters,
 * and requires an exact 6-character length matching the server format.
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeRoomCode(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return cleaned.length === ROOM_CODE_LENGTH ? cleaned : "";
}

/**
 * Build a privacy-safe share URL using the URL hash fragment (`#room=CODE`)
 * instead of a query string so browsers never transmit the room code in HTTP
 * requests, server access logs, or Referer headers.
 *
 * @param {unknown} origin
 * @param {unknown} roomCode
 * @returns {string}
 */
export function buildRoomShareUrl(origin, roomCode) {
  const normalized = normalizeRoomCode(roomCode);
  if (!normalized || typeof origin !== "string") return "";
  const cleanOrigin = origin.trim().replace(/\/+$/, "");
  if (!cleanOrigin) return "";
  return `${cleanOrigin}/#room=${normalized}`;
}

/**
 * Parse a room code from a URL hash fragment (`#room=CODE`).
 * Explicitly ignores HTTP query strings (`?room=CODE`) and malformed values.
 *
 * @param {unknown} hash
 * @returns {string}
 */
export function parseRoomFromHash(hash) {
  if (typeof hash !== "string") return "";
  const trimmed = hash.trim();
  if (!trimmed.startsWith("#")) return "";
  const fragment = trimmed.slice(1);
  if (!fragment) return "";
  const params = new URLSearchParams(fragment);
  return normalizeRoomCode(params.get("room"));
}

/**
 * Format a duration in seconds as `MM:SS`.
 * Non-finite or negative values clamp to `00:00`.
 *
 * @param {unknown} seconds
 * @returns {string}
 */
export function formatCountdown(seconds) {
  const numeric = typeof seconds === "number" ? seconds : Number(seconds);
  if (!Number.isFinite(numeric) || numeric <= 0) return "00:00";
  const clamped = Math.floor(numeric);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
