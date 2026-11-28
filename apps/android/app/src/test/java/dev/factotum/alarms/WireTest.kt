package dev.factotum.alarms

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The URL the owner types, and the daemon's answers read back (design D6, D7, D8). */
class WireTest {
    // --- the board's address -----------------------------------------------------------------

    @Test
    fun `an https origin is taken, trailing slash and case of the host normalised`() {
        assertEquals("https://omarchy.tail0b7e.ts.net", Wire.validateUrl("https://omarchy.tail0b7e.ts.net"))
        assertEquals("https://omarchy.tail0b7e.ts.net", Wire.validateUrl("  https://OMARCHY.tail0b7e.ts.net/ "))
        assertEquals("https://host.ts.net:8444", Wire.validateUrl("https://host.ts.net:8444"))
    }

    @Test
    fun `http, a path, a query, credentials or garbage are refused`() {
        for (bad in listOf(
            "http://omarchy.ts.net", "https://omarchy.ts.net/m/tasks", "https://omarchy.ts.net?x=1",
            "https://user:pw@omarchy.ts.net", "omarchy.ts.net", "https://", "", "https://omarchy.ts.net#a",
        )) assertNull(bad, Wire.validateUrl(bad))
    }

    // --- GET /phone/alarms ------------------------------------------------------------------

    @Test
    fun `the alarms list is read with the daemon now, at kept as text and as millis`() {
        val body = """{"now":"2026-11-28T10:00:00.000Z","alarms":[
            {"key":"t1@2026-11-28T21:30:00+11:00","taskId":"t1","title":"Pill","at":"2026-11-28T21:30:00+11:00"}]}"""
        val read = Wire.parseAlarms(body)
        assertEquals(1_795_860_000_000L, read.serverNowMs)
        val alarm = read.alarms.single()
        assertEquals("t1@2026-11-28T21:30:00+11:00", alarm.key)
        assertEquals("2026-11-28T21:30:00+11:00", alarm.at)
        assertEquals(1_795_861_800_000L, alarm.atMs)
    }

    @Test
    fun `an alarm the app cannot read is skipped, not the whole list`() {
        val body = """{"now":"2026-11-28T10:00:00.000Z","alarms":[
            {"key":"bad","taskId":"x","title":"x","at":"not a date"},
            {"key":"k","taskId":"t","title":"T","at":"2026-11-28T10:30:00Z"}]}"""
        assertEquals(listOf("k"), Wire.parseAlarms(body).alarms.map { it.key })
    }

    // --- POST /phone/ack, /phone/check --------------------------------------------------------

    @Test
    fun `the ack answer is read`() {
        val answer = Wire.parseAck("""{"accepted":["a"],"late":["b"],"unknown":[]}""")
        assertEquals(AckAnswer(listOf("a"), listOf("b"), emptyList()), answer)
    }

    @Test
    fun `the check answer is read, and anything odd carries no ring`() {
        assertEquals(CheckResult.Answered(200, false), Wire.parseCheck(200, """{"ring":false}"""))
        assertEquals(CheckResult.Answered(200, true), Wire.parseCheck(200, """{"ring":true}"""))
        assertEquals(CheckResult.Answered(200, null), Wire.parseCheck(200, "not json"))
        assertEquals(CheckResult.Answered(409, null), Wire.parseCheck(409, """{"error":{"code":"not-paired"}}"""))
    }

    // --- the bodies sent --------------------------------------------------------------------

    @Test
    fun `the ack body carries the keys with their at as they came, and the permissions`() {
        val body = Wire.ackBody("dev-1", listOf(LocalAlarm("k", "t", "T", "2026-11-28T10:30:00Z", 0L)), Perms(true, true, false))
        assertEquals(
            """{"deviceId":"dev-1","scheduled":[{"key":"k","at":"2026-11-28T10:30:00Z"}],"permissions":{"notifications":true,"exactAlarm":true,"fullScreen":false}}""",
            body,
        )
    }

    @Test
    fun `the pair body carries the token only when there is one`() {
        assertEquals(
            """{"deviceId":"d","name":"Galaxy S24+","permissions":{"notifications":true,"exactAlarm":true,"fullScreen":true}}""",
            Wire.pairBody("d", "Galaxy S24+", null, Perms(true, true, true)),
        )
        assertEquals(true, Wire.pairBody("d", "n", "tok", Perms(true, true, true)).contains(""""fcmToken":"tok""""))
    }

    @Test
    fun `a phone name is cut to sixty characters`() {
        assertEquals(60, Wire.phoneName("x".repeat(80)).length)
    }
}
