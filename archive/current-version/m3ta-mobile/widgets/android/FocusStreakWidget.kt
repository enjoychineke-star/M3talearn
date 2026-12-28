package com.m3tadevs.m3talearn.widgets

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.action.actionStartActivity
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.provideContent
import androidx.glance.background
import androidx.glance.layout.*
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import androidx.compose.ui.graphics.Color
import org.json.JSONObject

class FocusStreakWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val prefs = context.getSharedPreferences("m3talearn_widget", Context.MODE_PRIVATE)
        val raw = prefs.getString("summary_json", null)
        val json = if (raw != null) JSONObject(raw) else JSONObject()
        val streakDays = json.optInt("streakDays", 0)
        val studyMinutes = json.optInt("studyMinutes", 0)
        val targetMinutes = json.optInt("targetMinutes", 60)
        val predictedGpa = json.optString("predictedGpaText", "4.50 / 5")

        provideContent {
            FocusWidgetContent(streakDays, studyMinutes, targetMinutes, predictedGpa)
        }
    }
}

@Composable
private fun FocusWidgetContent(
    streakDays: Int,
    studyMinutes: Int,
    targetMinutes: Int,
    predictedGpa: String
) {
    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(ColorProvider(Color(0xFF0B0F14)))
            .padding(14.dp)
            .clickable(actionStartActivity<com.m3tadevs.m3talearn.MainActivity>()),
        verticalAlignment = Alignment.Top
    ) {
        Text(
            text = "M3taLearn · Streak ${streakDays}d",
            style = TextStyle(color = ColorProvider(Color(0xFF6C8CFF)), fontWeight = FontWeight.Bold)
        )
        Spacer(modifier = GlanceModifier.height(6.dp))
        Text(
            text = "Today: ${studyMinutes}m / ${targetMinutes}m",
            style = TextStyle(color = ColorProvider(Color(0xFFE9EDF5)))
        )
        Text(
            text = "Forecast GPA: $predictedGpa",
            style = TextStyle(color = ColorProvider(Color(0xFFA7B0C0)))
        )
    }
}

class FocusStreakWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = FocusStreakWidget()
}
