package com.ehuntis.widget.receiver

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import com.ehuntis.widget.R
import com.ehuntis.widget.TimetableWidgetProvider
import com.ehuntis.widget.data.LocalCacheManager
import com.ehuntis.widget.data.WidgetAnalytics
import com.ehuntis.widget.worker.TimetableSyncWorker

class WidgetRefreshReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_REFRESH) return

        val cache = LocalCacheManager.getInstance(context)
        val username = cache.getUsername()
        if (username.isNullOrBlank()) {
            TimetableWidgetProvider.updateAllWidgets(context)
            return
        }

        val appWidgetManager = AppWidgetManager.getInstance(context)
        val ids = appWidgetManager.getAppWidgetIds(ComponentName(context, TimetableWidgetProvider::class.java))

        // 1. Feedback visual instantáneo (< 10ms):
        // Actualiza únicamente la vista de texto del título respetando el color del tema
        val isDark = when (cache.getThemeMode()) {
            "DARK" -> true
            "LIGHT" -> false
            else -> {
                val nightModeFlags = context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK
                nightModeFlags == android.content.res.Configuration.UI_MODE_NIGHT_YES
            }
        }
        val headerTextColor = if (isDark) android.graphics.Color.parseColor("#F8FAFC") else android.graphics.Color.parseColor("#0F172A")

        for (id in ids) {
            val views = RemoteViews(context.packageName, R.layout.widget_timetable_layout)
            views.setTextViewText(R.id.widget_header_title, "EHUntis · Actualizando...")
            views.setTextColor(R.id.widget_header_title, headerTextColor)
            appWidgetManager.partiallyUpdateAppWidget(id, views)
        }

        // 2. Delegar la sincronización a WorkManager (evita el límite de ~10s de goAsync()
        // que podía matar el proceso dejando el widget congelado en "Actualizando...")
        WidgetAnalytics.trackManualRefresh(username)
        TimetableSyncWorker.enqueueImmediateSync(context, force = true, expedited = true)
    }

    companion object {
        const val ACTION_REFRESH = "com.ehuntis.widget.ACTION_REFRESH"
    }
}
