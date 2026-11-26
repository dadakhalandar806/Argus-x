"use client";
/** socket.io connection to the ARGUS-X CV service (live status / job updates). */
import { io, type Socket } from "socket.io-client";
import { CV_PORT } from "./api";

let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    socket = io(`/?XTransformPort=${CV_PORT}`, {
      // polling first: works through any same-origin proxy (Next route proxy /
      // plain preview gateways); engine.io upgrades to websocket when the
      // gateway supports it and silently stays on polling when it does not
      transports: ["polling", "websocket"],
      forceNew: true,
      reconnection: true,
      reconnectionAttempts: 8,
      reconnectionDelay: 1500,
      timeout: 8000,
    });
  }
  return socket;
}

export function disconnectSocket(): void {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
