package com.gahmed.quicklottrader

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Shows cTrader's own log-in and "grant access" pages. When cTrader sends the browser to the
 * app's redirect address, the page is not loaded: the authorization code is taken from the
 * address and handed back to MainActivity.
 */
class AuthActivity : Activity() {

    companion object {
        const val EXTRA_URL = "url"
        const val EXTRA_REDIRECT = "redirect"
        const val RESULT_CODE = "code"
        const val RESULT_ERROR = "error"
    }

    private lateinit var redirect: String
    private var done = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        redirect = intent.getStringExtra(EXTRA_REDIRECT).orEmpty()
        val start = intent.getStringExtra(EXTRA_URL).orEmpty()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(11, 13, 18))
        }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(6), dp(8), dp(6))
        }
        bar.addView(TextView(this).apply {
            text = "Log in with your cTrader ID"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
        }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(Button(this).apply {
            text = "Cancel"
            setOnClickListener { finishWith(null, "cancelled") }
        })
        root.addView(bar)

        val web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                catchRedirect(request.url.toString())

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                if (catchRedirect(url)) view.stopLoading()
            }
        }
        root.addView(web, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        fitSystemBars(root)

        if (start.isBlank() || redirect.isBlank()) finishWith(null, "missing log-in address") else web.loadUrl(start)
    }

    /** true when [url] is the redirect address: the result is then returned and the page not loaded. */
    private fun catchRedirect(url: String): Boolean {
        if (!url.startsWith(redirect)) return false
        val uri = Uri.parse(url)
        val code = uri.getQueryParameter("code")
        val error = uri.getQueryParameter("error_description") ?: uri.getQueryParameter("error")
        finishWith(code, if (code.isNullOrBlank()) (error ?: "no code in the reply") else null)
        return true
    }

    private fun finishWith(code: String?, error: String?) {
        if (done) return
        done = true
        setResult(RESULT_OK, Intent().putExtra(RESULT_CODE, code).putExtra(RESULT_ERROR, error))
        finish()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        finishWith(null, "cancelled")
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
}
