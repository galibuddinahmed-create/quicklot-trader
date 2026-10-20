package com.gahmed.quicklottrader

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import java.io.FileNotFoundException

/**
 * Serves the app's web files (assets/web/...) at https://appassets.androidplatform.net/web/...
 * A real https origin is needed: ES modules don't load from file:// pages.
 */
class AssetServer(private val context: Context) {

    companion object {
        const val HOST = "appassets.androidplatform.net"
        const val START_URL = "https://$HOST/web/index.html"

        private val MIME = mapOf(
            "html" to "text/html",
            "js" to "text/javascript",
            "mjs" to "text/javascript",
            "css" to "text/css",
            "json" to "application/json",
            "svg" to "image/svg+xml",
            "png" to "image/png",
            "woff2" to "font/woff2",
            "txt" to "text/plain",
        )
    }

    fun handles(url: Uri): Boolean = url.scheme == "https" && url.host == HOST

    fun serve(url: Uri): WebResourceResponse {
        val path = (url.path ?: "").trimStart('/')
        val ext = path.substringAfterLast('.', "").lowercase()
        val mime = MIME[ext] ?: "application/octet-stream"
        return try {
            if (path.isEmpty() || path.contains("..")) throw FileNotFoundException(path)
            WebResourceResponse(mime, "utf-8", context.assets.open(path)).apply {
                // Updates replace the assets; never serve a stale copy from the WebView cache.
                responseHeaders = mapOf("Cache-Control" to "no-store")
            }
        } catch (e: Exception) {
            WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), "Not found: $path".byteInputStream())
        }
    }
}
