package dev.factotum.alarms

import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewAnimationUtils
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.window.OnBackInvokedDispatcher
import kotlin.math.hypot

/**
 * The alarm over the lock screen (design D8; mockup factotum-alertas v2, «a · Reloj de pared»).
 *
 * The time is the message: the hour in Geist Mono, the card's title, and the controls in the thumb's
 * zone, in two groups so a sleepy tap cannot complete what it meant to snooze. The phone wakes with a
 * circular reveal from the clock; the waves keep the vibration's beat; snooze rolls the digits; complete
 * closes a ring. With reduced motion, all of it becomes fades.
 */
class AlarmActivity : Activity() {
    private lateinit var alarm: LocalAlarm
    private lateinit var root: FrameLayout
    private lateinit var status: TextView
    private lateinit var dot: View
    private lateinit var clock: RollingClock
    private lateinit var waves: WavesView
    private lateinit var ring: DoneRingView
    private lateinit var title: TextView
    private lateinit var controls: LinearLayout
    private lateinit var confirm: LinearLayout
    private val ticker = Handler(Looper.getMainLooper())
    private var isRinging = true

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        val found = intent?.let { Scheduler.alarmOf(it) } ?: RingService.ringing
        if (found == null) {
            finish()
            return
        }
        alarm = found
        root = FrameLayout(this).apply { setBackgroundColor(Ui.color(context, R.color.bg)) }
        root.addView(content(), FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
        root.setOnApplyWindowInsetsListener { v, insets ->
            val bars = insets.getInsets(android.view.WindowInsets.Type.systemBars())
            v.setPadding(0, bars.top, 0, bars.bottom)
            insets
        }
        // The alarm must be answered: Back does nothing.
        if (Build.VERSION.SDK_INT >= 33) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) {}
        clock.setTime(Clock.hhmm(alarm.atMs), animate = false)
        waves.start()
        wake()
        tick()
    }

    override fun onDestroy() {
        ticker.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    // --- layout ---------------------------------------------------------------------------------

    private fun content(): View {
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(context, 20f), Ui.dp(context, 12f), Ui.dp(context, 20f), Ui.dp(context, 24f))
        }
        column.addView(stage(), LinearLayout.LayoutParams(-1, 0, 1f))
        column.addView(bottom(), LinearLayout.LayoutParams(-1, -2))
        return column
    }

    private fun stage(): View {
        val stage = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER }
        val pill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = Ui.rounded(Ui.color(context, R.color.surface), 999f, context)
            setPadding(Ui.dp(context, 12f), 0, Ui.dp(context, 12f), 0)
            minimumHeight = Ui.dp(context, 28f)
        }
        dot = View(this).apply { background = Ui.rounded(Ui.color(context, R.color.accent), 999f, context) }
        pill.addView(dot, LinearLayout.LayoutParams(Ui.dp(this, 8f), Ui.dp(this, 8f)).apply { marginEnd = Ui.dp(this@AlarmActivity, 8f) })
        status = Ui.text(this, 13f, Ui.mono(this), R.color.text_2)
        pill.addView(status)
        stage.addView(pill, LinearLayout.LayoutParams(-2, -2))

        val face = FrameLayout(this)
        waves = WavesView(this)
        ring = DoneRingView(this)
        clock = RollingClock(this, 88f)
        face.addView(waves, FrameLayout.LayoutParams(-1, -1))
        face.addView(ring, FrameLayout.LayoutParams(-1, -1))
        face.addView(clock, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        val size = Ui.dp(this, 300f)
        stage.addView(face, LinearLayout.LayoutParams(size, size).apply { topMargin = Ui.dp(this@AlarmActivity, 18f) })

        title = Ui.text(this, 26f, Ui.semibold(this), R.color.text, 32f).apply {
            text = alarm.title
            gravity = Gravity.CENTER
            maxLines = 3
        }
        stage.addView(title, LinearLayout.LayoutParams(-1, -2).apply { topMargin = Ui.dp(this@AlarmActivity, 22f) })
        return stage
    }

    private fun bottom(): View {
        val frame = FrameLayout(this)
        controls = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val open = Ui.text(this, 16f, Ui.semibold(this), R.color.accent_text).apply {
            text = "Open card"
            gravity = Gravity.CENTER
            minHeight = Ui.dp(context, 44f)
            setOnClickListener { act { Actions.openCard(this@AlarmActivity, alarm); finish() } }
        }
        controls.addView(open, LinearLayout.LayoutParams(-2, -2).apply { gravity = Gravity.CENTER_HORIZONTAL; bottomMargin = Ui.dp(this@AlarmActivity, 8f) })

        // Snooze: one piece of two halves, each saying when it comes back.
        val snooze = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            clipToOutline = true
            background = Ui.rounded(Ui.color(context, R.color.bg), 20f, context)
        }
        listOf(Actions.SNOOZE_SHORT_MIN to Action.SNOOZE_5, Actions.SNOOZE_LONG_MIN to Action.SNOOZE_10).forEachIndexed { i, (minutes, action) ->
            val until = Clock.hhmm(System.currentTimeMillis() + minutes * 60_000L)
            val half = Ui.block(this, Ui.twoLines(this, "$minutes min", "until $until"), R.color.surface_2, R.color.text, 64f, 0f)
            half.setOnClickListener { act { onSnooze(action) } }
            snooze.addView(half, LinearLayout.LayoutParams(0, -2, 1f).apply { if (i == 1) marginStart = Ui.dp(this@AlarmActivity, 2f) })
        }
        controls.addView(snooze, LinearLayout.LayoutParams(-1, -2))

        val decide = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val dismiss = Ui.block(this, "Dismiss", R.color.surface_2, R.color.text, 72f, 20f)
        val complete = Ui.block(this, "Complete", R.color.ok, R.color.on_ok, 72f, 20f)
        dismiss.setOnClickListener { act { onSettle(Action.DISMISS) } }
        complete.setOnClickListener { act { onSettle(Action.COMPLETE) } }
        decide.addView(dismiss, LinearLayout.LayoutParams(0, -2, 1f).apply { marginEnd = Ui.dp(this@AlarmActivity, 6f) })
        decide.addView(complete, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = Ui.dp(this@AlarmActivity, 6f) })
        controls.addView(decide, LinearLayout.LayoutParams(-1, -2).apply { topMargin = Ui.dp(this@AlarmActivity, 20f) })

        confirm = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; visibility = View.GONE }
        frame.addView(controls, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        frame.addView(confirm, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM))
        return frame
    }

    // --- motion ---------------------------------------------------------------------------------

    /** The phone wakes: the screen opens as a circle from the clock, the rest rises after it. */
    private fun wake() {
        if (!Ui.motionOn()) {
            Ui.rise(root, 0, 200)
            return
        }
        root.visibility = View.INVISIBLE
        root.post {
            val cx = root.width / 2
            val cy = (root.height * 0.38f).toInt()
            val reveal = ViewAnimationUtils.createCircularReveal(root, cx, cy, 0f, hypot(root.width.toFloat(), root.height.toFloat()))
            reveal.duration = 560
            reveal.interpolator = Ui.EASE_EXPO
            root.visibility = View.VISIBLE
            reveal.start()
            Ui.rise(clock, 90, 520)
            Ui.rise(title, 200)
            Ui.rise(controls, 260, 480)
        }
    }

    /** The ringing time, in words: `Ringing · 0:12`. Never colour or motion alone. */
    private fun tick() {
        if (!isRinging) return
        val since = if (RingService.ringingSinceMs > 0) RingService.ringingSinceMs else System.currentTimeMillis()
        val seconds = ((System.currentTimeMillis() - since) / 1000).coerceAtLeast(0)
        status.text = "Ringing · ${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"
        if (Ui.motionOn()) {
            dot.animate().scaleX(1.5f).scaleY(1.5f).setDuration(190).withEndAction {
                dot.animate().scaleX(1f).scaleY(1f).setDuration(290).start()
            }.start()
        }
        ticker.postDelayed({ tick() }, 1000)
    }

    /** One action per alarm: the controls stop answering the moment one is chosen. */
    private fun act(block: () -> Unit) {
        if (!isRinging) return
        isRinging = false
        waves.quiet()
        block()
    }

    private fun onSnooze(action: Action) {
        val ringAt = Actions.run(this, alarm, action)
        if (ringAt == null) {
            // Exact alarms are off: it could not snooze, so it keeps ringing and the other buttons stay.
            isRinging = true
            setStatus("Can't snooze — exact alarms are off", R.color.ask)
            return
        }
        setStatus("Snoozed on this phone", R.color.ask)
        clock.setTime(Clock.hhmm(ringAt), animate = true)
        settle("Rings again at ${Clock.hhmm(ringAt)}", "Only on this phone. The board is not told.", CLOSE_SNOOZED_MS)
    }

    private fun onSettle(action: Action) {
        Actions.run(this, alarm, action)
        if (action == Action.COMPLETE) {
            setStatus("Done", R.color.ok)
            ring.close()
            title.setTextColor(Ui.color(this, R.color.text_2))
            settle("Done", "The card moves to Done on the board.", CLOSE_SETTLED_MS)
        } else {
            setStatus("Dismissed", R.color.text_3)
            clock.dim()
            settle("Dismissed", "The card stays where it is. Its reminder counts as rung.", CLOSE_SETTLED_MS)
        }
    }

    private fun setStatus(text: String, dotColor: Int) {
        status.text = text
        dot.background = Ui.rounded(Ui.color(this, dotColor), 999f, this)
    }

    /** The controls sink and fade; what happens next rises in their place; then the screen goes. */
    private fun settle(big: String, small: String, closeAfterMs: Long) {
        val sink = if (Ui.motionOn()) Ui.dp(this, 20f).toFloat() else 0f
        controls.animate().alpha(0f).translationY(sink).setDuration(Ui.DUR_STATE).setInterpolator(Ui.EASE_OUT)
            .withEndAction { controls.visibility = View.GONE }.start()
        confirm.removeAllViews()
        confirm.addView(Ui.text(this, 22f, Ui.semibold(this), R.color.text).apply { text = big; gravity = Gravity.CENTER })
        confirm.addView(Ui.text(this, 15f, Ui.sans(this), R.color.text_2, 22f).apply {
            text = small
            gravity = Gravity.CENTER
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = Ui.dp(this@AlarmActivity, 8f); bottomMargin = Ui.dp(this@AlarmActivity, 40f) })
        confirm.visibility = View.VISIBLE
        Ui.rise(confirm, 120, 260)
        ticker.postDelayed({ finishAndRemoveTask() }, closeAfterMs)
    }

    private companion object {
        const val CLOSE_SNOOZED_MS = 2_400L
        const val CLOSE_SETTLED_MS = 1_800L
    }
}
