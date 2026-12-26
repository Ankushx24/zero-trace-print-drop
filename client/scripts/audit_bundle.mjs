import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.join(CLIENT_DIR, "dist");
const SRC_DIR = path.join(CLIENT_DIR, "src");

function collectFiles(dir, predicate) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, predicate));
    } else if (predicate(entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(2)} kB`;
}

function findExternalHtmlTags(html) {
  const findings = [];
  const tagPattern = /<(script|link)\b[^>]*>/gi;
  let match;
  while ((match = tagPattern.exec(html)) !== null) {
    const tag = match[0];
    const tagName = match[1].toLowerCase();
    const attrPattern = /\b(src|href)\s*=\s*["'](https?:\/\/[^"']+)["']/gi;
    let attrMatch;
    while ((attrMatch = attrPattern.exec(tag)) !== null) {
      findings.push(`<${tagName} ${attrMatch[1]}="${attrMatch[2]}">`);
    }
  }
  return findings;
}

function scanSourceForStorageCalls(srcDir) {
  const files = collectFiles(srcDir, (name) =>
    /\.(js|jsx|ts|tsx|mjs)$/.test(name)
  );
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
        violations.push(`${path.relative(CLIENT_DIR, file)}:${idx + 1}: ${line.trim()}`);
      }
    });
  }
  return violations;
}

function scanDistForStorageStrings(jsFiles) {
  const terms = ["localStorage", "sessionStorage", "indexedDB"];
  const hits = [];
  for (const file of jsFiles) {
    const content = fs.readFileSync(file, "utf8");
    const matchedTerms = terms.filter((term) => content.includes(term));
    if (matchedTerms.length > 0) {
      hits.push({
        file: path.relative(CLIENT_DIR, file),
        terms: matchedTerms,
      });
    }
  }
  return hits;
}

function main() {
  let failed = false;

  const indexPath = path.join(DIST_DIR, "index.html");
  if (!fs.existsSync(DIST_DIR) || !fs.existsSync(indexPath)) {
    console.error("[audit] FAILED: client/dist/index.html not found. Run `npm run build` first.");
    process.exit(1);
  }

  // 1. Asset size audit (raw & gzipped).
  const assetFiles = collectFiles(DIST_DIR, (name) =>
    /\.(js|css|html)$/i.test(name)
  );

  let totalRawBytes = 0;
  let totalGzipBytes = 0;

  console.log("# Built-Bundle Privacy & Size Audit");
  console.log("");
  console.log("| Asset | Raw | Gzip |");
  console.log("| --- | ---: | ---: |");
  for (const file of assetFiles) {
    const buf = fs.readFileSync(file);
    const gzipBuf = zlib.gzipSync(buf);
    totalRawBytes += buf.length;
    totalGzipBytes += gzipBuf.length;
    console.log(
      `| \`${path.relative(DIST_DIR, file)}\` | ${formatKb(buf.length)} | ${formatKb(gzipBuf.length)} |`
    );
  }
  console.log(
    `| **Total (JS/CSS/HTML)** | **${formatKb(totalRawBytes)}** | **${formatKb(totalGzipBytes)}** |`
  );
  console.log("");

  // 2. External CDN <script> / <link> check in index.html.
  const indexHtml = fs.readFileSync(indexPath, "utf8");
  const externalTags = findExternalHtmlTags(indexHtml);
  if (externalTags.length > 0) {
    failed = true;
    console.error("[audit] FAIL: Unexpected external script/link tag(s) in dist/index.html:");
    for (const tag of externalTags) {
      console.error(`  - ${tag}`);
    }
  } else {
    console.log("[audit] PASS: Zero external http(s) <script> or <link> CDN tags in dist/index.html");
  }

  // 3. Strict client/src/ scan for forbidden persistent storage API calls.
  const srcViolations = scanSourceForStorageCalls(SRC_DIR);
  if (srcViolations.length > 0) {
    failed = true;
    console.error("[audit] FAIL: Forbidden persistent storage API usage in client/src/:");
    for (const v of srcViolations) {
      console.error(`  - ${v}`);
    }
  } else {
    console.log("[audit] PASS: Zero localStorage/sessionStorage/indexedDB API calls in client/src/");
  }

  // 4. Informational scan of minified JS bundles (never fails on vendor strings).
  const distJsFiles = assetFiles.filter((file) => /\.js$/i.test(file));
  const distHits = scanDistForStorageStrings(distJsFiles);
  if (distHits.length > 0) {
    console.log("[audit] INFO: Literal storage identifier strings present in minified bundle (e.g. UI copy or vendor code):");
    for (const hit of distHits) {
      console.log(`  - ${hit.file}: ${hit.terms.join(", ")}`);
    }
  } else {
    console.log("[audit] INFO: No literal localStorage/sessionStorage/indexedDB strings found in dist JS chunks");
  }

  if (failed) {
    process.exit(1);
  }
}

main();
