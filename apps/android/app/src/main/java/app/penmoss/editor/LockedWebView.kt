package app.penmoss.editor

import android.annotation.SuppressLint
import android.content.Context
import android.webkit.WebView
import androidx.webkit.WebViewAssetLoader

/** The app's own pages, served at `https://<host>/assets/…` from the APK's assets. */
fun assetLoader(context: Context, host: String): WebViewAssetLoader =
    WebViewAssetLoader.Builder()
        .setDomain(host)
        .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(context))
        .build()

/**
 * Every page of the app's as its WebView runs it (the editor, the graph, a git notebook's
 * engine): script and the page's own storage on (the engine's store is IndexedDB on its origin);
 * no files, no content URIs and no new windows. One place, so a hardening lands on every page.
 */
@SuppressLint("SetJavaScriptEnabled")
fun WebView.lockDown() {
    settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        allowFileAccess = false
        allowContentAccess = false
        setSupportMultipleWindows(false)
        javaScriptCanOpenWindowsAutomatically = false
    }
}
