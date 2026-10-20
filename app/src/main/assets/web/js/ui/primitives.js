// Drawings added to Lightweight Charts as "series primitives": the divergence lines, the round
// number lines and the candle countdown. Each draws in its series' price coordinates.

import { roundLevels } from '../ind/roundnum.js';

class Primitive {
  constructor() {
    this.chart = null;
    this.series = null;
    this.requestUpdate = null;
    this.views = [{ renderer: () => ({ draw: (t) => this.draw(t) }) }];
  }
  attached({ chart, series, requestUpdate }) {
    this.chart = chart;
    this.series = series;
    this.requestUpdate = requestUpdate;
  }
  detached() {
    this.chart = this.series = this.requestUpdate = null;
  }
  paneViews() { return this.views; }
  update() { this.requestUpdate?.(); }
  draw() {}
}

/** Straight lines between two (time, value) points; StochDivergence's trendlines. */
export class SegmentsPrimitive extends Primitive {
  constructor() {
    super();
    this.segments = [];
  }

  set(segments) {
    this.segments = segments;
    this.update();
  }

  draw(target) {
    if (!this.chart || !this.segments.length) return;
    const ts = this.chart.timeScale();
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hr, verticalPixelRatio: vr }) => {
      ctx.lineWidth = Math.max(1, Math.round(hr));
      for (const s of this.segments) {
        const x1 = ts.timeToCoordinate(s.t1), x2 = ts.timeToCoordinate(s.t2);
        const y1 = this.series.priceToCoordinate(s.v1), y2 = this.series.priceToCoordinate(s.v2);
        if (x1 == null || x2 == null || y1 == null || y2 == null) continue;
        ctx.strokeStyle = s.color;
        ctx.setLineDash(s.dotted ? [2 * hr, 3 * hr] : []);
        ctx.beginPath();
        ctx.moveTo(Math.round(x1 * hr) + 0.5, Math.round(y1 * vr) + 0.5);
        ctx.lineTo(Math.round(x2 * hr) + 0.5, Math.round(y2 * vr) + 0.5);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    });
  }
}

/**
 * DailyPivots' round numbers: 00 lines (solid) and 50 lines (dashed) across the visible price
 * range, each with a price label two bars right of the newest candle.
 */
export class RoundLinesPrimitive extends Primitive {
  constructor() {
    super();
    this.cfg = null; // { step, half, digits, labels, lastIndex, c00, c50 }
  }

  set(cfg) {
    this.cfg = cfg;
    this.update();
  }

  draw(target) {
    const c = this.cfg;
    if (!this.chart || !c || !(c.step > 0)) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const top = this.series.coordinateToPrice(0);
      const bottom = this.series.coordinateToPrice(mediaSize.height);
      if (top == null || bottom == null) return;
      const levels = roundLevels(Math.min(top, bottom), Math.max(top, bottom), c.step, c.half, c.digits);
      const xl = this.chart.timeScale().logicalToCoordinate(c.lastIndex + 2);
      ctx.font = '10px Consolas, "Roboto Mono", monospace';
      ctx.textBaseline = 'top';
      for (const lv of levels) {
        const y = this.series.priceToCoordinate(lv.price);
        if (y == null) continue;
        const yy = Math.round(y) + 0.5;
        ctx.strokeStyle = lv.major ? c.c00 : c.c50;
        ctx.lineWidth = 1;
        ctx.setLineDash(lv.major ? [] : [5, 4]);
        ctx.beginPath();
        ctx.moveTo(0, yy);
        ctx.lineTo(mediaSize.width, yy);
        ctx.stroke();
        if (c.labels && xl != null && xl < mediaSize.width - 30) {
          ctx.fillStyle = lv.major ? c.c00 : c.c50;
          ctx.fillText(lv.price.toFixed(c.digits), xl, yy + 2);
        }
      }
      ctx.setLineDash([]);
    });
  }
}

/** CandleCountdown: time left until the candle closes, 25 px right of the newest candle at the bid. */
export class CountdownPrimitive extends Primitive {
  constructor() {
    super();
    this.state = null; // { time, price, text, color }
  }

  set(state) {
    this.state = state;
    this.update();
  }

  draw(target) {
    const s = this.state;
    if (!this.chart || !s) return;
    const x = this.chart.timeScale().timeToCoordinate(s.time);
    const y = this.series.priceToCoordinate(s.price);
    if (x == null || y == null) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.font = '11px Consolas, "Roboto Mono", monospace';
      ctx.textBaseline = 'middle';
      const w = ctx.measureText(s.text).width;
      const px = Math.min(x + 25, mediaSize.width - w - 4);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(px - 2, y - 8, w + 4, 16);
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, px, y);
    });
  }
}
