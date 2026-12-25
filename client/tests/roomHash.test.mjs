import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRoomShareUrl,
  formatCountdown,
  normalizeRoomCode,
  parseRoomFromHash,
} from "../src/utils/roomHash.js";

test("normalizeRoomCode trims, uppercases, strips invalid chars, and enforces length", () => {
  assert.equal(normalizeRoomCode("ABC123"), "ABC123");
  assert.equal(normalizeRoomCode("  abc234  "), "ABC234");
  assert.equal(normalizeRoomCode("ab-c 2_3!4"), "ABC234");
  assert.equal(normalizeRoomCode("AB12"), "");
  assert.equal(normalizeRoomCode("ABC12345"), "");
  assert.equal(normalizeRoomCode(""), "");
  assert.equal(normalizeRoomCode("      "), "");
  assert.equal(normalizeRoomCode(null), "");
  assert.equal(normalizeRoomCode(undefined), "");
  assert.equal(normalizeRoomCode(123456), "");
});

test("buildRoomShareUrl builds strict hash-fragment URLs without query strings", () => {
  const url = buildRoomShareUrl("https://printdrop.example", "abc234");
  assert.equal(url, "https://printdrop.example/#room=ABC234");
  assert.ok(url.includes("#room=ABC234"));
  assert.ok(!url.includes("?room="));

  assert.equal(
    buildRoomShareUrl("http://localhost:8080///", "k7m9p2"),
    "http://localhost:8080/#room=K7M9P2"
  );
  assert.equal(buildRoomShareUrl("https://printdrop.example", "BAD"), "");
  assert.equal(buildRoomShareUrl("", "ABC123"), "");
  assert.equal(buildRoomShareUrl(null, "ABC123"), "");
});

test("parseRoomFromHash parses valid #room= fragments and ignores query strings", () => {
  assert.equal(parseRoomFromHash("#room=ABC123"), "ABC123");
  assert.equal(parseRoomFromHash("#room=abc234"), "ABC234");
  assert.equal(parseRoomFromHash("  #room=ab-c234  "), "ABC234");
  assert.equal(parseRoomFromHash("#foo=bar&room=xyz789"), "XYZ789");

  // Explicitly ignore query strings and full URLs carrying ?room=...
  assert.equal(parseRoomFromHash("?room=ABC123"), "");
  assert.equal(parseRoomFromHash("https://example.com/?room=ABC123"), "");
  assert.equal(parseRoomFromHash("https://example.com/?room=ABC123#other=1"), "");

  // Reject malformed, empty, or non-hash inputs
  assert.equal(parseRoomFromHash("room=ABC123"), "");
  assert.equal(parseRoomFromHash("#room=AB12"), "");
  assert.equal(parseRoomFromHash("#room=ABC12345"), "");
  assert.equal(parseRoomFromHash("#other=ABC123"), "");
  assert.equal(parseRoomFromHash("#"), "");
  assert.equal(parseRoomFromHash(""), "");
  assert.equal(parseRoomFromHash(null), "");
  assert.equal(parseRoomFromHash(undefined), "");
});

test("formatCountdown formats seconds cleanly as MM:SS", () => {
  assert.equal(formatCountdown(600), "10:00");
  assert.equal(formatCountdown(65), "01:05");
  assert.equal(formatCountdown(59.9), "00:59");
  assert.equal(formatCountdown(9), "00:09");
  assert.equal(formatCountdown(0), "00:00");
  assert.equal(formatCountdown(-15), "00:00");
  assert.equal(formatCountdown(NaN), "00:00");
  assert.equal(formatCountdown(Infinity), "00:00");
  assert.equal(formatCountdown(null), "00:00");
  assert.equal(formatCountdown(3661), "61:01");
});
