export const A4_MM = Object.freeze({ width: 210, height: 297 });
export const ID1_MM = Object.freeze({ width: 85.6, height: 53.98 });
export const SAFE_MARGIN_MM = 10;

export const MIN_CARD_SCALE = 1.0;
export const MAX_CARD_SCALE = 1.4;
export const DEFAULT_CARD_GAP_MM = 8;

export const DEFAULT_STUN_SERVERS = Object.freeze([
  Object.freeze({ urls: "stun:stun.l.google.com:19302" }),
  Object.freeze({ urls: "stun:stun1.l.google.com:19302" }),
]);

function roundMm(value) {
  return Math.round(value * 100) / 100;
}

function floorScale(value) {
  return Math.floor(value * 1000) / 1000;
}

function normalizeLayout(layout) {
  return layout === "side-by-side" ? "side-by-side" : "stacked";
}

function sanitizeGap(gapMm) {
  if (typeof gapMm !== "number" || !Number.isFinite(gapMm) || gapMm < 0) {
    return DEFAULT_CARD_GAP_MM;
  }
  return gapMm;
}

/**
 * Compute the maximum safe ID-1 scale factor that keeps two cards inside A4 safe margins.
 * @param {"stacked" | "side-by-side"} [layout="stacked"]
 * @param {number} [gapMm=DEFAULT_CARD_GAP_MM]
 * @returns {number}
 */
export function getMaxCardScale(layout = "stacked", gapMm = DEFAULT_CARD_GAP_MM) {
  const safeLayout = normalizeLayout(layout);
  const safeGap = sanitizeGap(gapMm);
  const usableWidth = A4_MM.width - SAFE_MARGIN_MM * 2;
  const usableHeight = A4_MM.height - SAFE_MARGIN_MM * 2;

  const maxRaw =
    safeLayout === "side-by-side"
      ? Math.min(
          (usableWidth - safeGap) / (ID1_MM.width * 2),
          usableHeight / ID1_MM.height
        )
      : Math.min(
          usableWidth / ID1_MM.width,
          (usableHeight - safeGap) / (ID1_MM.height * 2)
        );

  if (!Number.isFinite(maxRaw) || maxRaw <= 0) {
    return MIN_CARD_SCALE;
  }

  return Math.max(MIN_CARD_SCALE, Math.min(MAX_CARD_SCALE, floorScale(maxRaw)));
}

/**
 * Clamp a requested card scale to [1.0, 1.4] and within safe A4 print bounds for the layout.
 * @param {number} scale
 * @param {"stacked" | "side-by-side"} [layout="stacked"]
 * @param {number} [gapMm=DEFAULT_CARD_GAP_MM]
 * @returns {number}
 */
export function clampCardScale(
  scale,
  layout = "stacked",
  gapMm = DEFAULT_CARD_GAP_MM
) {
  const maxScale = getMaxCardScale(layout, gapMm);
  if (typeof scale !== "number" || !Number.isFinite(scale)) {
    return MIN_CARD_SCALE;
  }
  return Math.min(Math.max(scale, MIN_CARD_SCALE), maxScale);
}

/**
 * Compute centered physical millimeter coordinates for front/back ID-1 cards on an A4 sheet.
 * @param {{ layout?: "stacked" | "side-by-side", scale?: number, gapMm?: number }} [options]
 */
export function computeIdSheetLayout({
  layout = "stacked",
  scale = MIN_CARD_SCALE,
  gapMm = DEFAULT_CARD_GAP_MM,
} = {}) {
  const safeLayout = normalizeLayout(layout);
  const safeGap = sanitizeGap(gapMm);
  const requestedScale =
    typeof scale === "number" && Number.isFinite(scale) ? scale : MIN_CARD_SCALE;
  const effectiveScale = clampCardScale(requestedScale, safeLayout, safeGap);

  const cardWidth = roundMm(ID1_MM.width * effectiveScale);
  const cardHeight = roundMm(ID1_MM.height * effectiveScale);

  const totalWidth =
    safeLayout === "side-by-side" ? cardWidth * 2 + safeGap : cardWidth;
  const totalHeight =
    safeLayout === "stacked" ? cardHeight * 2 + safeGap : cardHeight;

  const startX = roundMm((A4_MM.width - totalWidth) / 2);
  const startY = roundMm((A4_MM.height - totalHeight) / 2);

  const front = {
    x: startX,
    y: startY,
    width: cardWidth,
    height: cardHeight,
  };

  const back =
    safeLayout === "side-by-side"
      ? {
          x: roundMm(startX + cardWidth + safeGap),
          y: startY,
          width: cardWidth,
          height: cardHeight,
        }
      : {
          x: startX,
          y: roundMm(startY + cardHeight + safeGap),
          width: cardWidth,
          height: cardHeight,
        };

  const minX = SAFE_MARGIN_MM;
  const minY = SAFE_MARGIN_MM;
  const maxX = A4_MM.width - SAFE_MARGIN_MM;
  const maxY = A4_MM.height - SAFE_MARGIN_MM;
  const EPS = 0.01;

  const rectFits = (rect) =>
    rect.x >= minX - EPS &&
    rect.y >= minY - EPS &&
    rect.x + rect.width <= maxX + EPS &&
    rect.y + rect.height <= maxY + EPS;

  const fitsOnA4 = rectFits(front) && rectFits(back);

  return {
    layout: safeLayout,
    sheet: { ...A4_MM },
    safeMarginMm: SAFE_MARGIN_MM,
    gapMm: safeGap,
    scale: effectiveScale,
    requestedScale,
    wasClamped: Math.abs(effectiveScale - requestedScale) > 0.0005,
    fitsOnA4,
    front,
    back,
  };
}

function sanitizeText(value, maxLength = 120) {
  if (typeof value !== "string") return "";
  // Strip control characters and collapse whitespace for safe single-line overlays.
  return value
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/**
 * Format a Date as DD/MM/YYYY.
 * @param {Date} date
 * @returns {string}
 */
export function formatDateDDMMYYYY(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return "";
  }
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Format a verification/purpose watermark string safely.
 * Returns "" when purpose is blank so no dangling separator renders.
 * @param {string | null | undefined} purpose
 * @param {Date | string | null | undefined} [date]
 * @returns {string}
 */
export function formatVerificationWatermark(purpose, date) {
  const cleanPurpose = sanitizeText(purpose, 120);
  if (!cleanPurpose) {
    return "";
  }

  let formattedDate = "";
  if (date === undefined) {
    formattedDate = formatDateDDMMYYYY(new Date());
  } else if (date instanceof Date) {
    formattedDate = formatDateDDMMYYYY(date);
  } else if (typeof date === "string") {
    formattedDate = sanitizeText(date, 32);
  } else {
    formattedDate = "";
  }

  return formattedDate ? `${cleanPurpose} — ${formattedDate}` : cleanPurpose;
}

/**
 * Build WebRTC iceServers array from Vite/Node env vars.
 * Keeps public STUN defaults and appends TURN only when URL, username, and credential are all set.
 * @param {Record<string, unknown>} [env={}]
 * @returns {Array<{ urls: string | string[], username?: string, credential?: string }>}
 */
export function buildIceServers(env = {}) {
  const servers = DEFAULT_STUN_SERVERS.map((entry) => ({ urls: entry.urls }));

  if (!env || typeof env !== "object") {
    return servers;
  }

  const rawUrl = typeof env.VITE_TURN_URL === "string" ? env.VITE_TURN_URL.trim() : "";
  const username =
    typeof env.VITE_TURN_USERNAME === "string" ? env.VITE_TURN_USERNAME.trim() : "";
  const credential =
    typeof env.VITE_TURN_CREDENTIAL === "string" ? env.VITE_TURN_CREDENTIAL.trim() : "";

  // Ignore blank or partial TURN configuration.
  if (!rawUrl || !username || !credential) {
    return servers;
  }

  const validUrls = rawUrl
    .split(",")
    .map((part) => part.trim())
    .filter((part) => /^turns?:/i.test(part));

  if (validUrls.length === 0) {
    return servers;
  }

  servers.push({
    urls: validUrls.length === 1 ? validUrls[0] : validUrls,
    username,
    credential,
  });

  return servers;
}

/**
 * Normalize an RTCIceCandidate type into a user-friendly diagnostic badge descriptor.
 * @param {string | null | undefined} candidateType
 * @returns {{ type: "host" | "srflx" | "relay" | "unknown", label: string }}
 */
export function describeCandidateType(candidateType) {
  switch (candidateType) {
    case "host":
      return { type: "host", label: "Same LAN" };
    case "srflx":
    case "prflx":
      return { type: "srflx", label: "STUN Direct" };
    case "relay":
      return { type: "relay", label: "TURN Relay" };
    default:
      return { type: "unknown", label: "Unknown" };
  }
}
