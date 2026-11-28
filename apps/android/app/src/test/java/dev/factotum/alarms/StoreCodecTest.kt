package dev.factotum.alarms

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** What the phone keeps (design D6, «El almacén local»): alarms, the snooze, the queue of actions. */
class StoreCodecTest {
    private val alarm = LocalAlarm("t1@2026-11-28T10:30:00Z", "t1", "Pill", "2026-11-28T10:30:00Z", 1_764_325_800_000L)

    @Test
    fun `alarms go to JSON and come back the same`() {
        assertEquals(listOf(alarm), StoreCodec.decodeAlarms(StoreCodec.encodeAlarms(listOf(alarm))))
    }

    @Test
    fun `damaged or missing JSON is an empty list, never a crash`() {
        assertEquals(emptyList<LocalAlarm>(), StoreCodec.decodeAlarms(null))
        assertEquals(emptyList<LocalAlarm>(), StoreCodec.decodeAlarms("{oops"))
        assertEquals(emptyList<QueuedAction>(), StoreCodec.decodeQueue("[{\"key\":1}]"))
    }

    @Test
    fun `the queue of actions keeps its order`() {
        val queue = listOf(QueuedAction("a", "2026-11-28T10:30:00Z", "dismiss"), QueuedAction("b", "2026-11-28T11:00:00Z", "complete"))
        assertEquals(queue, StoreCodec.decodeQueue(StoreCodec.encodeQueue(queue)))
    }

    @Test
    fun `a queued action is not queued twice`() {
        val one = QueuedAction("a", "x", "dismiss")
        assertEquals(listOf(one), StoreCodec.enqueue(listOf(one), one))
    }

    @Test
    fun `the snooze comes back with its alarm and the hour it rings again`() {
        val snooze = Snooze(alarm, 1_764_326_400_000L)
        assertEquals(snooze, StoreCodec.decodeSnooze(StoreCodec.encodeSnooze(snooze)))
        assertNull(StoreCodec.decodeSnooze(null))
        assertNull(StoreCodec.decodeSnooze("garbage"))
    }
}
