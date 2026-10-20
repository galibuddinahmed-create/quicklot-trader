// The Android side (MainActivity's QLAndroid object). In a desktop browser - used for
// testing - it's missing, and these fall back to browser equivalents or do nothing.

const A = globalThis.QLAndroid;

export const bridge = {
  available: !!A,
  config() {
    try { return A ? JSON.parse(A.getConfig()) : {}; } catch { return {}; }
  },
  startLogin(url, redirectUri) { A?.startLogin(url, redirectUri); },
  exchangeCode(code, redirectUri, clientId, clientSecret) { A?.exchangeCode(code, redirectUri, clientId, clientSecret); },
  openExternal(url) {
    if (A) A.openExternal(url);
    else window.open(url, '_blank', 'noopener');
  },
  vibrate(ms) { A?.vibrate(ms); },
  keepScreenOn(on) { A?.keepScreenOn(!!on); },
};

// Calls coming from MainActivity: window.QLNative.<name>(arg). main.js fills in the handlers.
export const native = (globalThis.QLNative = globalThis.QLNative || {});
