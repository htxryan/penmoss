package app.penmoss.git

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import app.penmoss.ui.MainActivity

/**
 * Where each notebook's own task started before PEN-293 (T50 G7, A880): every notebook's screens
 * are in [MainActivity] now. A card for one left in Recents from an older version comes here, and
 * goes on to that notebook's screens there; its old task goes. Draws nothing.
 */
class GitNotebookActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val localId = intent?.getStringExtra(MainActivity.EXTRA_LOCAL_ID)
        startActivity(
            Intent(this, MainActivity::class.java)
                .apply { if (localId != null) putExtra(MainActivity.EXTRA_LOCAL_ID, localId) }
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        finishAndRemoveTask()
    }
}
