// QuickLot's position-size math (EarnForex Position Sizer 3.16c as used by QuickLot Panel):
//
//   risk money = account balance * risk % (rounded down to the cent)
//   lots       = risk money / (SL distance * value of a 1.0 price move per lot + 2 * commission per lot)
//
// rounded down to the lot step, then raised to the minimum lot / capped at the maximum (Position
// Sizer's AdjustPositionSizeByMinMaxStep), so the shown risk can end up above the target.
// Commission is one-way per lot and is paid twice (open and close).

import { floorToStep, roundTo } from '../core/util.js';
import { CommissionType } from '../ctrader/protocol.js';

export function riskMoney(accountSize, riskPct, moneyDigits = 2) {
  const f = 10 ** moneyDigits;
  return Math.floor((accountSize * riskPct) / 100 * f + 1e-9) / f;
}

export function lotsForRisk({ riskMoney: money, slDistance, unitValue, commissionPerLot = 0, minLots, maxLots, stepLots }) {
  if (!(slDistance > 0) || !(unitValue > 0) || !(money > 0)) return { lots: 0, raw: 0, adjusted: null };
  const perLot = slDistance * unitValue + 2 * commissionPerLot;
  const raw = floorToStep(money / perLot, stepLots);
  let lots = raw;
  let adjusted = null;
  if (lots < minLots) { lots = minLots; adjusted = 'min'; }
  else if (maxLots > 0 && lots > maxLots) { lots = maxLots; adjusted = 'max'; }
  lots = roundTo(floorToStep(lots, stepLots), 8);
  return { lots, raw, adjusted };
}

/** Money lost at the stop for `lots`, commission both ways included. */
export function riskForLots({ lots, slDistance, unitValue, commissionPerLot = 0 }) {
  return lots * (slDistance * unitValue + 2 * commissionPerLot);
}

/**
 * The broker's one-way commission for one lot, in the deposit currency, or null when the symbol
 * carries no commission rule. rates: { usdToDeposit, quoteToDeposit, baseToUsd, price }.
 */
export function commissionPerLot(symbol, lotUnits, rates) {
  const rate = Number(symbol.preciseTradingCommissionRate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const type = symbol.commissionType || CommissionType.USD_PER_MILLION_USD;
  const { usdToDeposit, quoteToDeposit, baseToUsd, price } = rates;
  switch (type) {
    case CommissionType.USD_PER_MILLION_USD:
      if (!(baseToUsd > 0) || !(usdToDeposit > 0)) return null;
      return ((rate / 1e8) * lotUnits * baseToUsd / 1e6) * usdToDeposit;
    case CommissionType.USD_PER_LOT:
      if (!(usdToDeposit > 0)) return null;
      return (rate / 1e8) * usdToDeposit;
    case CommissionType.PERCENTAGE_OF_VALUE:
      if (!(quoteToDeposit > 0) || !(price > 0)) return null;
      return lotUnits * price * (rate / 1e5 / 100) * quoteToDeposit;
    case CommissionType.QUOTE_CCY_PER_LOT:
      if (!(quoteToDeposit > 0)) return null;
      return (rate / 1e8) * quoteToDeposit;
    default:
      return null;
  }
}

/** Pending order type from the entry and the side: below the market a buy is a limit, above it a stop. */
export function pendingKind(side, entry, bid, ask) {
  if (side === 'buy') return entry < ask ? 'limit' : 'stop';
  return entry > bid ? 'limit' : 'stop';
}

/**
 * QuickLot's BUY / SELL button: a level on the wrong side of the entry for the requested side is
 * mirrored to the right side at the same distance; a level already on the right side stays.
 */
export function placeLevels(side, entry, sl, tp, digits) {
  let s = sl, t = tp;
  if (s != null && Number.isFinite(s)) {
    if (side === 'buy' && s > entry) s = roundTo(entry - (s - entry), digits);
    if (side === 'sell' && s < entry) s = roundTo(entry + (entry - s), digits);
  }
  if (t != null && Number.isFinite(t)) {
    if (side === 'buy' && t < entry) t = roundTo(entry + (entry - t), digits);
    if (side === 'sell' && t > entry) t = roundTo(entry - (t - entry), digits);
  }
  return { sl: s, tp: t };
}
