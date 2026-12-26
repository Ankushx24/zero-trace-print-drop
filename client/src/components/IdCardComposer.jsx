import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeftRight,
  CreditCard,
  Info,
  Printer,
  RotateCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  A4_MM,
  DEFAULT_CARD_GAP_MM,
  ID1_MM,
  MAX_CARD_SCALE,
  MIN_CARD_SCALE,
  computeIdSheetLayout,
  formatDateDDMMYYYY,
  formatVerificationWatermark,
} from "../utils/printComposer.js";

function isImageFile(file) {
  return Boolean(file && typeof file.mimeType === "string" && file.mimeType.startsWith("image/"));
}

function isLocalImageFile(file) {
  return Boolean(file && typeof file.type === "string" && file.type.startsWith("image/"));
}

function CardImageContent({ src, alt, rotation, grayscale, isPrint, rect }) {
  const isSideways = rotation % 180 === 90;

  if (isPrint) {
    const style = isSideways
      ? {
          width: `${rect.height}mm`,
          height: `${rect.width}mm`,
          maxWidth: "none",
          maxHeight: "none",
          transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
          position: "absolute",
          left: "50%",
          top: "50%",
          objectFit: "contain",
        }
      : {
          width: "100%",
          height: "100%",
          transform: `rotate(${rotation}deg)`,
          objectFit: "contain",
        };
    return (
      <img
        src={src}
        alt={alt}
        style={style}
        className={grayscale ? "print-photocopy" : ""}
      />
    );
  }

  const ratioWtoH = rect.width / rect.height;
  const ratioHtoW = rect.height / rect.width;
  const style = isSideways
    ? {
        width: `${ratioHtoW * 100}%`,
        height: `${ratioWtoH * 100}%`,
        maxWidth: "none",
        maxHeight: "none",
        position: "absolute",
        left: "50%",
        top: "50%",
        transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
        objectFit: "contain",
      }
    : {
        width: "100%",
        height: "100%",
        transform: `rotate(${rotation}deg)`,
        objectFit: "contain",
      };

  return (
    <img
      src={src}
      alt={alt}
      style={style}
      className={grayscale ? "print-photocopy" : ""}
    />
  );
}

function CardWatermarkOverlay({ text, isPrint }) {
  if (!text) return null;
  return (
    <div
      className="pointer-events-none absolute inset-0 flex items-end justify-center overflow-hidden select-none"
      aria-hidden="true"
    >
      <div className="absolute inset-0 flex items-center justify-center">
        <span
          className={`max-w-[92%] -rotate-18 text-center font-semibold tracking-wider text-slate-900/18 uppercase ${
            isPrint ? "text-[9pt]" : "text-[7px]"
          }`}
        >
          {text}
        </span>
      </div>
      <span
        className={`relative mb-[1.5mm] max-w-[96%] truncate rounded bg-white/80 px-1.5 py-0.5 font-medium text-slate-700/80 ${
          isPrint ? "text-[6.5pt]" : "text-[6px]"
        }`}
      >
        {text}
      </span>
    </div>
  );
}

function SlotPicker({
  label,
  slot,
  receivedImages,
  onSelectReceived,
  onPickLocal,
  onRotate,
  onClear,
}) {
  const inputRef = useRef(null);

  return (
    <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800">{label}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRotate}
            disabled={!slot}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            title="Rotate 90°"
          >
            <RotateCw className="h-3 w-3" />
            90°
          </button>
          {slot && (
            <button
              type="button"
              onClick={onClear}
              className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
              aria-label={`Clear ${label}`}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={slot?.source === "received" ? slot.transferId : ""}
          onChange={(event) => {
            const id = event.target.value;
            if (id) onSelectReceived(id);
          }}
          className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-700 focus:border-slate-900 focus:ring-1 focus:ring-slate-900 focus:outline-none"
          aria-label={`Select received image for ${label}`}
        >
          <option value="">
            {receivedImages.length > 0
              ? "Choose received image…"
              : "No received images yet"}
          </option>
          {receivedImages.map((img) => (
            <option key={img.transferId} value={img.transferId}>
              {img.name}
            </option>
          ))}
        </select>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onPickLocal(file);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition hover:bg-slate-50"
          title="Load local image strictly in browser RAM for testing"
        >
          <Upload className="h-3 w-3" />
          Local
        </button>
      </div>

      {slot && (
        <p className="truncate text-[11px] text-slate-500" title={slot.name}>
          {slot.source === "local" ? "RAM (local): " : "RAM (P2P): "}
          <span className="font-medium text-slate-700">{slot.name}</span>
        </p>
      )}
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

export function IdCardComposer({
  receivedFiles,
  onGetPreviewUrl,
  onWipeFile,
  onActivity,
  onClose,
}) {
  const receivedImages = useMemo(
    () => (receivedFiles || []).filter(isImageFile),
    [receivedFiles]
  );

  const [frontSlot, setFrontSlot] = useState(null);
  const [backSlot, setBackSlot] = useState(null);
  const [frontRotation, setFrontRotation] = useState(0);
  const [backRotation, setBackRotation] = useState(0);
  const [layout, setLayout] = useState("stacked");
  const [requestedScale, setRequestedScale] = useState(1.0);
  const [grayscale, setGrayscale] = useState(false);
  const [watermarkEnabled, setWatermarkEnabled] = useState(false);
  const [watermarkPurpose, setWatermarkPurpose] = useState(
    "Self-attested for KYC only"
  );
  const [localError, setLocalError] = useState(null);

  const localUrlsRef = useRef(new Set());
  const previousFocusRef = useRef(null);
  const todayLabel = useMemo(() => formatDateDDMMYYYY(new Date()), []);

  // Restore focus to the trigger element when the composer closes.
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

  const sheetLayout = useMemo(
    () =>
      computeIdSheetLayout({
        layout,
        scale: requestedScale,
        gapMm: DEFAULT_CARD_GAP_MM,
      }),
    [layout, requestedScale]
  );

  // Track and revoke only ObjectURLs created by this composer's local file picker.
  const revokeLocalSlotIfNeeded = useCallback((slot) => {
    if (slot?.source === "local" && slot.url && localUrlsRef.current.has(slot.url)) {
      URL.revokeObjectURL(slot.url);
      localUrlsRef.current.delete(slot.url);
    }
  }, []);

  // Activate isolated @media print CSS for A4 portrait sheet.
  useEffect(() => {
    document.body.classList.add("print-sandbox-active");
    const styleEl = document.createElement("style");
    styleEl.setAttribute("data-print-sandbox-page", "true");
    styleEl.textContent = "@media print { @page { size: A4 portrait; margin: 0; } }";
    document.head.appendChild(styleEl);
    return () => {
      document.body.classList.remove("print-sandbox-active");
      styleEl.remove();
    };
  }, []);

  // Clean up any local ObjectURLs on unmount.
  useEffect(() => {
    const urls = localUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  // Escape closes composer safely without interrupting text input or select focus.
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

  const setSlotFromReceived = (side, transferId) => {
    const file = receivedImages.find((item) => item.transferId === transferId);
    if (!file) return;
    const url = onGetPreviewUrl(transferId);
    if (!url) return;
    setLocalError(null);
    const nextSlot = {
      source: "received",
      transferId,
      name: file.name,
      url,
    };
    if (side === "front") {
      revokeLocalSlotIfNeeded(frontSlot);
      setFrontSlot(nextSlot);
      setFrontRotation(0);
    } else {
      revokeLocalSlotIfNeeded(backSlot);
      setBackSlot(nextSlot);
      setBackRotation(0);
    }
  };

  const setSlotFromLocal = (side, file) => {
    if (!isLocalImageFile(file)) {
      setLocalError("Please choose an image file (PNG, JPEG, WebP, etc.).");
      return;
    }
    setLocalError(null);
    const url = URL.createObjectURL(file);
    localUrlsRef.current.add(url);
    const nextSlot = {
      source: "local",
      transferId: null,
      name: file.name,
      url,
    };
    if (side === "front") {
      revokeLocalSlotIfNeeded(frontSlot);
      setFrontSlot(nextSlot);
      setFrontRotation(0);
    } else {
      revokeLocalSlotIfNeeded(backSlot);
      setBackSlot(nextSlot);
      setBackRotation(0);
    }
  };

  const clearSlot = (side) => {
    if (side === "front") {
      revokeLocalSlotIfNeeded(frontSlot);
      setFrontSlot(null);
      setFrontRotation(0);
    } else {
      revokeLocalSlotIfNeeded(backSlot);
      setBackSlot(null);
      setBackRotation(0);
    }
  };

  const handleSwap = () => {
    setFrontSlot(backSlot);
    setBackSlot(frontSlot);
    setFrontRotation(backRotation);
    setBackRotation(frontRotation);
  };

  const handlePrint = () => {
    onActivity?.();
    window.requestAnimationFrame(() => {
      window.print();
    });
  };

  const handleClearAndWipe = () => {
    const receivedIdsToWipe = new Set();
    if (frontSlot?.source === "received" && frontSlot.transferId) {
      receivedIdsToWipe.add(frontSlot.transferId);
    }
    if (backSlot?.source === "received" && backSlot.transferId) {
      receivedIdsToWipe.add(backSlot.transferId);
    }

    revokeLocalSlotIfNeeded(frontSlot);
    revokeLocalSlotIfNeeded(backSlot);
    setFrontSlot(null);
    setBackSlot(null);
    setFrontRotation(0);
    setBackRotation(0);

    for (const url of localUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    localUrlsRef.current.clear();

    for (const id of receivedIdsToWipe) {
      onWipeFile(id);
    }
  };

  const hasAnyCard = Boolean(frontSlot || backSlot);

  const percentRect = (rect) => ({
    left: `${(rect.x / A4_MM.width) * 100}%`,
    top: `${(rect.y / A4_MM.height) * 100}%`,
    width: `${(rect.width / A4_MM.width) * 100}%`,
    height: `${(rect.height / A4_MM.height) * 100}%`,
  });

  const renderCardBox = ({ slot, label, rect, rotation, isPrint }) => {
    const boxStyle = isPrint
      ? {
          position: "absolute",
          left: `${rect.x}mm`,
          top: `${rect.y}mm`,
          width: `${rect.width}mm`,
          height: `${rect.height}mm`,
        }
      : {
          position: "absolute",
          ...percentRect(rect),
        };

    // Hide empty optional back slot during printing so no stray blank box prints.
    if (isPrint && !slot) return null;

    return (
      <div
        style={boxStyle}
        className={`relative flex items-center justify-center overflow-hidden rounded-[2mm] border border-dashed ${
          slot
            ? "border-slate-500 bg-white"
            : "border-slate-300 bg-slate-50/70"
        }`}
      >
        {slot ? (
          <>
            <CardImageContent
              src={slot.url}
              alt={label}
              rotation={rotation}
              grayscale={grayscale}
              isPrint={isPrint}
              rect={rect}
            />
            {watermarkText && (
              <CardWatermarkOverlay text={watermarkText} isPrint={isPrint} />
            )}
          </>
        ) : (
          <div className="px-2 text-center text-[10px] font-medium text-slate-400">
            {label}
            <div className="mt-0.5 text-[9px] font-normal">
              {rect.width} × {rect.height} mm
            </div>
          </div>
        )}
      </div>
    );
  };

  const printPortal =
    typeof document !== "undefined"
      ? createPortal(
          <div className="print-only-portal">
            <div id="print-sandbox-sheet" className="print-sheet-portrait">
              {renderCardBox({
                slot: frontSlot,
                label: "Front",
                rect: sheetLayout.front,
                rotation: frontRotation,
                isPrint: true,
              })}
              {renderCardBox({
                slot: backSlot,
                label: "Back",
                rect: sheetLayout.back,
                rotation: backRotation,
                isPrint: true,
              })}
              {watermarkText && (
                <div
                  className="pointer-events-none absolute inset-x-0 bottom-[6mm] text-center text-[8pt] font-medium text-slate-600"
                  aria-hidden="true"
                >
                  {watermarkText}
                </div>
              )}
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
        aria-labelledby="id-composer-title"
        onClick={onClose}
      >
        <div
          className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          onClick={(event) => event.stopPropagation()}
        >
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white">
                <CreditCard className="h-4 w-4" />
              </span>
              <div>
                <h3
                  id="id-composer-title"
                  className="text-sm font-semibold text-slate-900 sm:text-base"
                >
                  A4 ID-Card Sheet Composer
                </h3>
                <p className="text-xs text-slate-500">
                  True ID-1 size ({ID1_MM.width} × {ID1_MM.height} mm) on A4 (
                  {A4_MM.width} × {A4_MM.height} mm) · Crop guides included
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              aria-label="Close ID card composer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Body: Controls + A4 Preview */}
          <div className="grid flex-1 gap-5 overflow-auto p-4 sm:p-5 lg:grid-cols-[330px_1fr]">
            {/* Left Controls */}
            <div className="space-y-4">
              <SlotPicker
                label="Front Side (Required)"
                slot={frontSlot}
                receivedImages={receivedImages}
                onSelectReceived={(id) => setSlotFromReceived("front", id)}
                onPickLocal={(file) => setSlotFromLocal("front", file)}
                onRotate={() => setFrontRotation((deg) => (deg + 90) % 360)}
                onClear={() => clearSlot("front")}
              />

              <SlotPicker
                label="Back Side (Optional)"
                slot={backSlot}
                receivedImages={receivedImages}
                onSelectReceived={(id) => setSlotFromReceived("back", id)}
                onPickLocal={(file) => setSlotFromLocal("back", file)}
                onRotate={() => setBackRotation((deg) => (deg + 90) % 360)}
                onClear={() => clearSlot("back")}
              />

              <button
                type="button"
                onClick={handleSwap}
                disabled={!frontSlot && !backSlot}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
                Swap Front / Back
              </button>

              {localError && (
                <p className="text-xs font-medium text-rose-600" role="alert">
                  {localError}
                </p>
              )}

              {/* Sheet Options */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <div>
                  <span className="mb-1.5 block font-semibold text-slate-700">
                    Layout
                  </span>
                  <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-slate-200 bg-white">
                    <button
                      type="button"
                      onClick={() => setLayout("stacked")}
                      className={`px-2 py-1.5 font-medium transition ${
                        layout === "stacked"
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      Stacked (Vertical)
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayout("side-by-side")}
                      className={`px-2 py-1.5 font-medium transition ${
                        layout === "side-by-side"
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      Side-by-Side
                    </button>
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label
                      htmlFor="id-scale-slider"
                      className="font-semibold text-slate-700"
                    >
                      Readability Scale
                    </label>
                    <span className="font-mono font-semibold text-slate-900">
                      {sheetLayout.scale.toFixed(2)}×
                      <span className="ml-1 font-normal text-slate-500">
                        ({sheetLayout.front.width}×{sheetLayout.front.height}mm)
                      </span>
                    </span>
                  </div>
                  <input
                    id="id-scale-slider"
                    type="range"
                    min={MIN_CARD_SCALE}
                    max={MAX_CARD_SCALE}
                    step={0.05}
                    value={requestedScale}
                    onChange={(event) =>
                      setRequestedScale(Number.parseFloat(event.target.value))
                    }
                    className="w-full accent-slate-900"
                  />
                  {sheetLayout.wasClamped && (
                    <p className="mt-1 flex items-start gap-1 text-[11px] text-amber-700">
                      <Info className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>
                        Clamped to {sheetLayout.scale.toFixed(2)}× so both cards
                        stay inside A4 safe margins ({sheetLayout.safeMarginMm}
                        mm).
                      </span>
                    </p>
                  )}
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={grayscale}
                    onChange={(event) => setGrayscale(event.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <span>Grayscale B&amp;W (Photocopy look)</span>
                </label>

                <div className="space-y-1.5 border-t border-slate-200 pt-2.5">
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
                      placeholder="Self-attested for KYC only"
                      aria-label="ID card watermark purpose"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-slate-900 focus:ring-1 focus:ring-slate-900 focus:outline-none"
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Right A4 Scaled Preview */}
            <div className="flex flex-col items-center justify-center rounded-2xl bg-slate-200/80 p-4 sm:p-6">
              <div
                className="relative w-full max-w-[380px] overflow-hidden border border-slate-300 bg-white shadow-lg"
                style={{ aspectRatio: `${A4_MM.width} / ${A4_MM.height}` }}
              >
                {/* Safe print margin guide */}
                <div
                  className="pointer-events-none absolute border border-dotted border-slate-200"
                  style={{
                    left: `${(sheetLayout.safeMarginMm / A4_MM.width) * 100}%`,
                    top: `${(sheetLayout.safeMarginMm / A4_MM.height) * 100}%`,
                    right: `${(sheetLayout.safeMarginMm / A4_MM.width) * 100}%`,
                    bottom: `${(sheetLayout.safeMarginMm / A4_MM.height) * 100}%`,
                  }}
                  aria-hidden="true"
                />

                {renderCardBox({
                  slot: frontSlot,
                  label: "Front Side",
                  rect: sheetLayout.front,
                  rotation: frontRotation,
                  isPrint: false,
                })}
                {renderCardBox({
                  slot: backSlot,
                  label: "Back Side (Optional)",
                  rect: sheetLayout.back,
                  rotation: backRotation,
                  isPrint: false,
                })}

                {watermarkText && (
                  <div
                    className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-[7px] font-medium text-slate-600"
                    aria-hidden="true"
                  >
                    {watermarkText}
                  </div>
                )}
              </div>
              <p className="mt-2.5 text-center text-[11px] text-slate-600">
                A4 Preview (210 × 297 mm) · Dashed borders mark physical cut
                guides · Scale print to 100% / Actual Size in OS dialog.
              </p>
            </div>
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
            <span className="text-[11px] text-slate-500">
              All images &amp; watermarks stay strictly in RAM · No uploads or
              downloads.
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleClearAndWipe}
                disabled={!hasAnyCard}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear Sheet &amp; Wipe
              </button>
              <button
                type="button"
                onClick={handlePrint}
                disabled={!hasAnyCard}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Printer className="h-3.5 w-3.5" />
                Print A4 Sheet
              </button>
            </div>
          </div>
        </div>
      </div>

      {printPortal}
    </>
  );
}
