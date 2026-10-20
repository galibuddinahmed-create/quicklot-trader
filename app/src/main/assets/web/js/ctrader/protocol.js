// cTrader Open API message numbers and enums (from spotware/openapi-proto-messages).
// The JSON endpoint (port 5036) wraps each message as
//   { clientMsgId, payloadType, payload: { ...fields by proto name } }

export const HOSTS = {
  demo: 'wss://demo.ctraderapi.com:5036',
  live: 'wss://live.ctraderapi.com:5036',
};

export const AUTH_URL = 'https://id.ctrader.com/my/settings/openapi/grantingaccess/';

export const PT = {
  ERROR_RES: 50,
  HEARTBEAT: 51,
  APP_AUTH_REQ: 2100,
  APP_AUTH_RES: 2101,
  ACCOUNT_AUTH_REQ: 2102,
  ACCOUNT_AUTH_RES: 2103,
  VERSION_REQ: 2104,
  VERSION_RES: 2105,
  NEW_ORDER_REQ: 2106,
  TRAILING_SL_CHANGED_EVENT: 2107,
  CANCEL_ORDER_REQ: 2108,
  AMEND_ORDER_REQ: 2109,
  AMEND_POSITION_SLTP_REQ: 2110,
  CLOSE_POSITION_REQ: 2111,
  ASSET_LIST_REQ: 2112,
  ASSET_LIST_RES: 2113,
  SYMBOLS_LIST_REQ: 2114,
  SYMBOLS_LIST_RES: 2115,
  SYMBOL_BY_ID_REQ: 2116,
  SYMBOL_BY_ID_RES: 2117,
  SYMBOLS_FOR_CONVERSION_REQ: 2118,
  SYMBOLS_FOR_CONVERSION_RES: 2119,
  SYMBOL_CHANGED_EVENT: 2120,
  TRADER_REQ: 2121,
  TRADER_RES: 2122,
  TRADER_UPDATE_EVENT: 2123,
  RECONCILE_REQ: 2124,
  RECONCILE_RES: 2125,
  EXECUTION_EVENT: 2126,
  SUBSCRIBE_SPOTS_REQ: 2127,
  SUBSCRIBE_SPOTS_RES: 2128,
  UNSUBSCRIBE_SPOTS_REQ: 2129,
  UNSUBSCRIBE_SPOTS_RES: 2130,
  SPOT_EVENT: 2131,
  ORDER_ERROR_EVENT: 2132,
  DEAL_LIST_REQ: 2133,
  DEAL_LIST_RES: 2134,
  GET_TRENDBARS_REQ: 2137,
  GET_TRENDBARS_RES: 2138,
  OA_ERROR_RES: 2142,
  ACCOUNTS_TOKEN_INVALIDATED_EVENT: 2147,
  CLIENT_DISCONNECT_EVENT: 2148,
  GET_ACCOUNTS_BY_TOKEN_REQ: 2149,
  GET_ACCOUNTS_BY_TOKEN_RES: 2150,
  SYMBOL_CATEGORY_REQ: 2160,
  SYMBOL_CATEGORY_RES: 2161,
  ACCOUNT_DISCONNECT_EVENT: 2164,
  REFRESH_TOKEN_REQ: 2173,
  REFRESH_TOKEN_RES: 2174,
  GET_POSITION_UNREALIZED_PNL_REQ: 2187,
  GET_POSITION_UNREALIZED_PNL_RES: 2188,
};

// Requests for history count against the 5-per-second limit; everything else against 50.
export const HISTORICAL = new Set([PT.GET_TRENDBARS_REQ, PT.DEAL_LIST_REQ]);

export const TradeSide = { BUY: 1, SELL: 2 };
export const OrderType = { MARKET: 1, LIMIT: 2, STOP: 3, STOP_LOSS_TAKE_PROFIT: 4, MARKET_RANGE: 5, STOP_LIMIT: 6 };
export const OrderStatus = { ACCEPTED: 1, FILLED: 2, REJECTED: 3, EXPIRED: 4, CANCELLED: 5 };
export const PositionStatus = { OPEN: 1, CLOSED: 2, CREATED: 3, ERROR: 4 };
export const ExecutionType = {
  ORDER_ACCEPTED: 2, ORDER_FILLED: 3, ORDER_REPLACED: 4, ORDER_CANCELLED: 5, ORDER_EXPIRED: 6,
  ORDER_REJECTED: 7, ORDER_CANCEL_REJECTED: 8, SWAP: 9, DEPOSIT_WITHDRAW: 10, ORDER_PARTIAL_FILL: 11,
  BONUS_DEPOSIT_WITHDRAW: 12,
};
export const TimeInForce = { GOOD_TILL_DATE: 1, GOOD_TILL_CANCEL: 2, IMMEDIATE_OR_CANCEL: 3, FILL_OR_KILL: 4, MARKET_ON_OPEN: 5 };
export const CommissionType = { USD_PER_MILLION_USD: 1, USD_PER_LOT: 2, PERCENTAGE_OF_VALUE: 3, QUOTE_CCY_PER_LOT: 4 };
export const MinCommissionType = { CURRENCY: 1, QUOTE_CURRENCY: 2 };
export const TrendbarPeriod = { M1: 1, M2: 2, M3: 3, M4: 4, M5: 5, M10: 6, M15: 7, M30: 8, H1: 9, H4: 10, H12: 11, D1: 12, W1: 13, MN1: 14 };
export const AccessRights = { FULL_ACCESS: 0, CLOSE_ONLY: 1, NO_TRADING: 2, NO_LOGIN: 3 };
export const AccountType = { HEDGED: 0, NETTED: 1, SPREAD_BETTING: 2 };
export const DealStatus = { FILLED: 2, PARTIALLY_FILLED: 3, REJECTED: 4, INTERNALLY_REJECTED: 5, ERROR: 6, MISSED: 7 };
export const TradingMode = { ENABLED: 0, DISABLED_WITHOUT_PENDINGS_EXECUTION: 1, DISABLED_WITH_PENDINGS_EXECUTION: 2, CLOSE_ONLY_MODE: 3 };
export const PermissionScope = { SCOPE_VIEW: 0, SCOPE_TRADE: 1 };
export const DayOfWeek = { NONE: 0, MONDAY: 1, TUESDAY: 2, WEDNESDAY: 3, THURSDAY: 4, FRIDAY: 5, SATURDAY: 6, SUNDAY: 7 };
export const SymbolDistanceType = { SYMBOL_DISTANCE_IN_POINTS: 1, SYMBOL_DISTANCE_IN_PERCENTAGE: 2 };
export const TriggerMethod = { TRADE: 1, OPPOSITE: 2, DOUBLE_TRADE: 3, DOUBLE_OPPOSITE: 4 };
export const SwapCalculationType = { PIPS: 0, PERCENTAGE: 1, POINTS: 2 };
export const MarginCalcType = { MAX: 0, SUM: 1, NET: 2 };

// Field name -> enum, used to turn enum names in replies ("BUY") into numbers (1).
const ENUM_FIELDS = {
  tradeSide: TradeSide,
  orderType: OrderType,
  orderStatus: OrderStatus,
  positionStatus: PositionStatus,
  executionType: ExecutionType,
  timeInForce: TimeInForce,
  commissionType: CommissionType,
  minCommissionType: MinCommissionType,
  period: TrendbarPeriod,
  accessRights: AccessRights,
  accountType: AccountType,
  dealStatus: DealStatus,
  tradingMode: TradingMode,
  permissionScope: PermissionScope,
  swapRollover3Days: DayOfWeek,
  rolloverCommission3Days: DayOfWeek,
  distanceSetIn: SymbolDistanceType,
  stopTriggerMethod: TriggerMethod,
  stopLossTriggerMethod: TriggerMethod,
  swapCalculationType: SwapCalculationType,
  totalMarginCalculationType: MarginCalcType,
};

// Text fields that must stay strings even when they look like numbers.
const TEXT_FIELDS = new Set([
  'accessToken', 'refreshToken', 'tokenType', 'clientId', 'clientSecret', 'clientMsgId', 'comment', 'label',
  'symbolName', 'name', 'displayName', 'description', 'errorCode', 'version', 'clientOrderId',
  'measurementUnits', 'scheduleTimeZone', 'brokerName', 'brokerTitleShort', 'minCommissionAsset', 'externalNote',
]);

/**
 * Normalizes a reply payload in place: enum names become numbers and int64 values sent as
 * strings ("12345", the protobuf JSON convention) become numbers.
 */
export function normalize(value, key) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = normalize(value[i], key);
    return value;
  }
  if (value && typeof value === 'object') {
    for (const k of Object.keys(value)) value[k] = normalize(value[k], k);
    return value;
  }
  if (typeof value === 'string' && key && !TEXT_FIELDS.has(key)) {
    const en = ENUM_FIELDS[key];
    if (en && value in en) return en[value];
    if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  }
  return value;
}

const ERROR_TEXT = {
  OA_AUTH_TOKEN_EXPIRED: 'Your cTrader log-in has expired. Log in again.',
  CH_ACCESS_TOKEN_INVALID: 'Your cTrader log-in is no longer valid. Log in again.',
  CH_CLIENT_AUTH_FAILURE: 'cTrader did not accept the app ID / secret. Check them, and that Spotware has approved the app.',
  CH_CLIENT_NOT_AUTHENTICATED: 'The app is not logged in to cTrader yet.',
  CH_CTID_TRADER_ACCOUNT_NOT_FOUND: 'That trading account was not found.',
  ACCOUNT_NOT_AUTHORIZED: 'This account is not authorised for the app. Log in again and allow access to it.',
  REQUEST_FREQUENCY_EXCEEDED: 'Too many requests at once - try again in a moment.',
  BLOCKED_PAYLOAD_TYPE: 'Too many requests at once - try again in a moment.',
  SERVER_IS_UNDER_MAINTENANCE: 'cTrader is under maintenance.',
  CONNECTIONS_LIMIT_EXCEEDED: 'Too many open connections for this app. Close other copies and try again.',
  MARKET_CLOSED: 'The market is closed.',
  NO_QUOTES: 'No prices right now - the market may be closed.',
  NOT_ENOUGH_MONEY: 'Not enough free margin for this trade.',
  TRADING_BAD_VOLUME: 'The volume is not allowed for this symbol.',
  TRADING_BAD_STOPS: 'The stop loss / take profit is not allowed (wrong side or too close).',
  TRADING_BAD_PRICES: 'The price is not allowed.',
  PROTECTION_IS_TOO_CLOSE_TO_MARKET: 'Stop loss or take profit is too close to the market.',
  TRADING_DISABLED: 'Trading is disabled for this symbol.',
  TRADING_NOT_ALLOWED: 'This account is read-only.',
  POSITION_NOT_FOUND: 'Position not found (already closed?).',
  ORDER_NOT_FOUND: 'Order not found (already filled or cancelled?).',
  POSITION_LOCKED: 'The position is busy - try again.',
  PENDING_EXECUTION: 'An order on this position is being executed - try again.',
  SYMBOL_HAS_HOLIDAY: 'The symbol is closed for a holiday.',
  INCORRECT_BOUNDARIES: 'History request range was rejected.',
  TIMEOUT_ERROR: 'The order timed out and was rejected.',
};

export function errorText(code, description) {
  if (code === 'PRICE_FEED' && description) return description; // live practice: OANDA feed problems
  const known = ERROR_TEXT[code];
  if (known) return known;
  return description ? `${description} (${code})` : String(code || 'Unknown error');
}

export class ApiError extends Error {
  constructor(code, description) {
    super(errorText(code, description));
    this.code = code;
    this.description = description;
  }
}
