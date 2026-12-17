package app.penmoss.editor

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Color
import android.view.View
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

/**
 * Fullscreen inside a plugin's frames on the phone (PEN-359): a page's `<video controls>` or its
 * `requestFullscreen()` after a tap. The WebView hands over the element's view; it covers the
 * activity's window, black behind it, with the system bars hidden until a swipe, and goes when
 * the page leaves fullscreen, Back is pressed or the view is told to hide.
 */
class FullscreenViews(private val context: Context) {
    private var shown: View? = null
    private var leave: WebChromeClient.CustomViewCallback? = null
    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() = hide()
    }

    /** Whether a view is shown fullscreen now. */
    val showing: Boolean get() = shown != null

    fun show(view: View, callback: WebChromeClient.CustomViewCallback) {
        val activity = activityOf(context)
        if (activity == null || shown != null) {
            callback.onCustomViewHidden()
            return
        }
        val decor = activity.window.decorView as ViewGroup
        val frame = FrameLayout(activity).apply {
            setBackgroundColor(Color.BLACK)
            addView(view, FrameLayout.LayoutParams(MATCH, MATCH))
        }
        decor.addView(frame, FrameLayout.LayoutParams(MATCH, MATCH))
        shown = frame
        leave = callback
        (activity as? ComponentActivity)?.let {
            back.remove()
            it.onBackPressedDispatcher.addCallback(back)
        }
        back.isEnabled = true
        WindowCompat.getInsetsController(activity.window, decor).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }
    }

    fun hide() {
        val frame = shown ?: return
        val activity = activityOf(context)
        (frame.parent as? ViewGroup)?.removeView(frame)
        shown = null
        back.isEnabled = false
        back.remove()
        val callback = leave
        leave = null
        if (activity != null) {
            WindowCompat.getInsetsController(activity.window, activity.window.decorView)
                .show(WindowInsetsCompat.Type.systemBars())
        }
        callback?.onCustomViewHidden()
    }

    private companion object {
        const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT

        tailrec fun activityOf(context: Context): Activity? = when (context) {
            is Activity -> context
            is ContextWrapper -> activityOf(context.baseContext)
            else -> null
        }
    }
}
