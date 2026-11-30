package dev.factotum.alarms

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/** What the app's one screen shows (mockup factotum-alertas v2, step 8), pure. */
data class HomeModel(val next: LocalAlarm?, val groups: List<Group>) {
    data class Group(val label: String, val alarms: List<LocalAlarm>)

    companion object {
        private val DAY = DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH)

        fun of(alarms: List<LocalAlarm>, nowMs: Long, zone: ZoneId): HomeModel {
            val ahead = alarms.filter { it.atMs > nowMs }.sortedBy { it.atMs }
            val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
            val groups = ahead.drop(1)
                .groupBy { Instant.ofEpochMilli(it.atMs).atZone(zone).toLocalDate() }
                .map { (date, list) ->
                    val label = when (ChronoUnit.DAYS.between(today, date)) {
                        0L -> "Later today"
                        1L -> "Tomorrow"
                        else -> DAY.format(date)
                    }
                    Group(label, list)
                }
            return HomeModel(ahead.firstOrNull(), groups)
        }

        /** «in 8 min», «in 3 h 38 min», «in 2 days»: rounded up, so it never says «in 0 min». */
        fun until(atMs: Long, nowMs: Long): String {
            val minutes = ((atMs - nowMs + 59_999) / 60_000).coerceAtLeast(1)
            return when {
                minutes < 60 -> "in $minutes min"
                minutes < 24 * 60 -> if (minutes % 60 == 0L) "in ${minutes / 60} h" else "in ${minutes / 60} h ${minutes % 60} min"
                else -> "in ${minutes / (24 * 60)} days"
            }
        }
    }
}
