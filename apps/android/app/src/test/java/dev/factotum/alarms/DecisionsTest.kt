package dev.factotum.alarms

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The pure decisions of the app (design D7, D8): crit. 17, 19, 24. */
class DecisionsTest {
    private val now = 1_000_000_000L
    private val min = 60_000L

    private fun remote(id: String, inMs: Long, title: String = "card $id") =
        RemoteAlarm(key = "$id@${now + inMs}", taskId = id, title = title, at = "${now + inMs}", atMs = now + inMs)

    private fun local(id: String, inMs: Long, title: String = "card $id") =
        LocalAlarm(key = "$id@${now + inMs}", taskId = id, title = title, at = "${now + inMs}", atMs = now + inMs)

    // --- plan (D7 step 3) ------------------------------------------------------------------

    @Test
    fun `plan schedules every alarm it holds again, so one the system dropped (force stop) comes back`() {
        val plan = Decisions.plan(listOf(local("a", 10 * min)), listOf(remote("a", 10 * min), remote("b", 20 * min)), now, canExact = true)
        assertEquals(setOf("a@${now + 10 * min}", "b@${now + 20 * min}"), plan.schedule.map { it.key }.toSet())
        assertEquals(emptyList<String>(), plan.unschedule)
        assertEquals(setOf("a@${now + 10 * min}", "b@${now + 20 * min}"), plan.holds.map { it.key }.toSet())
    }

    @Test
    fun `an alarm moved on the board is a new key - the old one is unscheduled, the new one scheduled`() {
        val plan = Decisions.plan(listOf(local("a", 10 * min)), listOf(remote("a", 30 * min)), now, canExact = true)
        assertEquals(listOf("a@${now + 10 * min}"), plan.unschedule)
        assertEquals(listOf("a@${now + 30 * min}"), plan.schedule.map { it.key })
    }

    @Test
    fun `a future alarm that left the list is unscheduled`() {
        val plan = Decisions.plan(listOf(local("a", 10 * min), local("b", 20 * min)), listOf(remote("b", 20 * min)), now, canExact = true)
        assertEquals(listOf("a@${now + 10 * min}"), plan.unschedule)
        assertEquals(listOf("b@${now + 20 * min}"), plan.holds.map { it.key })
    }

    @Test
    fun `a title changed on the board is scheduled again with the new title`() {
        val plan = Decisions.plan(listOf(local("a", 10 * min, "old")), listOf(remote("a", 10 * min, "new")), now, canExact = true)
        assertEquals(listOf("new"), plan.schedule.map { it.title })
        assertEquals(emptyList<String>(), plan.unschedule)
        assertEquals("new", plan.holds.single().title)
    }

    @Test
    fun `an alarm whose hour passed is left alone - the list only brings future ones, and check decides at ring time`() {
        // The daemon's list never carries a past alarm: absent from it means nothing for one already due.
        val plan = Decisions.plan(listOf(local("past", -min)), emptyList(), now, canExact = true)
        assertEquals(emptyList<String>(), plan.unschedule)
        assertEquals(emptyList<LocalAlarm>(), plan.holds)
    }

    @Test
    fun `an alarm under MAX_SKEW_MS from its hour that left the list is kept - the daemon's clock may be ahead (crit 24)`() {
        // The daemon cut the list with its own clock, seconds ahead of the phone's: the alarm is gone
        // from it, though it is still future here. It is confirmed, so the board will not push it.
        val near = local("near", 30_000L)
        val plan = Decisions.plan(listOf(near), emptyList(), now, canExact = true)
        assertEquals(emptyList<String>(), plan.unschedule)
        assertEquals(listOf(near.key), plan.holds.map { it.key })
        assertEquals(emptyList<LocalAlarm>(), plan.toAck)
    }

    @Test
    fun `just past MAX_SKEW_MS an alarm that left the list is unscheduled`() {
        val plan = Decisions.plan(listOf(local("far", Decisions.MAX_SKEW_MS + 1)), emptyList(), now, canExact = true)
        assertEquals(listOf("far@${now + Decisions.MAX_SKEW_MS + 1}"), plan.unschedule)
    }

    @Test
    fun `a past alarm in the remote list is never scheduled`() {
        val plan = Decisions.plan(emptyList(), listOf(remote("late", -min)), now, canExact = true)
        assertEquals(emptyList<LocalAlarm>(), plan.schedule)
    }

    @Test
    fun `crit 19 - without exact alarms nothing is scheduled and nothing is confirmed`() {
        val plan = Decisions.plan(listOf(local("a", 10 * min)), listOf(remote("a", 10 * min), remote("b", 20 * min)), now, canExact = false)
        assertEquals(emptyList<LocalAlarm>(), plan.schedule)
        assertEquals(emptyList<LocalAlarm>(), plan.toAck)
    }

    @Test
    fun `everything held is confirmed, also what was already there (re-confirming never unconfirms, crit 7b)`() {
        val plan = Decisions.plan(listOf(local("a", 10 * min)), listOf(remote("a", 10 * min), remote("b", 20 * min)), now, canExact = true)
        assertEquals(plan.holds.map { it.key }.toSet(), plan.toAck.map { it.key }.toSet())
    }

    // --- after the ack (crit. 24) ----------------------------------------------------------

    @Test
    fun `crit 24 - late and unknown keys are unscheduled, accepted ones stay`() {
        val held = listOf(local("a", 10 * min), local("b", min), local("c", 30 * min))
        val drop = Decisions.afterAck(held, AckAnswer(accepted = listOf(held[0].key), late = listOf(held[1].key), unknown = listOf(held[2].key, "stranger@1")))
        assertEquals(listOf(held[1].key, held[2].key), drop)
    }

    // --- shouldRing (crit. 17) -------------------------------------------------------------

    @Test
    fun `crit 17 - only a 200 that says ring false keeps it quiet`() {
        assertFalse(Decisions.shouldRing(CheckResult.Answered(200, ring = false)))
        assertTrue(Decisions.shouldRing(CheckResult.Answered(200, ring = true)))
        for (status in listOf(409, 501, 503, 500)) assertTrue("status $status", Decisions.shouldRing(CheckResult.Answered(status, ring = null)))
        assertTrue(Decisions.shouldRing(CheckResult.Answered(200, ring = null)))
        assertTrue(Decisions.shouldRing(CheckResult.Timeout))
        assertTrue(Decisions.shouldRing(CheckResult.NoNetwork))
    }

    // --- the clocks (requirements §6) ------------------------------------------------------

    @Test
    fun `a skew over two minutes is shown, under it is not`() {
        assertFalse(Decisions.isSkewed(2 * min))
        assertTrue(Decisions.isSkewed(2 * min + 1))
        assertTrue(Decisions.isSkewed(-(3 * min)))
    }
}
