package dev.factotum.alarms

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.ZoneId
import java.time.ZonedDateTime

/** What the app's one screen shows (mockup v2, step 8): the next alarm, and the rest by day. */
class HomeModelTest {
    private val zone = ZoneId.of("Australia/Sydney")
    private val now = ZonedDateTime.of(2026, 11, 28, 14, 52, 0, 0, zone).toInstant().toEpochMilli()

    private fun at(day: Int, h: Int, m: Int): Long = ZonedDateTime.of(2026, 11, day, h, m, 0, 0, zone).toInstant().toEpochMilli()
    private fun alarm(id: String, ms: Long) = LocalAlarm("$id@$ms", id, "card $id", "", ms)

    @Test
    fun `the next alarm is the nearest future one, and the rest go under Later today, Tomorrow or their date`() {
        val home = HomeModel.of(
            listOf(alarm("tomorrow", at(29, 8, 15)), alarm("next", at(28, 15, 0)), alarm("later", at(28, 18, 30)), alarm("past", at(28, 14, 0)), alarm("far", at(30, 9, 0))),
            now, zone,
        )
        assertEquals("next", home.next?.taskId)
        assertEquals(listOf("Later today", "Tomorrow", "Mon 30 Nov"), home.groups.map { it.label })
        assertEquals(listOf("later"), home.groups[0].alarms.map { it.taskId })
    }

    @Test
    fun `nothing ahead is no next alarm and no groups`() {
        val home = HomeModel.of(listOf(alarm("past", at(28, 14, 0))), now, zone)
        assertNull(home.next)
        assertEquals(emptyList<HomeModel.Group>(), home.groups)
    }

    @Test
    fun `how long until it rings, in minutes and then hours`() {
        assertEquals("in 8 min", HomeModel.until(at(28, 15, 0), now))
        assertEquals("in 1 min", HomeModel.until(now + 20_000, now))
        assertEquals("in 3 h 38 min", HomeModel.until(at(28, 18, 30), now))
        assertEquals("in 2 days", HomeModel.until(at(30, 15, 0), now))
    }
}
