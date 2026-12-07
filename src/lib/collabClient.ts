export interface CollabMessage {
  type: "join" | "leave" | "sync-file" | "cursor" | "chat";
  roomCode: string;
  sender: string;
  relPath?: string;
  content?: string;
  line?: number;
  col?: number;
  text?: string;
}

class CollabClient {
  private ws: WebSocket | null = null;
  private roomCode = "";
  private peerName = "Peer";
  private suppressedPaths = new Set<string>();
  private onMessageCb: ((msg: CollabMessage) => void) | null = null;
  private onStateCb: ((connected: boolean, error?: string) => void) | null = null;

  setListeners(
    onMessage: (msg: CollabMessage) => void,
    onState: (connected: boolean, error?: string) => void
  ) {
    this.onMessageCb = onMessage;
    this.onStateCb = onState;
  }

  connect(url: string, roomCode: string, peerName: string) {
    this.disconnect();
    this.roomCode = roomCode.trim().toUpperCase();
    this.peerName = peerName.trim() || "MCode Peer";
    try {
      const ws = new WebSocket(url.trim());
      this.ws = ws;
      ws.onopen = () => {
        this.onStateCb?.(true);
        this.send({ type: "join", roomCode: this.roomCode, sender: this.peerName });
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as CollabMessage;
          if (msg.roomCode && this.roomCode && msg.roomCode !== this.roomCode) return;
          if (msg.sender === this.peerName) return;
          this.onMessageCb?.(msg);
        } catch {
          // Ignore malformed frame
        }
      };
      ws.onerror = () => {
        this.onStateCb?.(false, "WebSocket connection failed");
      };
      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
          this.onStateCb?.(false);
        }
      };
    } catch (err) {
      this.onStateCb?.(false, err instanceof Error ? err.message : String(err));
    }
  }

  disconnect() {
    if (this.ws) {
      try {
        this.send({ type: "leave", roomCode: this.roomCode, sender: this.peerName });
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this.onStateCb?.(false);
  }

  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  markSuppressed(relPath: string) {
    this.suppressedPaths.add(relPath);
    window.setTimeout(() => this.suppressedPaths.delete(relPath), 250);
  }

  sendFileSync(relPath: string, content: string) {
    if (!this.isConnected() || this.suppressedPaths.has(relPath)) return;
    this.send({
      type: "sync-file",
      roomCode: this.roomCode,
      sender: this.peerName,
      relPath,
      content,
    });
  }

  sendChat(text: string) {
    if (!this.isConnected() || !text.trim()) return;
    this.send({
      type: "chat",
      roomCode: this.roomCode,
      sender: this.peerName,
      text: text.trim(),
    });
  }

  private send(msg: CollabMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }
}

export const collabClient = new CollabClient();
