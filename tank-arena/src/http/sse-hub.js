// SSE 中枢：状态帧生成、去重广播、心跳与连接清理。
// 状态帧 JSON 形状与 /api/state 一致（顶层 ok:true + 快照），不得随意增删字段。

export class SseHub {
  constructor(game, { heartbeatMs = 15000 } = {}) {
    this.game = game;
    this.clients = new Set();
    this.lastBroadcastKey = '';
    // 心跳注释帧，避免代理/浏览器因空闲断开。
    this.heartbeat = setInterval(() => {
      for (const res of this.clients) {
        try {
          res.write(': ping\n\n');
        } catch {
          this.clients.delete(res);
        }
      }
    }, heartbeatMs);
    this.heartbeat.unref?.();
  }

  get clientCount() {
    return this.clients.size;
  }

  stateKey() {
    const ai = this.game.tanks.ai;
    return [
      this.game.matchId,
      this.game.tick,
      this.game.paused ? 1 : 0,
      this.game.phase,
      this.game.mapId,
      ai.commandSeq,
      ai.controlSource,
      ai.controlOwner ?? '-',
      this.game.eventSeq,
    ].join(':');
  }

  stateFrame() {
    return `data: ${JSON.stringify({ ok: true, ...this.game.snapshot() })}\n\n`;
  }

  /** 状态有变化（或 force）时向所有 SSE 客户端推送一帧。 */
  broadcast(force = false) {
    if (this.clients.size === 0) {
      this.lastBroadcastKey = '';
      return;
    }
    const key = this.stateKey();
    if (!force && key === this.lastBroadcastKey) return;
    this.lastBroadcastKey = key;
    const frame = this.stateFrame();
    for (const res of this.clients) {
      try {
        res.write(frame);
      } catch {
        this.clients.delete(res);
      }
    }
  }

  handleStream(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
    });
    res.write('retry: 1000\n\n');
    this.clients.add(res);
    this.broadcast(true);
    const cleanup = () => {
      this.clients.delete(res);
    };
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  close() {
    clearInterval(this.heartbeat);
    for (const res of this.clients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
  }
}
