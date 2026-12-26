import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  FileText,
  Image as ImageIcon,
  Info,
  Loader2,
  Printer,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
  XCircle,
} from "lucide-react";
import {
  MAX_FILE_SIZE_BYTES,
  formatBytes,
  formatEta,
  formatSpeed,
  shortHash,
  validateFileForTransfer,
} from "../utils/transferProtocol.js";
import { formatCountdown } from "../utils/roomHash.js";
import { FilePreviewModal } from "./FilePreviewModal.jsx";
import { PrintSandboxModal } from "./PrintSandboxModal.jsx";
import { IdCardComposer } from "./IdCardComposer.jsx";

const IDLE_AUTO_WIPE_SECONDS = 600;

function isPreviewable(file) {
  if (!file) return false;
  if (typeof file.mimeType === "string" && file.mimeType.startsWith("image/")) {
    return true;
  }
  if (file.mimeType === "application/pdf") return true;
  return typeof file.name === "string" && file.name.toLowerCase().endsWith(".pdf");
}

function FileTypeIcon({ mimeType, name }) {
  const isImage = typeof mimeType === "string" && mimeType.startsWith("image/");
  if (isImage) {
    return <ImageIcon className="h-4 w-4 text-sky-600" />;
  }
  const isPdf =
    mimeType === "application/pdf" ||
    (typeof name === "string" && name.toLowerCase().endsWith(".pdf"));
  if (isPdf) {
    return <FileText className="h-4 w-4 text-rose-600" />;
  }
  return <FileText className="h-4 w-4 text-slate-500" />;
}

function AckBadge({ status }) {
  switch (status) {
    case "verified":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
          <ShieldCheck className="h-3.5 w-3.5" />
          SHA-256 Verified
        </span>
      );
    case "mismatch":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
          <AlertTriangle className="h-3.5 w-3.5" />
          Hash Mismatch
        </span>
      );
    case "cancelled":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
          <XCircle className="h-3.5 w-3.5" />
          Cancelled
        </span>
      );
    case "error":
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
          <AlertCircle className="h-3.5 w-3.5" />
          Error
        </span>
      );
    case "awaiting-ack":
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
          <Clock className="h-3.5 w-3.5" />
          Awaiting Verification
        </span>
      );
  }
}

function ProgressCard({ transfer, onCancel }) {
  if (!transfer) return null;

  const isActive =
    transfer.status === "hashing" ||
    transfer.status === "sending" ||
    transfer.status === "receiving" ||
    transfer.status === "verifying";

  const statusLabel = {
    hashing: "Computing SHA-256…",
    sending: "Sending over DataChannel…",
    receiving: "Receiving chunks in RAM…",
    verifying: "Verifying SHA-256 integrity…",
    completed: transfer.error ? "Completed with warning" : "Transfer complete",
    cancelled: "Transfer cancelled",
    error: "Transfer failed",
  }[transfer.status] || transfer.status;

  const barColor =
    transfer.status === "error" || (transfer.status === "completed" && transfer.error)
      ? "bg-rose-500"
      : transfer.status === "cancelled"
        ? "bg-slate-400"
        : transfer.status === "completed"
          ? "bg-emerald-500"
          : "bg-slate-900";

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-900">
            {transfer.fileName}
          </p>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-600">
            {isActive ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : transfer.status === "completed" && !transfer.error ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5 text-rose-500" />
            )}
            <span>{statusLabel}</span>
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-sm font-semibold text-slate-900">
            {transfer.percent}%
          </span>
          {isActive && transfer.status !== "verifying" && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
            >
              <X className="h-3.5 w-3.5" />
              Cancel
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className={`h-full rounded-full transition-all duration-150 ${barColor}`}
          style={{ width: `${transfer.percent}%` }}
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span className="font-mono">
          {formatBytes(transfer.bytesTransferred)} / {formatBytes(transfer.totalBytes)}
        </span>
        <div className="flex items-center gap-3 font-mono">
          <span>{formatSpeed(transfer.speedBps)}</span>
          <span>ETA: {formatEta(transfer.etaSec)}</span>
        </div>
      </div>

      {transfer.error && (
        <p className="mt-2 text-xs font-medium text-rose-600">{transfer.error}</p>
      )}
    </div>
  );
}

export function TransferWorkspace({
  activeTab,
  cryptoAvailable,
  iceState = "idle",
  channelOpen,
  turnConfigured = false,
  webrtcError,
  transfer,
  sentFiles,
  receivedFiles,
  onSendFile,
  onCancelTransfer,
  onGetPreviewUrl,
  onWipeFile,
  onWipeAll,
  onRetryConnection = null,
  onCreateNewRoom = null,
}) {
  const fileInputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [selectionError, setSelectionError] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  const [previewState, setPreviewState] = useState(null);
  const [printState, setPrintState] = useState(null);
  const [idComposerOpen, setIdComposerOpen] = useState(false);
  const [autoWipeIdleEnabled, setAutoWipeIdleEnabled] = useState(true);
  const [idleRemainingSec, setIdleRemainingSec] = useState(
    IDLE_AUTO_WIPE_SECONDS
  );
  const [autoWipedNotice, setAutoWipedNotice] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  const lastActivityRef = useRef(Date.now());
  const prevChannelOpenRef = useRef(channelOpen);
  const lastAnnouncedReceivedIdRef = useRef(null);
  const lastVerifiedSentCountRef = useRef(0);
  const onWipeAllRef = useRef(onWipeAll);
  useEffect(() => {
    onWipeAllRef.current = onWipeAll;
  }, [onWipeAll]);

  const hasReceivedFiles = receivedFiles.length > 0;
  const latestReceivedId = receivedFiles[0]?.transferId ?? null;
  const verifiedSentCount = sentFiles.filter(
    (item) => item.ackStatus === "verified"
  ).length;

  const resetIdleTimer = useCallback(() => {
    lastActivityRef.current = Date.now();
    setIdleRemainingSec(IDLE_AUTO_WIPE_SECONDS);
  }, []);

  // Announce peer DataChannel connection transitions for screen readers.
  useEffect(() => {
    if (!prevChannelOpenRef.current && channelOpen) {
      setLiveAnnouncement("Peer connected. Direct DataChannel ready.");
    }
    prevChannelOpenRef.current = channelOpen;
  }, [channelOpen]);

  // Announce received file SHA-256 verification status.
  useEffect(() => {
    if (!latestReceivedId || latestReceivedId === lastAnnouncedReceivedIdRef.current) {
      return;
    }
    lastAnnouncedReceivedIdRef.current = latestReceivedId;
    const latest = receivedFiles[0];
    setLiveAnnouncement(
      latest?.verified
        ? "File received and SHA-256 verified."
        : "File received with SHA-256 hash mismatch."
    );
  }, [latestReceivedId, receivedFiles]);

  // Announce sender-side SHA-256 ACK verification.
  useEffect(() => {
    if (verifiedSentCount > lastVerifiedSentCountRef.current) {
      setLiveAnnouncement("Sent file SHA-256 verified by receiver.");
    }
    lastVerifiedSentCountRef.current = verifiedSentCount;
  }, [verifiedSentCount]);

  // Reset idle countdown on file arrival and clear any prior auto-wipe notice.
  useEffect(() => {
    if (hasReceivedFiles) {
      resetIdleTimer();
      setAutoWipedNotice(false);
    }
  }, [hasReceivedFiles, latestReceivedId, receivedFiles.length, resetIdleTimer]);

  // Auto-wipe idle RAM files after 10 minutes of inactivity when enabled.
  useEffect(() => {
    if (!autoWipeIdleEnabled || !hasReceivedFiles) {
      setIdleRemainingSec(IDLE_AUTO_WIPE_SECONDS);
      return undefined;
    }

    lastActivityRef.current = Date.now();
    setIdleRemainingSec(IDLE_AUTO_WIPE_SECONDS);

    const timer = setInterval(() => {
      const elapsedSec = Math.floor(
        (Date.now() - lastActivityRef.current) / 1000
      );
      const remaining = Math.max(0, IDLE_AUTO_WIPE_SECONDS - elapsedSec);
      setIdleRemainingSec(remaining);
      if (remaining === 0) {
        clearInterval(timer);
        setPreviewState(null);
        setPrintState(null);
        setIdComposerOpen(false);
        onWipeAllRef.current();
        setAutoWipedNotice(true);
        setLiveAnnouncement("Memory auto-wiped after inactivity.");
        setIdleRemainingSec(IDLE_AUTO_WIPE_SECONDS);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [autoWipeIdleEnabled, hasReceivedFiles]);

  const isTransferActive =
    transfer &&
    (transfer.status === "hashing" ||
      transfer.status === "sending" ||
      transfer.status === "receiving" ||
      transfer.status === "verifying");

  const handleFileSelection = (file) => {
    if (!file) return;
    const validation = validateFileForTransfer(file);
    if (!validation.ok) {
      setSelectedFile(null);
      setSelectionError(validation.message);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }
    setSelectedFile(file);
    setSelectionError(null);
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer?.files?.[0];
    handleFileSelection(file);
  };

  const handleSendClick = async () => {
    if (!selectedFile) return;
    const result = await onSendFile(selectedFile);
    if (result?.ok) {
      setSelectedFile(null);
      setSelectionError(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    } else if (result?.error) {
      setSelectionError(result.error);
    }
  };

  const handleOpenPreview = (file) => {
    const url = onGetPreviewUrl(file.transferId);
    if (!url) return;
    resetIdleTimer();
    setPreviewState({ file, url });
  };

  const handleOpenPrint = (file) => {
    const url = onGetPreviewUrl(file.transferId);
    if (!url) return;
    resetIdleTimer();
    setPreviewState(null);
    setPrintState({ file, url });
  };

  const handleWipeSingle = (transferId) => {
    if (previewState?.file?.transferId === transferId) {
      setPreviewState(null);
    }
    if (printState?.file?.transferId === transferId) {
      setPrintState(null);
    }
    onWipeFile(transferId);
    setLiveAnnouncement("File wiped from memory.");
  };

  const handleWipeAllClick = () => {
    setPreviewState(null);
    setPrintState(null);
    setAutoWipedNotice(false);
    onWipeAll();
    setLiveAnnouncement("All received files wiped from memory.");
  };

  const canSend =
    Boolean(selectedFile) &&
    channelOpen &&
    cryptoAvailable &&
    !isTransferActive;

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            P2P File Transfer Engine
          </h2>
          <p className="text-xs text-slate-500">
            Native WebRTC DataChannel · 16 KiB chunks · End-to-end SHA-256
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          RAM-only · No server uploads
        </span>
      </div>

      <div className="space-y-4 p-5 sm:p-6">
        {/* Secure Context Warning */}
        {!cryptoAvailable && (
          <div
            className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 sm:text-sm"
            role="alert"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">Secure context required for SHA-256</p>
              <p className="mt-0.5 text-amber-800">
                <code>window.crypto.subtle</code> is unavailable (e.g., plain HTTP
                on a non-localhost LAN IP). Open the app via{" "}
                <code>http://localhost:5173</code> or HTTPS to hash and transfer
                files safely.
              </p>
            </div>
          </div>
        )}

        {/* ICE Failure / Disconnect Recovery Banner */}
        {(iceState === "failed" || iceState === "disconnected") && (
          <div
            className={`flex flex-col gap-3 rounded-xl border px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between sm:text-sm ${
              iceState === "failed"
                ? "border-rose-200 bg-rose-50 text-rose-900"
                : "border-amber-200 bg-amber-50 text-amber-900"
            }`}
            role="alert"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  iceState === "failed" ? "text-rose-600" : "text-amber-600"
                }`}
              />
              <div>
                <p className="font-semibold">
                  {iceState === "failed"
                    ? "Direct P2P connection failed"
                    : "Direct P2P connection interrupted"}
                </p>
                <p
                  className={`mt-0.5 text-xs ${
                    iceState === "failed" ? "text-rose-800" : "text-amber-800"
                  }`}
                >
                  {turnConfigured
                    ? "Verify TURN server reachability, credentials, and open UDP/TCP ports."
                    : "Symmetric NATs or strict campus Wi-Fi may block direct STUN connections and require configuring VITE_TURN_URL from deploy/turnserver.conf.example."}
                </p>
              </div>
            </div>

            {(onRetryConnection || onCreateNewRoom) && (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {activeTab === "send" && onRetryConnection && (
                  <button
                    type="button"
                    onClick={onRetryConnection}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Retry
                  </button>
                )}
                {onCreateNewRoom && (
                  <button
                    type="button"
                    onClick={onCreateNewRoom}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {activeTab === "send" ? "Create New Room" : "Retry / Create New Room"}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* WebRTC Error Banner */}
        {webrtcError && iceState !== "failed" && (
          <div
            className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 sm:text-sm"
            role="alert"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{webrtcError}</span>
          </div>
        )}

        {/* Send Mode */}
        {activeTab === "send" && (
          <div className="space-y-5">
            {/* Drag & Drop Picker */}
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`cursor-pointer rounded-2xl border-2 border-dashed px-5 py-7 text-center transition ${
                isDragging
                  ? "border-slate-900 bg-slate-100"
                  : "border-slate-300 bg-slate-50/70 hover:border-slate-400 hover:bg-slate-50"
              }`}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                className="sr-only"
                onChange={(event) =>
                  handleFileSelection(event.target.files?.[0])
                }
              />
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-white text-slate-700 shadow-xs ring-1 ring-slate-200">
                <UploadCloud className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-slate-900">
                Drop a file here or click to browse
              </p>
              <p className="mt-1 text-xs text-slate-500">
                PDF, images, or documents up to {formatBytes(MAX_FILE_SIZE_BYTES)}{" "}
                (in-memory cap)
              </p>
            </div>

            {selectionError && (
              <p className="text-xs font-medium text-rose-600" role="alert">
                {selectionError}
              </p>
            )}

            {/* Selected File Card + Send Button */}
            {selectedFile && (
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100">
                    <FileTypeIcon
                      mimeType={selectedFile.type}
                      name={selectedFile.name}
                    />
                  </div>
                  <div className="min-w-0">
                    <p
                      className="truncate text-sm font-medium text-slate-900"
                      title={selectedFile.name}
                    >
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {formatBytes(selectedFile.size)} ·{" "}
                      {selectedFile.type || "application/octet-stream"}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null);
                      setSelectionError(null);
                      if (fileInputRef.current) fileInputRef.current.value = "";
                    }}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={handleSendClick}
                    disabled={!canSend}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send File
                  </button>
                </div>
              </div>
            )}

            {!channelOpen && (
              <p className="text-xs text-slate-500">
                Join a room from the panel above to open the direct WebRTC
                DataChannel before sending.
              </p>
            )}

            {/* Active Send Progress */}
            {transfer && transfer.direction === "send" && (
              <ProgressCard transfer={transfer} onCancel={onCancelTransfer} />
            )}

            {/* Sent History */}
            {sentFiles.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                  Sent This Session ({sentFiles.length})
                </h3>
                <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                  {sentFiles.map((item) => (
                    <li
                      key={item.transferId}
                      className="flex flex-col gap-2 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <FileTypeIcon mimeType={item.mimeType} name={item.name} />
                        <div className="min-w-0">
                          <p
                            className="truncate text-sm font-medium text-slate-900"
                            title={item.name}
                          >
                            {item.name}
                          </p>
                          <p className="font-mono text-xs text-slate-500">
                            {formatBytes(item.size)} · SHA-256:{" "}
                            {shortHash(item.sha256)}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0">
                        <AckBadge status={item.ackStatus} />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Receive Mode */}
        {activeTab === "receive" && (
          <div className="space-y-5">
            {/* Incoming Progress */}
            {transfer && transfer.direction === "receive" && (
              <ProgressCard transfer={transfer} onCancel={onCancelTransfer} />
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Received in Memory ({receivedFiles.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIdComposerOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50"
                >
                  <CreditCard className="h-3.5 w-3.5" />
                  ID Card Sheet (A4)
                </button>
                {receivedFiles.length > 0 && (
                  <button
                    type="button"
                    onClick={handleWipeAllClick}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Wipe All
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs text-slate-600">
              <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700 select-none">
                <input
                  type="checkbox"
                  checked={autoWipeIdleEnabled}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setAutoWipeIdleEnabled(checked);
                    if (checked) {
                      resetIdleTimer();
                    }
                  }}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                />
                <span>Auto-wipe idle RAM files (10 min)</span>
              </label>

              {autoWipeIdleEnabled && hasReceivedFiles && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-mono text-[11px] font-medium text-slate-600"
                  title="Idle auto-wipe countdown (resets on preview, print, or new file)"
                >
                  <Clock className="h-3 w-3 text-slate-400" />
                  {formatCountdown(idleRemainingSec)}
                </span>
              )}
            </div>

            {autoWipedNotice && !hasReceivedFiles && (
              <div
                className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900"
                role="status"
                aria-live="polite"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                  Memory auto-wiped after inactivity
                </span>
                <button
                  type="button"
                  onClick={() => setAutoWipedNotice(false)}
                  className="inline-flex h-5 w-5 items-center justify-center rounded text-amber-700 transition hover:bg-amber-100"
                  aria-label="Dismiss auto-wipe notice"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {receivedFiles.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-8 text-center">
                <p className="text-sm font-medium text-slate-700">
                  {channelOpen
                    ? "DataChannel open — ready to receive files"
                    : "Waiting for peer DataChannel connection"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Incoming files stay strictly in React RAM with no auto-download,
                  localStorage, or IndexedDB persistence.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                {receivedFiles.map((file) => {
                  const canPreview = isPreviewable(file);
                  return (
                    <li
                      key={file.transferId}
                      className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-start gap-2.5 sm:items-center">
                        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 sm:mt-0">
                          <FileTypeIcon
                            mimeType={file.mimeType}
                            name={file.name}
                          />
                        </div>
                        <div className="min-w-0">
                          <p
                            className="truncate text-sm font-medium text-slate-900"
                            title={file.name}
                          >
                            {file.name}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span className="font-mono">
                              {formatBytes(file.size)}
                            </span>
                            <span>·</span>
                            <span className="font-mono">
                              SHA-256: {shortHash(file.computedSha256)}
                            </span>
                            {file.verified ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
                                <ShieldCheck className="h-3 w-3" />
                                Verified
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 font-medium text-rose-700">
                                <AlertTriangle className="h-3 w-3" />
                                Hash Mismatch
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {canPreview ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenPreview(file)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenPrint(file)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-900 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                            >
                              <Printer className="h-3.5 w-3.5" />
                              Print-Only
                            </button>
                          </>
                        ) : (
                          <span className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-500">
                            No in-tab preview
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleWipeSingle(file.transferId)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Wipe from Memory
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* Honest STUN/TURN note */}
        <p className="flex items-start gap-1.5 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
          <span>
            {turnConfigured
              ? "Public STUN plus a configured TURN relay are active. Check the status pill badge after pairing to see host (Same LAN), srflx (STUN Direct), or relay (TURN Relay)."
              : "Using public STUN servers only (stun.l.google.com). Restrictive symmetric NATs may require optional VITE_TURN_* env vars (see deploy/docker-compose.turn.yml)."}
          </span>
        </p>
      </div>

      {previewState && (
        <FilePreviewModal
          file={previewState.file}
          previewUrl={previewState.url}
          onClose={() => setPreviewState(null)}
          onWipe={handleWipeSingle}
        />
      )}

      {printState && (
        <PrintSandboxModal
          file={printState.file}
          previewUrl={printState.url}
          onActivity={resetIdleTimer}
          onClose={() => setPrintState(null)}
          onWipe={handleWipeSingle}
        />
      )}

      {idComposerOpen && (
        <IdCardComposer
          receivedFiles={receivedFiles}
          onGetPreviewUrl={onGetPreviewUrl}
          onWipeFile={handleWipeSingle}
          onActivity={resetIdleTimer}
          onClose={() => setIdComposerOpen(false)}
        />
      )}
    </section>
  );
}
