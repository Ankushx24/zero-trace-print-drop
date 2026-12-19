import { useCallback, useEffect, useRef, useState } from "react";

const SIGNALING_URL =
  import.meta.env.VITE_SIGNALING_URL || "ws://localhost:8080";

export function useSignaling() {
  const wsRef = useRef(null);
  const pendingMessageRef = useRef(null);
  const intentionalCloseRef = useRef(false);
  const hasErrorRef = useRef(false);

  const [status, setStatus] = useState("disconnected");
  const [roomCode, setRoomCode] = useState(null);
  const [peerCount, setPeerCount] = useState(0);
  const [expiresAt, setExpiresAt] = useState(null);
  const [role, setRole] = useState(null);
  const [error, setError] = useState(null);

  const setErrorState = useCallback((nextError) => {
    hasErrorRef.current = Boolean(nextError);
    setError(nextError);
  }, []);

  const resetRoomState = useCallback(() => {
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
          break;

        case "room-joined":
          setErrorState(null);
          setRole("joiner");
          setRoomCode(message.roomCode);
          setExpiresAt(message.expiresAt ?? null);
          setPeerCount(message.peerCount ?? 2);
          setStatus((message.peerCount ?? 2) >= 2 ? "connected" : "waiting");
          break;

        case "peer-joined":
          setErrorState(null);
          setPeerCount(message.peerCount ?? 2);
          setStatus("connected");
          break;

        case "peer-left":
          setPeerCount(message.peerCount ?? 1);
          setStatus("waiting");
          break;

        case "signal":
          // Reserved for Day 2 WebRTC SDP/ICE relay.
          break;

        case "error":
          setErrorState({
            code: message.code || "ERROR",
            message: message.message || "An unexpected signaling error occurred.",
          });
          setStatus("error");
          if (message.code === "ROOM_EXPIRED") {
            resetRoomState();
          }
          break;

        default:
          break;
      }
    },
    [resetRoomState, setErrorState]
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
        resetRoomState();
        if (!hasErrorRef.current) {
          setStatus("disconnected");
        }
      });
    },
    [closeSocket, handleServerMessage, resetRoomState, setErrorState]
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
  }, [closeSocket, resetRoomState, roomCode, setErrorState]);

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
  };
}
