import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Info,
  Printer,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { formatBytes, shortHash } from "../utils/transferProtocol.js";
import {
  formatDateDDMMYYYY,
  formatVerificationWatermark,
} from "../utils/printComposer.js";

function isImageMime(mimeType) {
  return typeof mimeType === "string" && mimeType.startsWith("image/");
}

function isPdfMime(mimeType, name) {
  if (mimeType === "application/pdf") return true;
  return typeof name === "string" && name.toLowerCase().endsWith(".pdf");
}

function PurposeWatermarkLayer({ text, compact = false }) {
  if (!text) return null;
  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
      aria-hidden="true"
    >
      {/* Subtle diagonal stamp */}
      <div className="flex h-full w-full items-center justify-center">
        <span
          className={`max-w-[92%] -rotate-24 text-center font-semibold tracking-wider text-slate-900/18 uppercase ${
            compact ? "text-[11px]" : "text-lg sm:text-xl"
          }`}
        >
          {text}
        </span>
      </div>

      {/* Crisp bottom footer stamp */}
      <div
        className={`absolute inset-x-0 bottom-2 text-center font-medium text-slate-700/75 ${
          compact ? "text-[8px]" : "text-[10px]"
        }`}
      >
        <span className="rounded bg-white/80 px-2 py-0.5">{text}</span>
      </div>
    </div>
  );
}

function isEditableTarget(target) {
  if (!target || typeof target !== "object") return false;
  if (target.isContentEditable) return true;
  const tag =
    typeof target.tagName === "string" ? target.tagName.toUpperCase() : "";
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const type =
      typeof target.type === "string" ? target.type.toLowerCase() : "text";
    return ![
      "button",
      "submit",
      "reset",
      "checkbox",
      "radio",
      "range",
      "file",
    ].includes(type);
  }
  return false;
}

export function PrintSandboxModal({
  file,
  previewUrl,
  onActivity,
  onClose,
  onWipe,
}) {
  const isImage = Boolean(file && isImageMime(file.mimeType));
  const isPdf = Boolean(file && isPdfMime(file.mimeType, file.name));

  const [orientation, setOrientation] = useState("portrait");
  const [colorMode, setColorMode] = useState("original");
  const [fitMode, setFitMode] = useState("fit");
  const [watermarkEnabled, setWatermarkEnabled] = useState(false);
  const [watermarkPurpose, setWatermarkPurpose] = useState(
    "For verification only"
  );
  const [autoWipe, setAutoWipe] = useState(true);
  const [printing, setPrinting] = useState(false);

  const pendingAutoWipeRef = useRef(false);
  const previousFocusRef = useRef(null);
  const todayLabel = useMemo(() => formatDateDDMMYYYY(new Date()), []);

  // Restore focus to the trigger element when the modal closes.
  useEffect(() => {
    if (typeof document !== "undefined") {
      previousFocusRef.current = document.activeElement;
    }
    return () => {
      const target = previousFocusRef.current;
      if (target && target.isConnected && typeof target.focus === "function") {
        target.focus();
      }
    };
  }, []);
  const watermarkText = useMemo(
    () =>
      watermarkEnabled
        ? formatVerificationWatermark(watermarkPurpose, todayLabel)
        : "",
    [watermarkEnabled, watermarkPurpose, todayLabel]
  );

  // Activate isolated @media print CSS while modal is open (for image sheets).
  useEffect(() => {
    if (!isImage) return undefined;
    document.body.classList.add("print-sandbox-active");
    return () => {
      document.body.classList.remove("print-sandbox-active");
    };
  }, [isImage]);

  // Inject dynamic @page orientation override for Chromium/Firefox print dialogs.
  useEffect(() => {
    if (!isImage) return undefined;
    const styleEl = document.createElement("style");
    styleEl.setAttribute("data-print-sandbox-page", "true");
    styleEl.textContent = `@media print { @page { size: A4 ${orientation}; margin: 0; } }`;
    document.head.appendChild(styleEl);
    return () => {
      styleEl.remove();
    };
  }, [isImage, orientation]);

  // Escape key closes modal safely without interrupting text input or select focus.
  useEffect(() => {
    const onKeyDown = (event) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        isEditableTarget(event.target)
      ) {
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Handle browser afterprint event to auto-wipe from RAM.
  useEffect(() => {
    const handleAfterPrint = () => {
      setPrinting(false);
      if (pendingAutoWipeRef.current && file?.transferId) {
        pendingAutoWipeRef.current = false;
        onWipe(file.transferId);
        onClose();
      }
    };
    window.addEventListener("afterprint", handleAfterPrint);
    return () => window.removeEventListener("afterprint", handleAfterPrint);
  }, [file?.transferId, onClose, onWipe]);

  if (!file || !previewUrl) return null;

  const isPhotocopy = colorMode === "bw";

  const handlePrintClick = () => {
    onActivity?.();
    pendingAutoWipeRef.current = autoWipe;
    setPrinting(true);
    // Allow React to flush any state before opening the blocking system print dialog.
    window.requestAnimationFrame(() => {
      window.print();
    });
  };

  const handleDoneAndWipe = () => {
    pendingAutoWipeRef.current = false;
    onWipe(file.transferId);
    onClose();
  };

  const printPortal =
    isImage && typeof document !== "undefined"
      ? createPortal(
          <div className="print-only-portal">
            <div
              id="print-sandbox-sheet"
              className={
                orientation === "landscape"
                  ? "print-sheet-landscape"
                  : "print-sheet-portrait"
              }
            >
              <div
                className={`relative flex h-full w-full items-center justify-center ${
                  fitMode === "fit" ? "p-[10mm]" : "p-0"
                }`}
              >
                <img
                  src={previewUrl}
                  alt={file.name}
                  className={`block ${
                    fitMode === "fit"
                      ? "max-h-full max-w-full object-contain"
                      : "max-h-none max-w-none"
                  } ${isPhotocopy ? "print-photocopy" : ""}`}
                />
                {watermarkText && (
                  <PurposeWatermarkLayer text={watermarkText} />
                )}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-2 backdrop-blur-xs print:hidden sm:p-5"
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-sandbox-title"
        onClick={onClose}
      >
        <div
          className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          onClick={(event) => event.stopPropagation()}
        >
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
                  <Printer className="h-4 w-4" />
                </span>
                <h3
                  id="print-sandbox-title"
                  className="truncate text-sm font-semibold text-slate-900 sm:text-base"
                  title={file.name}
                >
                  Print-Only Sandbox · {file.name}
                </h3>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>{formatBytes(file.size)}</span>
                <span>·</span>
                <span className="font-mono">
                  SHA-256: {shortHash(file.computedSha256)}
                </span>
                {file.verified ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200">
                    <ShieldCheck className="h-3 w-3" />
                    Verified
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 font-medium text-rose-700 ring-1 ring-rose-200">
                    <AlertTriangle className="h-3 w-3" />
                    Hash Mismatch
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              aria-label="Close print sandbox"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Image Print Controls Toolbar */}
          {isImage && (
            <div className="space-y-3 border-b border-slate-200 bg-slate-50 px-4 py-3 text-xs sm:px-5">
              <div className="flex flex-wrap items-center gap-3">
                {/* Orientation */}
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-slate-600">Orientation</span>
                  <div className="inline-flex overflow-hidden rounded-lg border border-slate-200 bg-white">
                    {["portrait", "landscape"].map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setOrientation(opt)}
                        className={`px-2.5 py-1 font-medium capitalize transition ${
                          orientation === opt
                            ? "bg-slate-900 text-white"
                            : "text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Color mode */}
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-slate-600">Color</span>
                  <div className="inline-flex overflow-hidden rounded-lg border border-slate-200 bg-white">
                    <button
                      type="button"
                      onClick={() => setColorMode("original")}
                      className={`px-2.5 py-1 font-medium transition ${
                        colorMode === "original"
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      Original
                    </button>
                    <button
                      type="button"
                      onClick={() => setColorMode("bw")}
                      className={`px-2.5 py-1 font-medium transition ${
                        colorMode === "bw"
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      B&amp;W Photocopy
                    </button>
                  </div>
                </div>

                {/* Fit mode */}
                <div className="flex items-center gap-1.5">
                  <span className="font-medium text-slate-600">Fit</span>
                  <div className="inline-flex overflow-hidden rounded-lg border border-slate-200 bg-white">
                    <button
                      type="button"
                      onClick={() => setFitMode("fit")}
                      className={`px-2.5 py-1 font-medium transition ${
                        fitMode === "fit"
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      Fit to Page
                    </button>
                    <button
                      type="button"
                      onClick={() => setFitMode("actual")}
                      className={`px-2.5 py-1 font-medium transition ${
                        fitMode === "actual"
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      Actual Size
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {/* Watermark Toggle */}
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={watermarkEnabled}
                    onChange={(event) =>
                      setWatermarkEnabled(event.target.checked)
                    }
                    className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <span>Purpose Watermark</span>
                </label>

                {watermarkEnabled && (
                  <input
                    type="text"
                    value={watermarkPurpose}
                    onChange={(event) =>
                      setWatermarkPurpose(event.target.value)
                    }
                    maxLength={80}
                    placeholder="For verification only"
                    aria-label="Watermark purpose text"
                    className="w-60 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-slate-900 focus:ring-1 focus:ring-slate-900 focus:outline-none"
                  />
                )}

                {/* Auto-wipe toggle */}
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={autoWipe}
                    onChange={(event) => setAutoWipe(event.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <span>Auto-wipe from memory after print dialog closes</span>
                </label>
              </div>
            </div>
          )}

          {/* Body / Sheet Preview */}
          <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center overflow-auto bg-slate-200/80 p-4 sm:p-6">
            {isImage ? (
              <div
                className={`relative flex items-center justify-center overflow-hidden border border-slate-300 bg-white shadow-md transition-all ${
                  orientation === "landscape"
                    ? "aspect-[297/210] w-full max-w-[680px]"
                    : "aspect-[210/297] w-full max-w-[420px]"
                } ${fitMode === "fit" ? "p-4 sm:p-5" : "p-0"}`}
              >
                <img
                  src={previewUrl}
                  alt={file.name}
                  className={`block ${
                    fitMode === "fit"
                      ? "max-h-full max-w-full object-contain"
                      : "max-h-none max-w-none"
                  } ${isPhotocopy ? "print-photocopy" : ""}`}
                />
                {watermarkText && (
                  <PurposeWatermarkLayer text={watermarkText} compact />
                )}
              </div>
            ) : isPdf ? (
              <div className="flex w-full max-w-4xl flex-col gap-3">
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    PDF printing varies across browsers inside embedded frames.
                    Please use the PDF viewer&apos;s built-in{" "}
                    <strong>Print</strong> button inside the frame below, then
                    click <strong>Done — Wipe from Memory</strong>.
                  </span>
                </div>

                <object
                  data={previewUrl}
                  type="application/pdf"
                  className="h-[62vh] w-full rounded-xl border border-slate-300 bg-white shadow-xs"
                >
                  <iframe
                    src={previewUrl}
                    title={file.name}
                    className="h-[62vh] w-full rounded-xl border border-slate-300 bg-white"
                  />
                </object>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleDoneAndWipe}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-rose-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Done — Wipe from Memory
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-600">
                Print-Only sandbox supports images and PDFs.
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex flex-col gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <p className="text-[11px] leading-snug text-slate-500">
              {isImage
                ? "Note: Browsers fire afterprint even if you cancel the print dialog, and copy count must be chosen in your OS print dialog."
                : "Held strictly in browser RAM · No disk download or localStorage."}
            </p>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {isImage && (
                <>
                  <button
                    type="button"
                    onClick={handleDoneAndWipe}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Wipe Now
                  </button>
                  <button
                    type="button"
                    onClick={handlePrintClick}
                    disabled={printing}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-60"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    {autoWipe ? "Print & Auto-Wipe" : "Print Sheet"}
                  </button>
                </>
              )}
              {isPdf && (
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                >
                  Close Viewer
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {printPortal}
    </>
  );
}
