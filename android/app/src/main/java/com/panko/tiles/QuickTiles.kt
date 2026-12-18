package com.panko.tiles

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import com.panko.MainActivity
import com.panko.core.DeepLink

/**
 * Quick Settings tiles (docs/FEATURES.md, "Quick Settings tiles"): each opens the app at a `panko://` link
 * ([DeepLink]) and collapses the shade. Stateless: always shown as active (a shortcut, not a toggle).
 */
abstract class LinkTileService(private val link: DeepLink) : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        qsTile?.apply { state = Tile.STATE_INACTIVE; updateTile() }
    }

    @SuppressLint("StartActivityAndCollapseDeprecated")
    override fun onClick() {
        super.onClick()
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(link.toUri()), this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val open = {
            if (Build.VERSION.SDK_INT >= 34) {
                val pending = PendingIntent.getActivity(
                    this, link.toUri().hashCode(), intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
                )
                startActivityAndCollapse(pending)
            } else {
                @Suppress("DEPRECATION")
                startActivityAndCollapse(intent)
            }
        }
        // On a locked device, open after unlocking.
        if (isLocked) unlockAndRun(open) else open()
    }
}

/** "Shopping list": opens the shopping tab. */
class ShoppingTileService : LinkTileService(DeepLink.Shopping)

/** "New timer": opens the timer picker. */
class NewTimerTileService : LinkTileService(DeepLink.NewTimer)
