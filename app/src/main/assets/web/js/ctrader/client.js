// One WebSocket connection to cTrader's Open API JSON endpoint.
// request() sends a message and resolves with the reply that carries the same clientMsgId;
// every incoming message is also emitted as 'message' so the session can track events.

import { Emitter, sleep } from '../core/util.js';
import { PT, HISTORICAL, ApiError, normalize } from './protocol.js';

const HEARTBEAT_MS = 10000;
const LANE_GAP_MS = { history: 220, normal: 22 }; // stays under 5 / s and 50 / s

export class CTraderClient extends Emitter {
  /** socketFactory(url) returns a WebSocket or anything with the same shape (the practice simulator). */
  constructor({ url, socketFactory = (u) => new WebSocket(u) }) {
    super();
    this.url = url;
    this.socketFactory = socketFactory;
    this.ws = null;
    this.pending = new Map();
    this.msgSeq = 0;
    this.heartbeat = null;
    this.lanes = { history: { queue: [], busy: false, last: 0 }, normal: { queue: [], busy: false, last: 0 } };
  }

  get connected() {
    return !!this.ws && this.ws.readyState === 1;
  }

  connect(timeoutMs = 12000) {
    this.close();
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = this.socketFactory(this.url);
      this.ws = ws;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch { /* already closed */ }
        reject(new ApiError('CONNECT_TIMEOUT', 'Could not reach cTrader'));
      }, timeoutMs);

      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.heartbeat = setInterval(() => this._raw({ payloadType: PT.HEARTBEAT, payload: {} }), HEARTBEAT_MS);
        this.emit('open');
        resolve();
      };
      ws.onmessage = (ev) => this._onMessage(ev.data);
      ws.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new ApiError('CONNECT_FAILED', 'Could not connect to cTrader - check the internet connection'));
      };
      ws.onclose = (ev) => {
        if (this.ws !== ws) return; // an older socket closing after a reconnect
        this._teardown();
        this.emit('close', { code: ev?.code, reason: ev?.reason });
      };
    });
  }

  close() {
    const ws = this.ws;
    if (!ws) return;
    this.ws = null;
    this._teardown();
    try { ws.close(); } catch { /* already closed */ }
  }

  _teardown() {
    clearInterval(this.heartbeat);
    this.heartbeat = null;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new ApiError('DISCONNECTED', 'Connection to cTrader lost'));
    }
    this.pending.clear();
    // queued requests run now: with no connection each one rejects instead of hanging
    for (const lane of Object.values(this.lanes)) for (const send of lane.queue.splice(0)) send();
  }

  _raw(msg) {
    if (!this.connected) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  _onMessage(data) {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    const payloadType = Number(msg.payloadType);
    const payload = normalize(msg.payload || {});
    const clientMsgId = msg.clientMsgId;
    if (payloadType === PT.HEARTBEAT) return;

    const p = clientMsgId ? this.pending.get(clientMsgId) : null;
    if (p) {
      this.pending.delete(clientMsgId);
      clearTimeout(p.timer);
      if (payloadType === PT.ERROR_RES || payloadType === PT.OA_ERROR_RES || payloadType === PT.ORDER_ERROR_EVENT) {
        const err = new ApiError(payload.errorCode, payload.description);
        err.retryAfter = payload.retryAfter;
        p.reject(err);
      } else {
        p.resolve({ payloadType, payload });
      }
    }
    this.emit('message', { payloadType, payload, clientMsgId });
  }

  /** Sends a request and waits for its reply. Rate-limited and retried when cTrader says "too fast". */
  async request(payloadType, payload = {}, { timeout = 20000 } = {}) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this._enqueue(payloadType, payload, timeout);
      } catch (e) {
        const tooFast = e.code === 'BLOCKED_PAYLOAD_TYPE' || e.code === 'REQUEST_FREQUENCY_EXCEEDED';
        if (!tooFast || attempt >= 3) throw e;
        await sleep(1000 * Math.max(1, Number(e.retryAfter) || 1));
      }
    }
  }

  _enqueue(payloadType, payload, timeout) {
    const lane = this.lanes[HISTORICAL.has(payloadType) ? 'history' : 'normal'];
    const gap = LANE_GAP_MS[HISTORICAL.has(payloadType) ? 'history' : 'normal'];
    return new Promise((resolve, reject) => {
      lane.queue.push(() => {
        if (!this.connected) {
          reject(new ApiError('DISCONNECTED', 'Not connected to cTrader'));
          return;
        }
        const clientMsgId = `m${++this.msgSeq}`;
        const timer = setTimeout(() => {
          this.pending.delete(clientMsgId);
          reject(new ApiError('TIMEOUT', 'cTrader did not answer in time'));
        }, timeout);
        this.pending.set(clientMsgId, { resolve, reject, timer });
        this._raw({ clientMsgId, payloadType, payload });
      });
      this._pump(lane, gap);
    });
  }

  async _pump(lane, gap) {
    if (lane.busy) return;
    lane.busy = true;
    while (lane.queue.length) {
      const wait = lane.last + gap - Date.now();
      if (wait > 0) await sleep(wait);
      lane.last = Date.now();
      lane.queue.shift()?.();
    }
    lane.busy = false;
  }
}
