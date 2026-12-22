import { useCallback, useEffect, useRef, useState } from "react";
import {
  BUFFERED_AMOUNT_HIGH,
  BUFFERED_AMOUNT_LOW,
  CHUNK_SIZE,
  CONTROL_TYPES,
  MAX_FILE_SIZE_BYTES,
  bufferToHex,
  getChunkCount,
  parseControlMessage,
  validateFileForTransfer,
  verifyHashMatch,
} from "../utils/transferProtocol.js";
import { buildIceServers, describeCandidateType } from "../utils/printComposer.js";

const DATA_CHANNEL_LABEL = "file-drop";
const PROGRESS_THROTTLE_MS = 75;
const CANDIDATE_STATS_RETRY_MS = 400;

function extractSelectedCandidateType(stats) {
  if (!stats || typeof stats.forEach !== "function") {
    return "unknown";
  }

  let selectedPair = null;
  let fallbackPair = null;

  stats.forEach((report) => {
    if (report.type === "transport" && report.selectedCandidatePairId) {
      const candidatePair = stats.get(report.selectedCandidatePairId);
      if (candidatePair) {
        selectedPair = candidatePair;
      }
    } else if (
      report.type === "candidate-pair" &&
      report.state === "succeeded" &&
      (report.selected || report.nominated)
    ) {
      if (!fallbackPair || report.selected) {
        fallbackPair = report;
      }
    }
  });

  const activePair = selectedPair || fallbackPair;
  if (!activePair) return "unknown";

  const localCandidate = activePair.localCandidateId
    ? stats.get(activePair.localCandidateId)
    : null;
  const remoteCandidate = activePair.remoteCandidateId
    ? stats.get(activePair.remoteCandidateId)
    : null;

  // Prefer relay if either side goes through TURN; otherwise prefer local candidateType.
  if (
    localCandidate?.candidateType === "relay" ||
    remoteCandidate?.candidateType === "relay"
  ) {
    return "relay";
  }
  const rawType = localCandidate?.candidateType || remoteCandidate?.candidateType;
  return describeCandidateType(rawType).type;
}

function createTransferId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `tx-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function hasSubtleCrypto() {
  return (
    typeof window !== "undefined" &&
    Boolean(window.crypto && window.crypto.subtle && window.crypto.subtle.digest)
  );
}

function normalizeIceState(rawState) {
  switch (rawState) {
    case "new":
    case "checking":
      return "connecting";
    case "connected":
    case "completed":
      return "connected";
    case "disconnected":
      return "disconnected";
    case "failed":
      return "failed";
    case "closed":
    default:
      return "idle";
  }
}

function makeProgressSnapshot({
  direction,
  transferId,
  fileName,
  bytesTransferred,
  totalBytes,
  startedAt,
  status,
  error = null,
}) {
  const safeTotal = totalBytes > 0 ? totalBytes : 0;
  const clampedBytes = Math.min(Math.max(0, bytesTransferred), safeTotal);
  const percent =
    safeTotal > 0 ? Math.min(100, Math.round((clampedBytes / safeTotal) * 100)) : 0;
  const elapsedSec = startedAt ? Math.max(0.001, (performance.now() - startedAt) / 1000) : 0;
  const speedBps =
    elapsedSec > 0 && clampedBytes > 0 ? clampedBytes / elapsedSec : 0;
  const remainingBytes = Math.max(0, safeTotal - clampedBytes);
  const etaSec =
    status === "completed" || status === "verifying"
      ? 0
      : speedBps > 0
        ? remainingBytes / speedBps
        : null;

  return {
    direction,
    transferId,
    fileName,
    bytesTransferred: clampedBytes,
    totalBytes: safeTotal,
    percent,
    speedBps,
    etaSec,
    status,
    error,
  };
}

/**
 * Wait until dc.bufferedAmount drops to or below BUFFERED_AMOUNT_LOW.
 * Always settles cleanly on abort, channel close, or error so sending never hangs.
 */
function waitForBufferedAmountLow(dc, signal) {
  if (signal.aborted) {
    return Promise.reject(new DOMException("Transfer cancelled", "AbortError"));
  }
  if (dc.readyState !== "open") {
    return Promise.reject(new Error("DataChannel closed during transfer."));
  }
  if (dc.bufferedAmount <= BUFFERED_AMOUNT_LOW) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      dc.removeEventListener("bufferedamountlow", onLow);
      dc.removeEventListener("close", onClose);
      dc.removeEventListener("error", onError);
      signal.removeEventListener("abort", onAbort);
    };

    const onLow = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      reject(new Error("DataChannel closed during transfer."));
    };
    const onError = () => {
      cleanup();
      reject(new Error("DataChannel error during transfer."));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException("Transfer cancelled", "AbortError"));
    };

    dc.addEventListener("bufferedamountlow", onLow);
    dc.addEventListener("close", onClose);
    dc.addEventListener("error", onError);
    signal.addEventListener("abort", onAbort, { once: true });

    // Guard against race where bufferedAmount drained before listener attachment.
    if (dc.readyState !== "open") {
      onClose();
    } else if (dc.bufferedAmount <= BUFFERED_AMOUNT_LOW) {
      onLow();
    }
  });
}

async function computeSha256Hex(arrayBuffer) {
  if (!hasSubtleCrypto()) {
    throw new Error(
      "Web Crypto (crypto.subtle) is unavailable in this browser context. Use localhost or HTTPS."
    );
  }
  const digest = await window.crypto.subtle.digest("SHA-256", arrayBuffer);
  return bufferToHex(digest);
}

/**
 * Native WebRTC DataChannel hook for Day 2 Zero-Trace Print Drop.
 * Uses deterministic glare-free roles matching Day 1 tabs:
 *  - sender (Joiner / Send tab): creates DataChannel + SDP offer on `room-joined`.
 *  - receiver (Creator / Receive tab): waits for SDP offer, attaches `ondatachannel`, sends answer.
 */
export function useWebRTC({ sendSignal, subscribeSignaling }) {
  const cryptoAvailable = hasSubtleCrypto();

  const pcRef = useRef(null);
  const dcRef = useRef(null);
  const generationRef = useRef(0);
  const iceQueueRef = useRef([]);
  const sendAbortRef = useRef(null);
  const activeSendIdRef = useRef(null);
  const incomingRef = useRef(null);
  const previewUrlsRef = useRef(new Map());
  const receivedFilesCountRef = useRef(0);
  const statsRetryTimerRef = useRef(null);

  const iceServersRef = useRef(
    buildIceServers(
      typeof import.meta !== "undefined" ? import.meta.env : {}
    )
  );
  const turnConfigured = iceServersRef.current.some((entry) => {
    const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
    return urls.some((u) => typeof u === "string" && /^turns?:/i.test(u));
  });

  const [iceState, setIceState] = useState("idle");
  const [channelOpen, setChannelOpen] = useState(false);
  const [candidateType, setCandidateType] = useState("unknown");
  const [webrtcError, setWebrtcError] = useState(null);
  const [transfer, setTransfer] = useState(null);
  const [sentFiles, setSentFiles] = useState([]);
  const [receivedFiles, setReceivedFiles] = useState([]);

  useEffect(() => {
    receivedFilesCountRef.current = receivedFiles.length;
  }, [receivedFiles.length]);

  // Warn before closing/refreshing tab only if un-wiped received files remain in RAM.
  useEffect(() => {
    const handleBeforeUnload = (event) => {
      if (receivedFilesCountRef.current > 0) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  const revokePreviewUrl = useCallback((transferId) => {
    const existing = previewUrlsRef.current.get(transferId);
    if (existing) {
      URL.revokeObjectURL(existing);
      previewUrlsRef.current.delete(transferId);
    }
  }, []);

  const revokeAllPreviewUrls = useCallback(() => {
    for (const url of previewUrlsRef.current.values()) {
      URL.revokeObjectURL(url);
    }
    previewUrlsRef.current.clear();
  }, []);

  const sendControl = useCallback((message) => {
    const dc = dcRef.current;
    if (!dc || dc.readyState !== "open") {
      return false;
    }
    try {
      dc.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }, []);

  const cancelInFlightTransfer = useCallback(
    ({ notifyPeer = true, reason = "Transfer cancelled." } = {}) => {
      let didCancel = false;

      if (sendAbortRef.current) {
        didCancel = true;
        const txId = activeSendIdRef.current;
        sendAbortRef.current.abort();
        sendAbortRef.current = null;
        activeSendIdRef.current = null;
        if (notifyPeer && txId) {
          sendControl({ type: CONTROL_TYPES.FILE_CANCEL, transferId: txId });
        }
        if (txId) {
          setSentFiles((prev) =>
            prev.map((item) =>
              item.transferId === txId && item.ackStatus === "awaiting-ack"
                ? { ...item, ackStatus: "cancelled", error: reason }
                : item
            )
          );
        }
      }

      if (incomingRef.current) {
        didCancel = true;
        const txId = incomingRef.current.transferId;
        incomingRef.current = null;
        if (notifyPeer && txId) {
          sendControl({ type: CONTROL_TYPES.FILE_CANCEL, transferId: txId });
        }
      }

      if (didCancel) {
        setTransfer((prev) =>
          prev
            ? {
                ...prev,
                status: "cancelled",
                etaSec: null,
                error: reason,
              }
            : null
        );
      }
    },
    [sendControl]
  );

  const teardownConnection = useCallback(
    ({ clearFiles = false, nextIceState = "idle", reason = "Peer disconnected." } = {}) => {
      generationRef.current += 1;

      if (statsRetryTimerRef.current) {
        clearTimeout(statsRetryTimerRef.current);
        statsRetryTimerRef.current = null;
      }

      cancelInFlightTransfer({ notifyPeer: false, reason });
      iceQueueRef.current = [];
      incomingRef.current = null;

      const dc = dcRef.current;
      dcRef.current = null;
      if (dc) {
        dc.onopen = null;
        dc.onclose = null;
        dc.onerror = null;
        dc.onmessage = null;
        try {
          dc.close();
        } catch {
          // Ignore close errors on already-closing channels.
        }
      }

      const pc = pcRef.current;
      pcRef.current = null;
      if (pc) {
        pc.onicecandidate = null;
        pc.oniceconnectionstatechange = null;
        pc.onconnectionstatechange = null;
        pc.ondatachannel = null;
        try {
          pc.close();
        } catch {
          // Ignore close errors on already-closing peer connections.
        }
      }

      setChannelOpen(false);
      setCandidateType("unknown");
      setIceState(nextIceState);
      setWebrtcError(null);

      if (clearFiles) {
        revokeAllPreviewUrls();
        setSentFiles([]);
        setReceivedFiles([]);
        setTransfer(null);
      }
    },
    [cancelInFlightTransfer, revokeAllPreviewUrls]
  );

  const flushIceQueue = useCallback(async (pc, expectedGen) => {
    if (!pc || !pc.remoteDescription || !pc.remoteDescription.type) {
      return;
    }
    while (iceQueueRef.current.length > 0) {
      if (generationRef.current !== expectedGen || pcRef.current !== pc) {
        return;
      }
      const candidate = iceQueueRef.current.shift();
      try {
        await pc.addIceCandidate(candidate);
      } catch (err) {
        console.warn("[webrtc] Failed to add buffered ICE candidate:", err);
      }
    }
  }, []);

  const handleCompleteReceive = useCallback(
    async (finished, completeMsg, expectedGen) => {
      const assembledBytes = finished.bytesReceived;
      const matchesSize = assembledBytes === finished.size;
      const expectedHash = completeMsg.sha256;
      const metaHashMatch = verifyHashMatch(finished.sha256, expectedHash);

      if (!matchesSize || !metaHashMatch) {
        const errorMessage = !matchesSize
          ? `Incomplete file received (${assembledBytes} of ${finished.size} bytes).`
          : "Transfer metadata SHA-256 mismatch.";
        sendControl({
          type: CONTROL_TYPES.FILE_ERROR,
          transferId: finished.transferId,
          message: errorMessage,
        });
        setTransfer((prev) =>
          prev?.transferId === finished.transferId
            ? { ...prev, status: "error", etaSec: null, error: errorMessage }
            : prev
        );
        return;
      }

      const blob = new Blob(finished.chunks, {
        type: finished.mimeType || "application/octet-stream",
      });

      if (!hasSubtleCrypto()) {
        const errorMessage =
          "Cannot verify SHA-256: Web Crypto (crypto.subtle) requires HTTPS or localhost.";
        sendControl({
          type: CONTROL_TYPES.FILE_ERROR,
          transferId: finished.transferId,
          message: errorMessage,
        });
        setWebrtcError(errorMessage);
        setTransfer((prev) =>
          prev?.transferId === finished.transferId
            ? { ...prev, status: "error", etaSec: null, error: errorMessage }
            : prev
        );
        return;
      }

      setTransfer(
        makeProgressSnapshot({
          direction: "receive",
          transferId: finished.transferId,
          fileName: finished.name,
          bytesTransferred: finished.size,
          totalBytes: finished.size,
          startedAt: finished.startedAt,
          status: "verifying",
        })
      );

      let computedSha256;
      try {
        const fullBuffer = await blob.arrayBuffer();
        if (generationRef.current !== expectedGen) return;
        computedSha256 = await computeSha256Hex(fullBuffer);
        if (generationRef.current !== expectedGen) return;
      } catch (err) {
        const errorMessage = err?.message || "Failed to compute SHA-256 on receiver.";
        sendControl({
          type: CONTROL_TYPES.FILE_ERROR,
          transferId: finished.transferId,
          message: errorMessage,
        });
        setTransfer((prev) =>
          prev?.transferId === finished.transferId
            ? { ...prev, status: "error", etaSec: null, error: errorMessage }
            : prev
        );
        return;
      }

      const verified = verifyHashMatch(expectedHash, computedSha256);

      sendControl({
        type: CONTROL_TYPES.FILE_ACK,
        transferId: finished.transferId,
        verified,
        computedSha256,
      });

      const receivedRecord = {
        transferId: finished.transferId,
        name: finished.name,
        size: finished.size,
        mimeType: finished.mimeType || "application/octet-stream",
        blob,
        expectedSha256: expectedHash,
        computedSha256,
        verified,
        receivedAt: Date.now(),
      };

      setReceivedFiles((prev) => [receivedRecord, ...prev]);
      setTransfer(
        makeProgressSnapshot({
          direction: "receive",
          transferId: finished.transferId,
          fileName: finished.name,
          bytesTransferred: finished.size,
          totalBytes: finished.size,
          startedAt: finished.startedAt,
          status: "completed",
          error: verified ? null : "SHA-256 mismatch detected!",
        })
      );
    },
    [sendControl]
  );

  const handleDataChannelMessage = useCallback(
    (event, expectedGen) => {
      if (generationRef.current !== expectedGen) return;

      // Binary chunk path
      if (typeof event.data !== "string") {
        const incoming = incomingRef.current;
        if (!incoming) return;

        const chunk =
          event.data instanceof ArrayBuffer
            ? event.data
            : event.data?.buffer instanceof ArrayBuffer
              ? event.data.buffer.slice(
                  event.data.byteOffset,
                  event.data.byteOffset + event.data.byteLength
                )
              : null;

        if (!chunk) return;

        if (incoming.bytesReceived + chunk.byteLength > MAX_FILE_SIZE_BYTES) {
          const msg = "Incoming stream exceeded in-memory safety limit.";
          sendControl({
            type: CONTROL_TYPES.FILE_ERROR,
            transferId: incoming.transferId,
            message: msg,
          });
          incomingRef.current = null;
          setTransfer((prev) =>
            prev?.transferId === incoming.transferId
              ? { ...prev, status: "error", etaSec: null, error: msg }
              : prev
          );
          return;
        }

        if (incoming.bytesReceived + chunk.byteLength > incoming.size) {
          const msg = "Received more bytes than declared in file metadata.";
          sendControl({
            type: CONTROL_TYPES.FILE_ERROR,
            transferId: incoming.transferId,
            message: msg,
          });
          incomingRef.current = null;
          setTransfer((prev) =>
            prev?.transferId === incoming.transferId
              ? { ...prev, status: "error", etaSec: null, error: msg }
              : prev
          );
          return;
        }

        incoming.chunks.push(chunk);
        incoming.bytesReceived += chunk.byteLength;
        incoming.chunksReceived += 1;

        const now = performance.now();
        if (
          incoming.chunksReceived === 1 ||
          incoming.bytesReceived === incoming.size ||
          now - incoming.lastUiUpdate >= PROGRESS_THROTTLE_MS
        ) {
          incoming.lastUiUpdate = now;
          setTransfer(
            makeProgressSnapshot({
              direction: "receive",
              transferId: incoming.transferId,
              fileName: incoming.name,
              bytesTransferred: incoming.bytesReceived,
              totalBytes: incoming.size,
              startedAt: incoming.startedAt,
              status: "receiving",
            })
          );
        }
        return;
      }

      // JSON control message path
      const message = parseControlMessage(event.data);
      if (!message) {
        console.warn("[webrtc] Ignored invalid DataChannel control message");
        return;
      }

      switch (message.type) {
        case CONTROL_TYPES.FILE_META: {
          if (incomingRef.current) {
            sendControl({
              type: CONTROL_TYPES.FILE_ERROR,
              transferId: message.transferId,
              message: "Receiver is already receiving another file.",
            });
            return;
          }

          const startedAt = performance.now();
          incomingRef.current = {
            ...message,
            chunks: [],
            bytesReceived: 0,
            chunksReceived: 0,
            startedAt,
            lastUiUpdate: startedAt,
          };

          setTransfer(
            makeProgressSnapshot({
              direction: "receive",
              transferId: message.transferId,
              fileName: message.name,
              bytesTransferred: 0,
              totalBytes: message.size,
              startedAt,
              status: "receiving",
            })
          );
          break;
        }

        case CONTROL_TYPES.FILE_COMPLETE: {
          const incoming = incomingRef.current;
          if (!incoming || incoming.transferId !== message.transferId) {
            return;
          }
          // Detach snapshot before async SHA-256 verification so sequential transfers don't collide.
          incomingRef.current = null;
          void handleCompleteReceive(incoming, message, expectedGen);
          break;
        }

        case CONTROL_TYPES.FILE_ACK: {
          setSentFiles((prev) =>
            prev.map((item) =>
              item.transferId === message.transferId
                ? {
                    ...item,
                    ackStatus: message.verified ? "verified" : "mismatch",
                    receiverSha256: message.computedSha256,
                    error: message.verified
                      ? null
                      : "Receiver reported a SHA-256 mismatch.",
                  }
                : item
            )
          );
          break;
        }

        case CONTROL_TYPES.FILE_CANCEL: {
          if (incomingRef.current?.transferId === message.transferId) {
            incomingRef.current = null;
            setTransfer((prev) =>
              prev?.transferId === message.transferId
                ? {
                    ...prev,
                    status: "cancelled",
                    etaSec: null,
                    error: "Sender cancelled the transfer.",
                  }
                : prev
            );
          } else if (activeSendIdRef.current === message.transferId) {
            cancelInFlightTransfer({
              notifyPeer: false,
              reason: "Receiver cancelled the transfer.",
            });
          }
          break;
        }

        case CONTROL_TYPES.FILE_ERROR: {
          if (activeSendIdRef.current === message.transferId) {
            cancelInFlightTransfer({
              notifyPeer: false,
              reason: message.message,
            });
          }
          setSentFiles((prev) =>
            prev.map((item) =>
              item.transferId === message.transferId
                ? { ...item, ackStatus: "error", error: message.message }
                : item
            )
          );
          if (incomingRef.current?.transferId === message.transferId) {
            incomingRef.current = null;
            setTransfer((prev) =>
              prev?.transferId === message.transferId
                ? { ...prev, status: "error", etaSec: null, error: message.message }
                : prev
            );
          }
          break;
        }

        default:
          break;
      }
    },
    [cancelInFlightTransfer, handleCompleteReceive, sendControl]
  );

  const inspectCandidatePair = useCallback(async (pc, expectedGen, allowRetry = true) => {
    if (!pc || typeof pc.getStats !== "function") return;
    if (generationRef.current !== expectedGen || pcRef.current !== pc) return;
    try {
      const stats = await pc.getStats();
      if (generationRef.current !== expectedGen || pcRef.current !== pc) return;
      const detected = extractSelectedCandidateType(stats);
      setCandidateType(detected);
      if (detected === "unknown" && allowRetry) {
        if (statsRetryTimerRef.current) {
          clearTimeout(statsRetryTimerRef.current);
        }
        statsRetryTimerRef.current = setTimeout(() => {
          statsRetryTimerRef.current = null;
          void inspectCandidatePair(pc, expectedGen, false);
        }, CANDIDATE_STATS_RETRY_MS);
      }
    } catch {
      if (generationRef.current === expectedGen) {
        setCandidateType("unknown");
      }
    }
  }, []);

  const attachDataChannel = useCallback(
    (dc, expectedGen) => {
      dc.binaryType = "arraybuffer";
      dc.bufferedAmountLowThreshold = BUFFERED_AMOUNT_LOW;
      dcRef.current = dc;

      dc.onopen = () => {
        if (generationRef.current !== expectedGen || dcRef.current !== dc) return;
        setChannelOpen(true);
        setWebrtcError(null);
        void inspectCandidatePair(pcRef.current, expectedGen, true);
      };

      dc.onclose = () => {
        if (generationRef.current !== expectedGen || dcRef.current !== dc) return;
        setChannelOpen(false);
        setCandidateType("unknown");
        cancelInFlightTransfer({
          notifyPeer: false,
          reason: "DataChannel closed.",
        });
      };

      dc.onerror = () => {
        if (generationRef.current !== expectedGen || dcRef.current !== dc) return;
        setWebrtcError("WebRTC DataChannel encountered a connection error.");
      };

      dc.onmessage = (event) => {
        handleDataChannelMessage(event, expectedGen);
      };

      if (dc.readyState === "open") {
        setChannelOpen(true);
        void inspectCandidatePair(pcRef.current, expectedGen, true);
      }
    },
    [cancelInFlightTransfer, handleDataChannelMessage, inspectCandidatePair]
  );

  const createPeerConnection = useCallback(
    (expectedGen) => {
      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      pcRef.current = pc;

      pc.onicecandidate = (event) => {
        if (generationRef.current !== expectedGen || pcRef.current !== pc) return;
        if (event.candidate) {
          sendSignal({
            kind: "ice",
            candidate:
              typeof event.candidate.toJSON === "function"
                ? event.candidate.toJSON()
                : event.candidate,
          });
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (generationRef.current !== expectedGen || pcRef.current !== pc) return;
        const normalized = normalizeIceState(pc.iceConnectionState);
        setIceState(normalized);
        if (normalized === "connected") {
          setWebrtcError(null);
        } else if (normalized === "failed") {
          setChannelOpen(false);
          setCandidateType("unknown");
          setWebrtcError(
            turnConfigured
              ? "WebRTC ICE negotiation failed even with TURN configured. Verify TURN URL/credentials and firewall UDP/TCP ports."
              : "Direct P2P ICE negotiation failed (likely symmetric NAT or strict campus Wi-Fi). Configure VITE_TURN_URL from deploy/turnserver.conf.example to enable a TURN relay."
          );
        }
      };

      pc.onconnectionstatechange = () => {
        if (generationRef.current !== expectedGen || pcRef.current !== pc) return;
        if (pc.connectionState === "failed") {
          setIceState("failed");
          setChannelOpen(false);
          setCandidateType("unknown");
        }
      };

      return pc;
    },
    [sendSignal, turnConfigured]
  );

  // Subscribe to signaling events synchronously (never drops ICE trickle bursts).
  useEffect(() => {
    const startSenderOffer = async () => {
      teardownConnection({ nextIceState: "connecting" });
      const gen = generationRef.current;

      if (typeof RTCPeerConnection === "undefined") {
        setIceState("failed");
        setWebrtcError("This browser does not support WebRTC (RTCPeerConnection).");
        return;
      }

      const pc = createPeerConnection(gen);
      const dc = pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: true });
      attachDataChannel(dc, gen);

      try {
        const offer = await pc.createOffer();
        if (generationRef.current !== gen || pcRef.current !== pc) return;
        await pc.setLocalDescription(offer);
        if (generationRef.current !== gen || pcRef.current !== pc) return;

        sendSignal({
          kind: "offer",
          sdp: pc.localDescription?.toJSON?.() ?? pc.localDescription,
        });
      } catch (err) {
        if (generationRef.current !== gen) return;
        setIceState("failed");
        setWebrtcError(err?.message || "Failed to create WebRTC offer.");
      }
    };

    const handleOffer = async (sdp) => {
      // Preserve any ICE candidates that raced ahead of the offer.
      const preOfferCandidates = [...iceQueueRef.current];
      teardownConnection({ nextIceState: "connecting" });
      iceQueueRef.current = preOfferCandidates;
      const gen = generationRef.current;

      if (typeof RTCPeerConnection === "undefined") {
        setIceState("failed");
        setWebrtcError("This browser does not support WebRTC (RTCPeerConnection).");
        return;
      }

      const pc = createPeerConnection(gen);
      pc.ondatachannel = (event) => {
        if (generationRef.current !== gen || pcRef.current !== pc) return;
        if (event.channel) {
          attachDataChannel(event.channel, gen);
        }
      };

      try {
        await pc.setRemoteDescription(sdp);
        if (generationRef.current !== gen || pcRef.current !== pc) return;
        await flushIceQueue(pc, gen);
        if (generationRef.current !== gen || pcRef.current !== pc) return;

        const answer = await pc.createAnswer();
        if (generationRef.current !== gen || pcRef.current !== pc) return;
        await pc.setLocalDescription(answer);
        if (generationRef.current !== gen || pcRef.current !== pc) return;

        sendSignal({
          kind: "answer",
          sdp: pc.localDescription?.toJSON?.() ?? pc.localDescription,
        });
      } catch (err) {
        if (generationRef.current !== gen) return;
        setIceState("failed");
        setWebrtcError(err?.message || "Failed to handle WebRTC offer.");
      }
    };

    const handleAnswer = async (sdp) => {
      const pc = pcRef.current;
      const gen = generationRef.current;
      if (!pc) return;
      try {
        await pc.setRemoteDescription(sdp);
        if (generationRef.current !== gen || pcRef.current !== pc) return;
        await flushIceQueue(pc, gen);
      } catch (err) {
        if (generationRef.current !== gen) return;
        setIceState("failed");
        setWebrtcError(err?.message || "Failed to apply WebRTC answer.");
      }
    };

    const handleIce = async (candidate) => {
      if (!candidate) return;
      const pc = pcRef.current;
      if (!pc || !pc.remoteDescription || !pc.remoteDescription.type) {
        iceQueueRef.current.push(candidate);
        return;
      }
      try {
        await pc.addIceCandidate(candidate);
      } catch (err) {
        console.warn("[webrtc] Failed to add ICE candidate:", err);
      }
    };

    const unsubscribe = subscribeSignaling((event) => {
      switch (event.type) {
        case "room-joined":
          void startSenderOffer();
          break;

        case "signal": {
          const payload = event.payload;
          if (!payload || typeof payload !== "object") return;
          if (payload.kind === "offer" && payload.sdp) {
            void handleOffer(payload.sdp);
          } else if (payload.kind === "answer" && payload.sdp) {
            void handleAnswer(payload.sdp);
          } else if (payload.kind === "ice" && payload.candidate) {
            void handleIce(payload.candidate);
          }
          break;
        }

        case "peer-left":
          teardownConnection({
            clearFiles: false,
            nextIceState: "idle",
            reason: "Peer left the room.",
          });
          break;

        case "room-closed":
          teardownConnection({
            clearFiles: event.reason === "LEFT",
            nextIceState: "idle",
            reason: "Room closed.",
          });
          break;

        default:
          break;
      }
    });

    return unsubscribe;
  }, [
    attachDataChannel,
    createPeerConnection,
    flushIceQueue,
    sendSignal,
    subscribeSignaling,
    teardownConnection,
  ]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      teardownConnection({ clearFiles: true, nextIceState: "idle" });
    };
  }, [teardownConnection]);

  const sendFile = useCallback(
    async (file) => {
      if (!hasSubtleCrypto()) {
        const message =
          "Web Crypto (crypto.subtle) is unavailable. Open the app via HTTPS or localhost to hash and send files.";
        setWebrtcError(message);
        return { ok: false, error: message };
      }

      const dc = dcRef.current;
      if (!dc || dc.readyState !== "open") {
        const message = "WebRTC DataChannel is not open yet.";
        setWebrtcError(message);
        return { ok: false, error: message };
      }

      if (sendAbortRef.current || activeSendIdRef.current) {
        const message = "A file transfer is already in progress. Wait for it to finish or cancel it first.";
        return { ok: false, error: message };
      }

      const validation = validateFileForTransfer(file);
      if (!validation.ok) {
        return { ok: false, error: validation.message };
      }

      const transferId = createTransferId();
      const abortController = new AbortController();
      sendAbortRef.current = abortController;
      activeSendIdRef.current = transferId;
      const gen = generationRef.current;
      const mimeType = file.type || "application/octet-stream";
      const totalChunks = getChunkCount(file.size, CHUNK_SIZE);

      setWebrtcError(null);
      setTransfer(
        makeProgressSnapshot({
          direction: "send",
          transferId,
          fileName: file.name,
          bytesTransferred: 0,
          totalBytes: file.size,
          startedAt: performance.now(),
          status: "hashing",
        })
      );

      let fullBuffer;
      let sha256;
      try {
        fullBuffer = await file.arrayBuffer();
        if (abortController.signal.aborted || generationRef.current !== gen) {
          throw new DOMException("Transfer cancelled", "AbortError");
        }
        sha256 = await computeSha256Hex(fullBuffer);
        if (abortController.signal.aborted || generationRef.current !== gen) {
          throw new DOMException("Transfer cancelled", "AbortError");
        }
      } catch (err) {
        if (sendAbortRef.current === abortController) {
          sendAbortRef.current = null;
          activeSendIdRef.current = null;
        }
        if (err?.name === "AbortError") {
          return { ok: false, error: "Transfer cancelled." };
        }
        const message = err?.message || "Failed to read or hash file.";
        setTransfer({
          direction: "send",
          transferId,
          fileName: file.name,
          bytesTransferred: 0,
          totalBytes: file.size,
          percent: 0,
          speedBps: 0,
          etaSec: null,
          status: "error",
          error: message,
        });
        return { ok: false, error: message };
      }

      const metaSent = sendControl({
        type: CONTROL_TYPES.FILE_META,
        transferId,
        name: file.name,
        size: file.size,
        mimeType,
        totalChunks,
        sha256,
      });

      if (!metaSent) {
        if (sendAbortRef.current === abortController) {
          sendAbortRef.current = null;
          activeSendIdRef.current = null;
        }
        const message = "Failed to send file metadata: DataChannel is closed.";
        setTransfer((prev) =>
          prev?.transferId === transferId
            ? { ...prev, status: "error", etaSec: null, error: message }
            : prev
        );
        return { ok: false, error: message };
      }

      const startedAt = performance.now();
      let lastUiUpdate = startedAt;
      let bytesSent = 0;

      setTransfer(
        makeProgressSnapshot({
          direction: "send",
          transferId,
          fileName: file.name,
          bytesTransferred: 0,
          totalBytes: file.size,
          startedAt,
          status: "sending",
        })
      );

      try {
        dc.bufferedAmountLowThreshold = BUFFERED_AMOUNT_LOW;

        for (let offset = 0; offset < fullBuffer.byteLength; offset += CHUNK_SIZE) {
          if (abortController.signal.aborted || generationRef.current !== gen) {
            throw new DOMException("Transfer cancelled", "AbortError");
          }
          if (dc.readyState !== "open") {
            throw new Error("DataChannel closed during transfer.");
          }

          if (dc.bufferedAmount >= BUFFERED_AMOUNT_HIGH) {
            await waitForBufferedAmountLow(dc, abortController.signal);
          }

          const end = Math.min(offset + CHUNK_SIZE, fullBuffer.byteLength);
          const slice = fullBuffer.slice(offset, end);
          dc.send(slice);
          bytesSent = end;

          const now = performance.now();
          if (
            bytesSent === slice.byteLength ||
            bytesSent === fullBuffer.byteLength ||
            now - lastUiUpdate >= PROGRESS_THROTTLE_MS
          ) {
            lastUiUpdate = now;
            setTransfer(
              makeProgressSnapshot({
                direction: "send",
                transferId,
                fileName: file.name,
                bytesTransferred: bytesSent,
                totalBytes: file.size,
                startedAt,
                status: "sending",
              })
            );
          }
        }

        const completeSent = sendControl({
          type: CONTROL_TYPES.FILE_COMPLETE,
          transferId,
          sha256,
        });
        if (!completeSent) {
          throw new Error("Failed to send completion signal: DataChannel closed.");
        }

        if (sendAbortRef.current === abortController) {
          sendAbortRef.current = null;
          activeSendIdRef.current = null;
        }

        setSentFiles((prev) => [
          {
            transferId,
            name: file.name,
            size: file.size,
            mimeType,
            sha256,
            sentAt: Date.now(),
            ackStatus: "awaiting-ack",
            receiverSha256: null,
            error: null,
          },
          ...prev,
        ]);

        setTransfer(
          makeProgressSnapshot({
            direction: "send",
            transferId,
            fileName: file.name,
            bytesTransferred: file.size,
            totalBytes: file.size,
            startedAt,
            status: "completed",
          })
        );

        return { ok: true, transferId, sha256 };
      } catch (err) {
        if (sendAbortRef.current === abortController) {
          sendAbortRef.current = null;
          activeSendIdRef.current = null;
        }

        if (err?.name === "AbortError") {
          setTransfer((prev) =>
            prev?.transferId === transferId
              ? {
                  ...prev,
                  status: "cancelled",
                  etaSec: null,
                  error: prev.error || "Transfer cancelled.",
                }
              : prev
          );
          return { ok: false, error: "Transfer cancelled." };
        }

        const message = err?.message || "File transfer failed.";
        sendControl({
          type: CONTROL_TYPES.FILE_ERROR,
          transferId,
          message,
        });
        setSentFiles((prev) => [
          {
            transferId,
            name: file.name,
            size: file.size,
            mimeType,
            sha256,
            sentAt: Date.now(),
            ackStatus: "error",
            receiverSha256: null,
            error: message,
          },
          ...prev,
        ]);
        setTransfer((prev) =>
          prev?.transferId === transferId
            ? { ...prev, status: "error", etaSec: null, error: message }
            : prev
        );
        return { ok: false, error: message };
      }
    },
    [sendControl]
  );

  const cancelTransfer = useCallback(() => {
    cancelInFlightTransfer({ notifyPeer: true, reason: "Transfer cancelled." });
  }, [cancelInFlightTransfer]);

  const getPreviewUrl = useCallback(
    (transferId) => {
      const existing = previewUrlsRef.current.get(transferId);
      if (existing) return existing;
      const target = receivedFiles.find((item) => item.transferId === transferId);
      if (!target) return null;
      const url = URL.createObjectURL(target.blob);
      previewUrlsRef.current.set(transferId, url);
      return url;
    },
    [receivedFiles]
  );

  const wipeReceivedFile = useCallback(
    (transferId) => {
      revokePreviewUrl(transferId);
      setReceivedFiles((prev) =>
        prev.filter((item) => item.transferId !== transferId)
      );
    },
    [revokePreviewUrl]
  );

  const wipeAllReceivedFiles = useCallback(() => {
    revokeAllPreviewUrls();
    setReceivedFiles([]);
  }, [revokeAllPreviewUrls]);

  return {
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
    resetConnection: teardownConnection,
  };
}
