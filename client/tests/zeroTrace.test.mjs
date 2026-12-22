import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveSignalingUrl } from "../src/hooks/useSignaling.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, "../src");

function collectSourceFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (/\.(js|jsx|ts|tsx|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

test("client/src contains zero persistent browser storage API calls", () => {
  const files = collectSourceFiles(SRC_DIR);
  assert.ok(files.length > 0, "Expected source files under client/src");

  const forbiddenUsagePattern =
    /\b(?:window\.|globalThis\.|self\.)?(?:localStorage|sessionStorage|indexedDB)\s*(?:\.\s*[a-zA-Z_$]|\[|\()/i;
  const bareMemberPattern =
    /\b(?:window|globalThis|self)\.(?:localStorage|sessionStorage|indexedDB)\b/i;

  const violations = [];
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (forbiddenUsagePattern.test(line) || bareMemberPattern.test(line)) {
        violations.push(`${path.relative(SRC_DIR, file)}:${idx + 1}: ${line.trim()}`);
      }
    });
  }

  assert.deepEqual(
    violations,
    [],
    `Found forbidden browser storage usage:\n${violations.join("\n")}`
  );
});

test("resolveSignalingUrl supports explicit URL and same-origin ws(s) fallback", () => {
  assert.equal(
    resolveSignalingUrl("wss://signal.example.com/custom", {
      protocol: "https:",
      host: "app.example.com",
    }),
    "wss://signal.example.com/custom"
  );
  assert.equal(
    resolveSignalingUrl("", {
      protocol: "http:",
      host: "localhost:8080",
    }),
    "ws://localhost:8080/ws"
  );
  assert.equal(
    resolveSignalingUrl("   ", {
      protocol: "https:",
      host: "drop.campus.edu",
    }),
    "wss://drop.campus.edu/ws"
  );
  assert.equal(
    resolveSignalingUrl(undefined, undefined),
    "ws://localhost:8080"
  );
});
