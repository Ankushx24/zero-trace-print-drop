import { useEffect, useRef } from "react";
import {
  AlertTriangle,
  FileText,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { formatBytes, shortHash } from "../utils/transferProtocol.js";

function isImageMime(mimeType) {
  return typeof mimeType === "string" && mimeType.startsWith("image/");
}

function isPdfMime(mimeType, name) {
  if (mimeType === "application/pdf") return true;
  return typeof name === "string" && name.toLowerCase().endsWith(".pdf");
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

export function FilePreviewModal({ file, previewUrl, onClose, onWipe }) {
  const previousFocusRef = useRef(null);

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

  if (!file || !previewUrl) return null;

  const showImage = isImageMime(file.mimeType);
  const showPdf = isPdfMime(file.mimeType, file.name);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-xs print:hidden sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <h3
              id="preview-modal-title"
              className="truncate text-sm font-semibold text-slate-900 sm:text-base"
              title={file.name}
            >
              {file.name}
            </h3>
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

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onWipe(file.transferId);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Wipe from Memory
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex min-h-[260px] flex-1 items-center justify-center overflow-auto bg-slate-100 p-3 sm:p-4">
          {showImage ? (
            <img
              src={previewUrl}
              alt={file.name}
              className="max-h-[70vh] w-auto max-w-full rounded-lg border border-slate-200 bg-white object-contain shadow-xs"
            />
          ) : showPdf ? (
            <object
              data={previewUrl}
              type="application/pdf"
              className="h-[70vh] w-full rounded-lg border border-slate-200 bg-white"
            >
              <iframe
                src={previewUrl}
                title={file.name}
                className="h-[70vh] w-full rounded-lg border border-slate-200 bg-white"
              />
            </object>
          ) : (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-slate-500">
              <FileText className="h-8 w-8 text-slate-400" />
              <p className="text-sm font-medium text-slate-700">
                In-tab preview is available for images and PDFs only.
              </p>
              <p className="text-xs">
                File remains strictly in RAM until wiped.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-500 sm:px-5">
          <span>Held strictly in browser RAM · No auto-download</span>
          <span>Use &ldquo;Print-Only&rdquo; for isolated printing &amp; auto-wipe</span>
        </div>
      </div>
    </div>
  );
}
