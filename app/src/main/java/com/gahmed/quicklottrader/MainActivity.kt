package com.gahmed.quicklottrader

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.Log
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedDispatcher
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlin.concurrent.thread

/**
 * The whole trading app is a web page (assets/web) running in this WebView. It talks to
 * cTrader's Open API over a WebSocket by itself; this activity only adds what a page can't do:
 * the cTrader log-in window, the token exchange (cTrader's token URL refuses browser requests),
 * vibration, keeping the screen on and the back button.
 */
class MainActivity : Activity() {

    companion object {
        private const val TAG = "QuickLotTrader"
        private const val REQ_LOGIN = 1
        private const val TOKEN_URL = "https://openapi.ctrader.com/apps/token"
    }

    private lateinit var web: WebView
    private lateinit var assets: AssetServer

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        assets = AssetServer(this)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        val root = FrameLayout(this)
        web = WebView(this)
        web.setBackgroundColor(getColor(R.color.background))
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            textZoom = 100 // the layout is sized for the phone; the system font size must not break it
            mediaPlaybackRequiresUserGesture = false
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                if (assets.handles(request.url)) assets.serve(request.url) else null

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (assets.handles(request.url)) return false
                openExternal(request.url.toString()) // help pages etc. open in the phone's browser
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                Log.d(TAG, "${message.message()} (${message.sourceId()}:${message.lineNumber()})")
                return true
            }
        }
        web.addJavascriptInterface(Bridge(), "QLAndroid")
        root.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        setContentView(root)
        fitSystemBars(root)

        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { handleBack() }
        }
        web.loadUrl(AssetServer.START_URL)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        handleBack()
    }

    /** The page closes its own dialogs and screens first; when it has nothing to close the app goes to the background. */
    private fun handleBack() {
        web.evaluateJavascript("(window.QLNative && QLNative.onBack && QLNative.onBack()) ? 'y' : 'n'") { result ->
            if (result != "\"y\"") moveTaskToBack(true)
        }
    }

    override fun onResume() {
        super.onResume()
        callPage("onResume", null)
    }

    override fun onPause() {
        callPage("onPause", null)
        super.onPause()
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_LOGIN) return
        val result = JSONObject()
        val code = data?.getStringExtra(AuthActivity.RESULT_CODE)
        if (resultCode == RESULT_OK && !code.isNullOrBlank()) result.put("code", code)
        else result.put("error", data?.getStringExtra(AuthActivity.RESULT_ERROR) ?: "cancelled")
        callPage("onAuthResult", result)
    }

    /** Calls window.QLNative.<name>(arg) in the page, if the page defines it. */
    private fun callPage(name: String, arg: JSONObject?) {
        val js = "window.QLNative && QLNative.$name && QLNative.$name(${arg ?: "null"})"
        runOnUiThread { web.evaluateJavascript(js, null) }
    }

    private fun openExternal(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (e: Exception) {
            Toast.makeText(this, "No app can open $url", Toast.LENGTH_LONG).show()
        }
    }

    /** Swaps the authorization code for an access token (cTrader's token URL has no CORS, so the page can't). */
    private fun exchangeCode(code: String, redirectUri: String, clientId: String, clientSecret: String) {
        thread(name = "token") {
            val result = JSONObject()
            try {
                fun enc(s: String) = URLEncoder.encode(s, "UTF-8")
                val url = URL(
                    "$TOKEN_URL?grant_type=authorization_code&code=${enc(code)}&redirect_uri=${enc(redirectUri)}" +
                        "&client_id=${enc(clientId)}&client_secret=${enc(clientSecret)}"
                )
                val conn = url.openConnection() as HttpURLConnection
                conn.connectTimeout = 15000
                conn.readTimeout = 20000
                val status = conn.responseCode
                val body = (if (status in 200..299) conn.inputStream else conn.errorStream)
                    ?.bufferedReader()?.use { it.readText() }.orEmpty()
                conn.disconnect()
                result.put("status", status)
                result.put("body", body)
            } catch (e: Exception) {
                result.put("error", e.message ?: e.javaClass.simpleName)
            }
            callPage("onTokenResult", result)
        }
    }

    /** Methods the page can call as window.QLAndroid.<name>(...). They run on a WebView thread. */
    inner class Bridge {
        @JavascriptInterface
        fun getConfig(): String = JSONObject()
            .put("clientId", BuildConfig.CTRADER_CLIENT_ID)
            .put("clientSecret", BuildConfig.CTRADER_CLIENT_SECRET)
            .put("versionName", BuildConfig.VERSION_NAME)
            .put("versionCode", BuildConfig.VERSION_CODE)
            .toString()

        @JavascriptInterface
        fun startLogin(authUrl: String, redirectUri: String) {
            runOnUiThread {
                @Suppress("DEPRECATION")
                startActivityForResult(
                    Intent(this@MainActivity, AuthActivity::class.java)
                        .putExtra(AuthActivity.EXTRA_URL, authUrl)
                        .putExtra(AuthActivity.EXTRA_REDIRECT, redirectUri),
                    REQ_LOGIN
                )
            }
        }

        @JavascriptInterface
        fun exchangeCode(code: String, redirectUri: String, clientId: String, clientSecret: String) =
            this@MainActivity.exchangeCode(code, redirectUri, clientId, clientSecret)

        @JavascriptInterface
        fun openExternal(url: String) = runOnUiThread { this@MainActivity.openExternal(url) }

        @JavascriptInterface
        fun toast(text: String) = runOnUiThread { Toast.makeText(this@MainActivity, text, Toast.LENGTH_SHORT).show() }

        @JavascriptInterface
        fun vibrate(millis: Int) {
            val vibrator = getSystemService(Vibrator::class.java) ?: return
            vibrator.vibrate(VibrationEffect.createOneShot(millis.coerceIn(1, 1000).toLong(), VibrationEffect.DEFAULT_AMPLITUDE))
        }

        @JavascriptInterface
        fun keepScreenOn(on: Boolean) = runOnUiThread {
            if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }
}
