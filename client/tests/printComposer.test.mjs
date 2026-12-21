import test from "node:test";
import assert from "node:assert/strict";
import {
  A4_MM,
  ID1_MM,
  SAFE_MARGIN_MM,
  buildIceServers,
  clampCardScale,
  computeIdSheetLayout,
  describeCandidateType,
  formatVerificationWatermark,
} from "../src/utils/printComposer.js";

test("clampCardScale enforces safe bounds for stacked layout", () => {
  assert.equal(clampCardScale(0.5, "stacked"), 1.0);
  assert.equal(clampCardScale(1.0, "stacked"), 1.0);
  assert.equal(clampCardScale(1.25, "stacked"), 1.25);
  assert.equal(clampCardScale(1.4, "stacked"), 1.4);
  assert.equal(clampCardScale(2.2, "stacked"), 1.4);
  assert.equal(clampCardScale(Number.NaN, "stacked"), 1.0);
});

test("clampCardScale prevents horizontal overflow for side-by-side layout", () => {
  assert.equal(clampCardScale(0.8, "side-by-side"), 1.0);
  const clamped = clampCardScale(1.4, "side-by-side");
  assert.ok(clamped >= 1.0 && clamped < 1.4, `expected clamped < 1.4, got ${clamped}`);
  // Two cards plus default 8mm gap must stay within 190mm printable width
  assert.ok(2 * ID1_MM.width * clamped + 8 <= A4_MM.width - SAFE_MARGIN_MM * 2);
});

test("computeIdSheetLayout keeps stacked cards inside A4 safe margins without overlap", () => {
  for (const scale of [1.0, 1.2, 1.4]) {
    const sheet = computeIdSheetLayout({ layout: "stacked", scale, gapMm: 10 });
    assert.equal(sheet.fitsOnA4, true);
    assert.equal(sheet.layout, "stacked");
    assert.ok(sheet.front.x >= SAFE_MARGIN_MM);
    assert.ok(sheet.front.y >= SAFE_MARGIN_MM);
    assert.ok(sheet.back.x + sheet.back.width <= A4_MM.width - SAFE_MARGIN_MM);
    assert.ok(sheet.back.y + sheet.back.height <= A4_MM.height - SAFE_MARGIN_MM);
    // Zero vertical overlap
    assert.ok(sheet.front.y + sheet.front.height <= sheet.back.y);
  }
});

test("computeIdSheetLayout keeps side-by-side cards inside A4 safe margins without overlap", () => {
  for (const scale of [1.0, 1.2, 1.4]) {
    const sheet = computeIdSheetLayout({ layout: "side-by-side", scale, gapMm: 8 });
    assert.equal(sheet.fitsOnA4, true);
    assert.equal(sheet.layout, "side-by-side");
    assert.ok(sheet.front.x >= SAFE_MARGIN_MM);
    assert.ok(sheet.front.y >= SAFE_MARGIN_MM);
    assert.ok(sheet.back.x + sheet.back.width <= A4_MM.width - SAFE_MARGIN_MM);
    assert.ok(sheet.back.y + sheet.back.height <= A4_MM.height - SAFE_MARGIN_MM);
    // Zero horizontal overlap
    assert.ok(sheet.front.x + sheet.front.width <= sheet.back.x);
  }
});

test("computeIdSheetLayout reports fitsOnA4=false when gap exceeds printable sheet", () => {
  const sheet = computeIdSheetLayout({ layout: "stacked", scale: 1.0, gapMm: 220 });
  assert.equal(sheet.fitsOnA4, false);
});

test("computeIdSheetLayout preserves true ID-1 aspect ratio at 1.0x", () => {
  const sheet = computeIdSheetLayout({ layout: "stacked", scale: 1.0, gapMm: 8 });
  assert.equal(sheet.front.width, ID1_MM.width);
  assert.equal(sheet.front.height, ID1_MM.height);
});

test("formatVerificationWatermark handles purpose, Date, string date, and empty fallback", () => {
  const date = new Date(2026, 11, 21); // 21/12/2026
  assert.equal(
    formatVerificationWatermark("For verification only", date),
    "For verification only — 21/12/2026"
  );
  assert.equal(
    formatVerificationWatermark("  Self-attested\nfor KYC  ", "21/12/2026"),
    "Self-attested for KYC — 21/12/2026"
  );
  assert.equal(formatVerificationWatermark("KYC only", null), "KYC only");
  assert.equal(formatVerificationWatermark("   ", date), "");
  assert.equal(formatVerificationWatermark("", date), "");
  assert.equal(formatVerificationWatermark(null, date), "");
});

test("buildIceServers defaults to public STUN servers only", () => {
  const servers = buildIceServers({});
  assert.equal(servers.length, 2);
  assert.ok(servers.every((s) => typeof s.urls === "string" && s.urls.startsWith("stun:")));
});

test("buildIceServers appends TURN only when URL, username, and credential are all set", () => {
  const servers = buildIceServers({
    VITE_TURN_URL: "turn:turn.example.com:3478?transport=udp",
    VITE_TURN_USERNAME: "dropuser",
    VITE_TURN_CREDENTIAL: "secret-pass",
  });
  assert.equal(servers.length, 3);
  assert.deepEqual(servers[2], {
    urls: "turn:turn.example.com:3478?transport=udp",
    username: "dropuser",
    credential: "secret-pass",
  });
});

test("buildIceServers supports comma-separated TURN URLs", () => {
  const servers = buildIceServers({
    VITE_TURN_URL: "turn:a.example.com:3478, turns:b.example.com:5349",
    VITE_TURN_USERNAME: "u",
    VITE_TURN_CREDENTIAL: "p",
  });
  assert.equal(servers.length, 3);
  assert.deepEqual(servers[2].urls, [
    "turn:a.example.com:3478",
    "turns:b.example.com:5349",
  ]);
});

test("buildIceServers ignores blank, partial, or non-TURN configs", () => {
  assert.equal(
    buildIceServers({
      VITE_TURN_URL: "   ",
      VITE_TURN_USERNAME: "user",
      VITE_TURN_CREDENTIAL: "pass",
    }).length,
    2
  );
  assert.equal(
    buildIceServers({
      VITE_TURN_URL: "turn:turn.example.com:3478",
      VITE_TURN_USERNAME: "user",
      VITE_TURN_CREDENTIAL: "",
    }).length,
    2
  );
  assert.equal(
    buildIceServers({
      VITE_TURN_URL: "turn:turn.example.com:3478",
      VITE_TURN_USERNAME: "",
      VITE_TURN_CREDENTIAL: "pass",
    }).length,
    2
  );
  assert.equal(
    buildIceServers({
      VITE_TURN_URL: "https://not-a-turn-url.example.com",
      VITE_TURN_USERNAME: "user",
      VITE_TURN_CREDENTIAL: "pass",
    }).length,
    2
  );
});

test("describeCandidateType maps WebRTC candidate types cleanly", () => {
  assert.deepEqual(describeCandidateType("host"), { type: "host", label: "Same LAN" });
  assert.deepEqual(describeCandidateType("srflx"), { type: "srflx", label: "STUN Direct" });
  assert.deepEqual(describeCandidateType("prflx"), { type: "srflx", label: "STUN Direct" });
  assert.deepEqual(describeCandidateType("relay"), { type: "relay", label: "TURN Relay" });
  assert.deepEqual(describeCandidateType(undefined), { type: "unknown", label: "Unknown" });
});
