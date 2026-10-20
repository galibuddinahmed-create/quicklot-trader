package com.gahmed.quicklottrader

import android.app.Activity
import android.os.Build
import android.view.View
import android.view.WindowInsets
import kotlin.math.max

/**
 * Draws edge to edge on every Android version and pads [root] so nothing sits under the
 * status bar, the navigation bar, a camera cutout or the keyboard. Padding the root shrinks
 * the WebView, so the web page simply sees a smaller window when the keyboard opens.
 */
fun Activity.fitSystemBars(root: View) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return // older versions resize for the keyboard themselves
    window.setDecorFitsSystemWindows(false)
    root.setOnApplyWindowInsetsListener { view, insets ->
        val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        val ime = insets.getInsets(WindowInsets.Type.ime())
        view.setPadding(bars.left, bars.top, bars.right, max(bars.bottom, ime.bottom))
        WindowInsets.CONSUMED
    }
}
