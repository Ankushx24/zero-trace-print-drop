import { useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Link2,
  LogOut,
  Monitor,
  Printer,
  Radio,
  ShieldCheck,
  Smartphone,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useSignaling } from "./hooks/useSignaling.js";
import { useWebRTC } from "./hooks/useWebRTC.js";
import { TransferWorkspace } from "./components/TransferWorkspace.jsx";
import { ErrorBoundary } from "./components/ErrorBoundary.jsx";
import { describeCandidateType } from "./utils/printComposer.js";
import {
  ROOM_CODE_LENGTH,
  buildRoomShareUrl,
  formatCountdown,
  parseRoomFromHash,
} from "./utils/roomHash.js";

const STATUS_META = {
  disconnected: {
    label: "Disconnected",
    classes: "bg-slate-100 text-slate-700 border-slate-200",
    dot: "bg-slate-400",
    icon: WifiOff,
  },
  connecting: {
    label: "Connecting",
    classes: "bg-amber-50 text-amber-800 border-amber-200",
    dot: "bg-amber-500 animate-pulse",
    icon: Wifi,
  },
  waiting: {
    label: "Waiting for Peer",
    classes: "bg-blue-50 text-blue-800 border-blue-200",
    dot: "bg-blue-500 animate-pulse",
    icon: Clock,
  },
  connected: {
    label: "Peer Connected",
    classes: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dot: "bg-emerald-500",
    icon: Users,
  },
  error: {
    label: "Room Full / Error",
    classes: "bg-rose-50 text-rose-800 border-rose-200",
    dot: "bg-rose-500",
    icon: AlertCircle,
  },
};

export default function App() {
  const [activeTab, setActiveTab] = useState("receive");
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [qrLoadedHint, setQrLoadedHint] = useState(false);
  const [copiedField, setCopiedField] = useState(null);
  const [now, setNow] = useState(() => Date.now());

  const {
    signalingUrl,
    status,
    roomCode,
    peerCount,
    expiresAt,
    role,
    error,
    createRoom,
    joinRoom,
    leaveRoom,
    sendSignal,
    subscribeSignaling,
  } = useSignaling();

  const {
    cryptoAvailable,
    iceState,
    channelOpen,
    candidateType,
    turnConfigured,
    webrtcError,
    transfer,
    sentFiles,
    receivedFiles,
    sendFile,
    cancelTransfer,
    getPreviewUrl,
    wipeReceivedFile,
    wipeAllReceivedFiles,
  } = useWebRTC({ sendSignal, subscribeSignaling });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const parsed = parseRoomFromHash(window.location.hash);
    if (!parsed) return;
    setActiveTab("send");
    setJoinCodeInput(parsed);
    setQrLoadedHint(true);
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search
    );
  }, []);

  useEffect(() => {
    if (!expiresAt) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);

  const joinUrl = useMemo(() => {
    if (!roomCode || typeof window === "undefined") return "";
    return buildRoomShareUrl(window.location.origin, roomCode);
  }, [roomCode]);

  const countdown = useMemo(() => {
    if (!expiresAt) return null;
    return formatCountdown(Math.floor((expiresAt - now) / 1000));
  }, [expiresAt, now]);

  const statusMeta = STATUS_META[status] || STATUS_META.disconnected;
  const StatusIcon = statusMeta.icon;

  const candidateInfo = useMemo(
    () => describeCandidateType(candidateType),
    [candidateType]
  );

  const p2pMeta = channelOpen
    ? {
        label: "P2P Ready",
        detail: `ICE connected · DC open · ${candidateInfo.label}`,
        badge: candidateInfo.label,
        tooltip: `Active candidate pair: ${candidateInfo.type} (${candidateInfo.label})`,
        classes: "bg-emerald-50 text-emerald-800 border-emerald-200",
        dot: "bg-emerald-500",
      }
    : iceState === "connecting"
      ? {
          label: "P2P Connecting",
          detail: "ICE negotiating",
          classes: "bg-amber-50 text-amber-800 border-amber-200",
          dot: "bg-amber-500 animate-pulse",
        }
      : iceState === "failed"
        ? {
            label: "P2P Failed",
            detail: "ICE failed",
            classes: "bg-rose-50 text-rose-800 border-rose-200",
            dot: "bg-rose-500",
          }
        : iceState === "disconnected"
          ? {
              label: "P2P Disconnected",
              detail: "ICE disconnected",
              classes: "bg-amber-50 text-amber-800 border-amber-200",
              dot: "bg-amber-500",
            }
          : iceState === "connected"
            ? {
                label: "ICE Connected",
                detail: "DC opening",
                classes: "bg-blue-50 text-blue-800 border-blue-200",
                dot: "bg-blue-500 animate-pulse",
              }
            : {
                label: "P2P Idle",
                detail: "DC closed",
                classes: "bg-slate-100 text-slate-700 border-slate-200",
                dot: "bg-slate-400",
              };

  const handleCopy = async (value, field) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API may be unavailable on non-secure origins.
    }
  };

  const handleTabSwitch = (nextTab) => {
    if (nextTab === activeTab) return;
    setActiveTab(nextTab);
    if (nextTab !== "send") {
      setQrLoadedHint(false);
    }
  };

  const handleJoinSubmit = (event) => {
    event.preventDefault();
    setQrLoadedHint(false);
    joinRoom(joinCodeInput);
  };

  const handleCodeInputChange = (event) => {
    const cleaned = event.target.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, ROOM_CODE_LENGTH);
    setJoinCodeInput(cleaned);
    if (qrLoadedHint) {
      setQrLoadedHint(false);
    }
  };

  const handleReset = () => {
    leaveRoom();
    setQrLoadedHint(false);
    if (activeTab === "send") {
      setJoinCodeInput("");
    }
  };

  const handleRetryConnection = () => {
    if (role === "joiner" && roomCode) {
      const targetCode = roomCode;
      leaveRoom();
      setTimeout(() => {
        joinRoom(targetCode);
      }, 100);
      return;
    }
    leaveRoom();
    setActiveTab("receive");
    createRoom();
  };

  const handleCreateNewRoom = () => {
    leaveRoom();
    setActiveTab("receive");
    setJoinCodeInput("");
    setQrLoadedHint(false);
    createRoom();
  };

  const handleEmergencyReset = () => {
    leaveRoom();
    wipeAllReceivedFiles();
    setActiveTab("receive");
    setJoinCodeInput("");
    setQrLoadedHint(false);
  };

  const showReconnectAction = Boolean(
    error &&
      (error.code === "CONNECTION_LOST" ||
        error.code === "CONNECTION_ERROR" ||
        error.code === "ROOM_EXPIRED")
  );

  const showResetButton =
    Boolean(roomCode) ||
    status === "connecting" ||
    status === "error" ||
    Boolean(error);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 print:hidden">
      <div className="mx-auto flex min-h-screen max-w-3xl flex-col px-4 py-6 sm:px-6 sm:py-10">
        {/* Header */}
        <header className="mb-6 flex flex-col gap-4 print:hidden sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
              <Printer className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">
                Zero-Trace Print Drop
              </h1>
              <p className="text-sm text-slate-500">
                Private room pairing for print shops &amp; campus kiosks
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${statusMeta.classes}`}
              role="status"
              aria-live="polite"
            >
              <span className={`h-2 w-2 rounded-full ${statusMeta.dot}`} />
              <StatusIcon className="h-3.5 w-3.5" />
              <span>Signaling: {statusMeta.label}</span>
            </div>

            <div
              className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${p2pMeta.classes}`}
              role="status"
              aria-live="polite"
              title={p2pMeta.tooltip || p2pMeta.detail}
            >
              <span className={`h-2 w-2 rounded-full ${p2pMeta.dot}`} />
              <Radio className="h-3.5 w-3.5" />
              <span>
                {p2pMeta.label}
                {p2pMeta.badge ? "" : ` (${p2pMeta.detail})`}
              </span>
              {p2pMeta.badge && (
                <span className="rounded-full bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold tracking-tight text-emerald-900 ring-1 ring-emerald-200">
                  {p2pMeta.badge}
                </span>
              )}
            </div>
          </div>
        </header>

        {/* Main Card */}
        <main className="flex-1 space-y-5">
          <ErrorBoundary onReset={handleEmergencyReset}>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {/* Tabs */}
            <div
              className="grid grid-cols-2 border-b border-slate-200 bg-slate-50/80 p-1.5"
              role="tablist"
              aria-label="Pairing mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "receive"}
                onClick={() => handleTabSwitch("receive")}
                className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  activeTab === "receive"
                    ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Monitor className="h-4 w-4 shrink-0" />
                <span className="truncate">Receive (Shop PC)</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "send"}
                onClick={() => handleTabSwitch("send")}
                className={`flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  activeTab === "send"
                    ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Smartphone className="h-4 w-4 shrink-0" />
                <span className="truncate">Send (Phone)</span>
              </button>
            </div>

            <div className="p-5 sm:p-7">
              {/* Error Banner */}
              {error && (
                <div
                  className="mb-5 flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 sm:flex-row sm:items-center sm:justify-between"
                  role="alert"
                >
                  <div className="flex items-start gap-3">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    <div>
                      <p className="font-semibold">{error.code}</p>
                      <p className="mt-0.5 text-rose-700">{error.message}</p>
                    </div>
                  </div>
                  {showReconnectAction && (
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {activeTab === "send" &&
                        joinCodeInput.length === ROOM_CODE_LENGTH && (
                          <button
                            type="button"
                            onClick={() => joinRoom(joinCodeInput)}
                            className="inline-flex items-center rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 transition hover:bg-rose-100"
                          >
                            Reconnect
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={handleCreateNewRoom}
                        className="inline-flex items-center rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
                      >
                        Create New Room
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Active Receive Tab */}
              {activeTab === "receive" && (
                <div className="space-y-6">
                  {role === "creator" && roomCode ? (
                    <div className="grid gap-6 md:grid-cols-[1fr_auto] md:items-center">
                      <div className="space-y-4">
                        <div>
                          <p className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                            Room Code
                          </p>
                          <div className="mt-1.5 flex items-center gap-3">
                            <span className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 font-mono text-3xl font-bold tracking-[0.28em] text-slate-900 sm:text-4xl">
                              {roomCode}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(roomCode, "code")}
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
                              title="Copy room code"
                              aria-label="Copy room code"
                            >
                              {copiedField === "code" ? (
                                <Check className="h-4 w-4 text-emerald-600" />
                              ) : (
                                <Copy className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div>
                          <p className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                            Shareable Join URL
                          </p>
                          <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                            <Link2 className="h-4 w-4 shrink-0 text-slate-400" />
                            <code className="flex-1 truncate text-xs text-slate-700 sm:text-sm">
                              {joinUrl}
                            </code>
                            <button
                              type="button"
                              onClick={() => handleCopy(joinUrl, "url")}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                            >
                              {copiedField === "url" ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  Copy
                                </>
                              )}
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
                          <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                            <Users className="h-3.5 w-3.5" />
                            {peerCount}/2 peers
                          </span>
                          {countdown && (
                            <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 font-mono font-medium text-slate-700">
                              <Clock className="h-3.5 w-3.5" />
                              Expires in {countdown}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                        <QRCodeSVG
                          value={joinUrl}
                          size={168}
                          level="M"
                          includeMargin
                          className="rounded-lg"
                        />
                        <p className="mt-2 text-center text-xs font-medium text-slate-500">
                          Scan from customer&apos;s phone
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center py-6 text-center">
                      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-700">
                        <Monitor className="h-7 w-7" />
                      </div>
                      <h2 className="text-lg font-semibold text-slate-900">
                        Start a temporary receiving room
                      </h2>
                      <p className="mt-1.5 max-w-md text-sm text-slate-500">
                        Generate a one-time 6-character code and QR code for a
                        customer to pair their phone. Rooms expire automatically
                        with zero server storage.
                      </p>
                      <button
                        type="button"
                        onClick={createRoom}
                        disabled={status === "connecting"}
                        className="mt-6 inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {status === "connecting"
                          ? "Creating Room..."
                          : "Create Room"}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Active Send Tab */}
              {activeTab === "send" && (
                <div className="space-y-6">
                  {role === "joiner" && roomCode ? (
                    <div className="flex flex-col items-center py-4 text-center">
                      <div
                        className={`mb-4 flex h-14 w-14 items-center justify-center rounded-2xl ${
                          status === "connected"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-blue-50 text-blue-700"
                        }`}
                      >
                        <Smartphone className="h-7 w-7" />
                      </div>
                      <h2 className="text-lg font-semibold text-slate-900">
                        {status === "connected"
                          ? "Paired with Shop PC"
                          : "Waiting for Shop PC"}
                      </h2>
                      <p className="mt-1 text-sm text-slate-500">
                        Connected to room{" "}
                        <span className="font-mono font-semibold tracking-widest text-slate-900">
                          {roomCode}
                        </span>
                      </p>
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-3 text-sm">
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700">
                          <Users className="h-3.5 w-3.5" />
                          {peerCount}/2 peers
                        </span>
                        {countdown && (
                          <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 font-mono font-medium text-slate-700">
                            <Clock className="h-3.5 w-3.5" />
                            Expires in {countdown}
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <form
                      onSubmit={handleJoinSubmit}
                      className="mx-auto max-w-sm space-y-4 py-4"
                    >
                      <div className="text-center">
                        <h2 className="text-lg font-semibold text-slate-900">
                          Enter the 6-character room code
                        </h2>
                        <p className="mt-1 text-sm text-slate-500">
                          Read the code from the print-shop screen or scan its QR
                          code.
                        </p>
                      </div>

                      <div>
                        <label htmlFor="room-code-input" className="sr-only">
                          Room code
                        </label>
                        <input
                          id="room-code-input"
                          type="text"
                          value={joinCodeInput}
                          onChange={handleCodeInputChange}
                          placeholder="ABC234"
                          autoComplete="off"
                          autoCapitalize="characters"
                          spellCheck="false"
                          maxLength={ROOM_CODE_LENGTH}
                          className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-center font-mono text-2xl font-bold tracking-[0.35em] text-slate-900 uppercase placeholder:text-slate-300 focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 focus:outline-none"
                        />
                        {qrLoadedHint &&
                          joinCodeInput.length === ROOM_CODE_LENGTH && (
                            <p
                              className="mt-2 text-center text-xs font-medium text-emerald-700"
                              role="status"
                            >
                              Room code loaded from QR — tap Join Room
                            </p>
                          )}
                        {joinCodeInput.length > 0 &&
                          joinCodeInput.length < ROOM_CODE_LENGTH && (
                            <p className="mt-1.5 text-center text-xs text-amber-700">
                              Enter all {ROOM_CODE_LENGTH} characters (
                              {joinCodeInput.length}/{ROOM_CODE_LENGTH}) to join.
                            </p>
                          )}
                      </div>

                      <button
                        type="submit"
                        disabled={
                          joinCodeInput.length !== ROOM_CODE_LENGTH ||
                          status === "connecting"
                        }
                        className="inline-flex w-full items-center justify-center rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {status === "connecting" ? "Joining..." : "Join Room"}
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* Reset / Leave Bar */}
              {showResetButton && (
                <div className="mt-6 flex items-center justify-end border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={handleReset}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
                  >
                    <LogOut className="h-4 w-4" />
                    Leave / Reset Room
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Day 2–4 Live P2P File Transfer & Print Workspace */}
          <TransferWorkspace
            activeTab={activeTab}
            cryptoAvailable={cryptoAvailable}
            iceState={iceState}
            channelOpen={channelOpen}
            turnConfigured={turnConfigured}
            webrtcError={webrtcError}
            transfer={transfer}
            sentFiles={sentFiles}
            receivedFiles={receivedFiles}
            onSendFile={sendFile}
            onCancelTransfer={cancelTransfer}
            onGetPreviewUrl={getPreviewUrl}
            onWipeFile={wipeReceivedFile}
            onWipeAll={wipeAllReceivedFiles}
            onRetryConnection={roomCode ? handleRetryConnection : null}
            onCreateNewRoom={handleCreateNewRoom}
          />
          </ErrorBoundary>
        </main>

        {/* Footer */}
        <footer className="mt-6 flex flex-col items-center justify-between gap-2 text-xs text-slate-400 print:hidden sm:flex-row">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" />
            In-memory signaling only · No database or file storage
          </span>
          <span className="font-mono">{signalingUrl}</span>
        </footer>
      </div>
    </div>
  );
}
