import type { Connection, Message } from "@mayhem/shared";

/** A browser WebSocket as a Connection. Messages sent before it opens are queued. */
export function connectWebSocket(url: string): Connection {
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  const queue: Message[] = [];
  const conn: Connection = {
    send(d) { if (ws.readyState === WebSocket.OPEN) ws.send(d as string | Uint8Array); else if (ws.readyState === WebSocket.CONNECTING) queue.push(d); },
    close() { ws.close(); },
    onMessage: null, onClose: null,
  };
  ws.onopen = () => { for (const d of queue.splice(0)) ws.send(d as string | Uint8Array); };
  ws.onmessage = (e) => conn.onMessage?.(typeof e.data === "string" ? e.data : new Uint8Array(e.data as ArrayBuffer));
  ws.onclose = () => conn.onClose?.();
  ws.onerror = () => ws.close();
  return conn;
}
