import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Resolve the WebSocket signaling URL.
 * Uses explicit VITE_SIGNALING_URL when non-empty; otherwise falls back to
 * same-origin ws(s)://<host>/ws (for Nginx reverse proxy and Vite dev proxy).
 * @param {string | undefined} envUrl
 * @param {{ protocol?: string, host?: string } | undefined} locationLike
 */
export function resolveSignalingUrl(
  envUrl = typeof import.meta !== "undefined"
    ? import.meta.env?.VITE_SIGNALING_URL
    : undefined,
  locationLike = typeof window !== "undefined" ? window.location : undefined
) {
  const explicit = typeof envUrl === "string" ? envUrl.trim() : "";
  if (explicit) return explicit;

  if (locationLike && typeof locationLike.host === "string" && locationLike.host) {
    const scheme = locationLike.protocol === "https:" ? "wss:" : "ws:";
    return `${scheme}//${locationLike.host}/ws`;
  }

  return "ws://localhost:8080";
}

const SIGNALING_URL = resolveSignalingUrl();

export function useSignaling() {
  const wsRef = useRef(null);
  const pendingMessageRef = useRef(null);
  const intentionalCloseRef = useRef(false);
  const hasErrorRef = useRef(false);
  const listenersRef = useRef(new Set());
  const roomCodeRef = useRef(null);
  const roleRef = useRef(null);

  const [status, setStatus] = useState("disconnected");
  const [roomCode, setRoomCode] = useState(null);
  const [peerCount, setPeerCount] = useState(0);
  const [expiresAt, setExpiresAt] = useState(null);
  const [role, setRole] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    roomCodeRef.current = roomCode;
    roleRef.current = role;
  }, [roomCode, role]);

  const setErrorState = useCallback((nextError) => {
    hasErrorRef.current = Boolean(nextError);
    setError(nextError);
  }, []);

  const emitEvent = useCallback((event) => {
    for (const listener of listenersRef.current) {
      try {
        listener(event);
      } catch (err) {
        console.error("[signaling] Listener error:", err);
      }
    }
  }, []);

  const subscribeSignaling = useCallback((listener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const sendSignal = useCallback((payload) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    ws.send(JSON.stringify({ type: "signal", payload }));
    return true;
  }, []);

  const resetRoomState = useCallback(() => {
    roomCodeRef.current = null;
    roleRef.current = null;
    setRoomCode(null);
    setPeerCount(0);
    setExpiresAt(null);
    setRole(null);
  }, []);

  const closeSocket = useCallback(() => {
    const ws = wsRef.current;
    if (!ws) return;
    intentionalCloseRef.current = true;
    wsRef.current = null;
    pendingMessageRef.current = null;
    if (
      ws.readyState === WebSocket.OPEN ||
      ws.readyState === WebSocket.CONNECTING
    ) {
      ws.close(1000, "Client reset");
    }
  }, []);

  const handleServerMessage = useCallback(
    (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        setErrorState({
          code: "INVALID_MESSAGE",
          message: "Received malformed message from signaling server.",
        });
        setStatus("error");
        return;
      }

      switch (message.type) {
        case "room-created":
          setErrorState(null);
          setRole("creator");
          setRoomCode(message.roomCode);
          setExpiresAt(message.expiresAt ?? null);
          setPeerCount(1);
          setStatus("waiting");
          emitEvent({
            type: "room-created",
            roomCode: message.roomCode,
            expiresAt: message.expiresAt ?? null,
          });
          break;

        case "room-joined":
          setErrorState(null);
          setRole("joiner");
          setRoomCode(message.roomCode);
          setExpiresAt(message.expiresAt ?? null);
          setPeerCount(message.peerCount ?? 2);
          setStatus((message.peerCount ?? 2) >= 2 ? "connected" : "waiting");
          emitEvent({
            type: "room-joined",
            roomCode: message.roomCode,
            peerCount: message.peerCount ?? 2,
            expiresAt: message.expiresAt ?? null,
          });
          break;

        case "peer-joined":
          setErrorState(null);
          setPeerCount(message.peerCount ?? 2);
          setStatus("connected");
          emitEvent({
            type: "peer-joined",
            peerCount: message.peerCount ?? 2,
          });
          break;

        case "peer-left":
          setPeerCount(message.peerCount ?? 1);
          setStatus("waiting");
          emitEvent({
            type: "peer-left",
            peerCount: message.peerCount ?? 1,
          });
          break;

        case "signal":
          emitEvent({
            type: "signal",
            payload: message.payload,
          });
          break;

        case "error":
          setErrorState({
            code: message.code || "ERROR",
            message: message.message || "An unexpected signaling error occurred.",
          });
          setStatus("error");
          if (message.code === "ROOM_EXPIRED") {
            resetRoomState();
            emitEvent({ type: "room-closed", reason: "ROOM_EXPIRED" });
          }
          break;

        default:
          break;
      }
    },
    [emitEvent, resetRoomState, setErrorState]
  );

  const sendMessage = useCallback(
    (payload) => {
      setErrorState(null);

      const existing = wsRef.current;
      if (existing && existing.readyState === WebSocket.OPEN) {
        existing.send(JSON.stringify(payload));
        return;
      }

      if (existing && existing.readyState === WebSocket.CONNECTING) {
        pendingMessageRef.current = payload;
        setStatus("connecting");
        return;
      }

      closeSocket();
      intentionalCloseRef.current = false;
      pendingMessageRef.current = payload;
      setStatus("connecting");

      let ws;
      try {
        ws = new WebSocket(SIGNALING_URL);
      } catch {
        setErrorState({
          code: "INVALID_URL",
          message: `Invalid signaling server URL: ${SIGNALING_URL}`,
        });
        setStatus("error");
        return;
      }

      wsRef.current = ws;

      ws.addEventListener("open", () => {
        if (wsRef.current !== ws) return;
        const queued = pendingMessageRef.current;
        pendingMessageRef.current = null;
        if (queued) {
          ws.send(JSON.stringify(queued));
        }
      });

      ws.addEventListener("message", (event) => {
        if (wsRef.current !== ws) return;
        handleServerMessage(event);
      });

      ws.addEventListener("error", () => {
        if (wsRef.current !== ws) return;
        setErrorState({
          code: "CONNECTION_ERROR",
          message: `Cannot reach signaling server at ${SIGNALING_URL}. Make sure it is running.`,
        });
        setStatus("error");
      });

      ws.addEventListener("close", () => {
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        pendingMessageRef.current = null;
        if (intentionalCloseRef.current) {
          intentionalCloseRef.current = false;
          return;
        }
        const hadActiveRoom = Boolean(roomCodeRef.current || roleRef.current);
        resetRoomState();
        emitEvent({ type: "room-closed", reason: "DISCONNECTED" });
        if (!hasErrorRef.current && hadActiveRoom) {
          setErrorState({
            code: "CONNECTION_LOST",
            message:
              "Signaling connection dropped unexpectedly. Reconnect or create a new room to continue.",
          });
        }
        if (!hasErrorRef.current || hadActiveRoom) {
          setStatus("disconnected");
        }
      });
    },
    [closeSocket, emitEvent, handleServerMessage, resetRoomState, setErrorState]
  );

  const createRoom = useCallback(() => {
    sendMessage({ type: "create-room" });
  }, [sendMessage]);

  const joinRoom = useCallback(
    (code) => {
      const normalized = code.trim().toUpperCase();
      if (normalized.length !== 6) {
        setErrorState({
          code: "INVALID_ROOM_CODE",
          message: "Please enter a valid 6-character room code.",
        });
        setStatus("error");
        return;
      }
      sendMessage({ type: "join-room", roomCode: normalized });
    },
    [sendMessage, setErrorState]
  );

  const leaveRoom = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN && roomCode) {
      ws.send(JSON.stringify({ type: "leave-room" }));
    }
    closeSocket();
    resetRoomState();
    setErrorState(null);
    setStatus("disconnected");
    emitEvent({ type: "room-closed", reason: "LEFT" });
  }, [closeSocket, emitEvent, resetRoomState, roomCode, setErrorState]);

  useEffect(() => {
    return () => {
      closeSocket();
    };
  }, [closeSocket]);

  return {
    signalingUrl: SIGNALING_URL,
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
  };
}
