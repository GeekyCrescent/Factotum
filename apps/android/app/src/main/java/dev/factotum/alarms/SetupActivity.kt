package dev.factotum.alarms

import android.Manifest
import android.app.Activity
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * The first-time setup (C4; mockup factotum-alertas v2, step 9), as the real sequence: what Android
 * already granted shows done ("Allowed when installed" for the exact alarm, measured in A1); the next
 * one is open with its one button; a step granted folds away and its number becomes a ✓ that pops.
 * Ends with a test alarm, so the owner leaves trusting it (crit. 18).
 */
class SetupActivity : Activity() {
    private lateinit var column: LinearLayout
    /** Granted when the screen first opened: those say «when installed», not «Allowed». */
    private lateinit var atStart: Set<Perm>
    private var seen: Set<Perm> = emptySet()
    private var testAt: Long? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(context, 20f), Ui.dp(context, 20f), Ui.dp(context, 20f), Ui.dp(context, 40f))
        }
        val scroll = ScrollView(this).apply { addView(column) }
        scroll.setOnApplyWindowInsetsListener { v, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars())
            v.setPadding(0, bars.top, 0, bars.bottom)
            insets
        }
        setContentView(scroll)
        atStart = Perm.entries.filter { Permissions.granted(this, it) && it == Perm.EXACT }.toSet()
        seen = Perm.entries.filter { Permissions.granted(this, it) }.toSet()
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        render()
    }

    private fun render() {
        val granted = Perm.entries.filter { Permissions.granted(this, it) }.toSet()
        val fresh = granted - seen
        seen = granted
        val current = Perm.entries.firstOrNull { it !in granted }
        column.removeAllViews()

        column.addView(Ui.text(this, 28f, Ui.semibold(this), R.color.text, 34f).apply { text = if (current == null) "Ready to ring" else "Set up alarms" })
        column.addView(progress(granted.size), lp(top = 16f))
        val left = Perm.entries.size - granted.size
        column.addView(Ui.text(this, 15f, Ui.sans(this), R.color.text_2, 22f).apply {
            text = if (current == null) "Alarms marked “Alarm” on the board will wake this phone, even locked and offline."
            else "$left of ${Perm.entries.size} left. Android asks for each one on its own."
        }, lp(top = 14f))

        Perm.entries.forEachIndexed { i, perm ->
            val state = when {
                perm in granted -> Step.DONE
                perm == current -> Step.CURRENT
                else -> Step.LATER
            }
            column.addView(step(i + 1, perm, state, pop = perm in fresh), lp(top = if (i == 0) 12f else 0f))
            if (i < Perm.entries.size - 1) column.addView(divider())
        }
        if (current == null) column.addView(ready(), lp(top = 24f))
    }

    private enum class Step { DONE, CURRENT, LATER }

    private fun progress(count: Int): View {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        Perm.entries.forEachIndexed { i, _ ->
            val seg = View(this).apply { background = Ui.rounded(Ui.color(context, if (i < count) R.color.ok else R.color.surface_2), 3f, context) }
            row.addView(seg, LinearLayout.LayoutParams(0, Ui.dp(this, 6f), 1f).apply { if (i > 0) marginStart = Ui.dp(this@SetupActivity, 6f) })
        }
        return row
    }

    private fun step(n: Int, perm: Perm, state: Step, pop: Boolean): View {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, Ui.dp(context, 16f), 0, Ui.dp(context, 16f)) }
        val badge = Ui.text(this, 14f, Ui.mono(this), if (state == Step.CURRENT) R.color.bg else if (state == Step.DONE) R.color.on_ok else R.color.text_2).apply {
            text = if (state == Step.DONE) "✓" else "$n"
            gravity = Gravity.CENTER
            background = Ui.rounded(Ui.color(context, when (state) {
                Step.DONE -> R.color.ok
                Step.CURRENT -> R.color.text
                Step.LATER -> R.color.surface_2
            }), 999f, context)
        }
        row.addView(badge, LinearLayout.LayoutParams(Ui.dp(this, 32f), Ui.dp(this, 32f)).apply { marginEnd = Ui.dp(this@SetupActivity, 14f) })
        if (pop && Ui.motionOn()) {
            badge.scaleX = 0.7f
            badge.scaleY = 0.7f
            badge.animate().scaleX(1f).scaleY(1f).setDuration(260).setInterpolator(Ui.EASE_EXPO).start()
        }

        val body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, Ui.dp(context, 5f), 0, 0) }
        body.addView(Ui.text(this, 17f, Ui.semibold(this), if (state == Step.LATER) R.color.text_2 else R.color.text).apply { text = perm.title })
        if (state == Step.DONE) {
            body.addView(Ui.text(this, 12f, Ui.mono(this), R.color.ok).apply {
                text = if (perm in atStart) "Allowed when installed" else "Allowed"
            }, lp(top = 2f))
        } else {
            body.addView(Ui.text(this, 15f, Ui.sans(this), if (state == Step.LATER) R.color.text_3 else R.color.text_2, 22f).apply { text = perm.why }, lp(top = 2f))
        }
        if (state == Step.CURRENT) {
            val button = Ui.block(this, Permissions.actionLabel(perm), R.color.accent, R.color.on_accent, 52f, 16f, 16f).apply {
                setPadding(Ui.dp(context, 22f), 0, Ui.dp(context, 22f), 0)
                setOnClickListener { ask(perm) }
            }
            body.addView(button, LinearLayout.LayoutParams(-2, -2).apply { topMargin = Ui.dp(this@SetupActivity, 14f) })
            Ui.rise(button, 60, 260)
        }
        row.addView(body, LinearLayout.LayoutParams(0, -2, 1f))
        return row
    }

    private fun ask(perm: Perm) {
        if (perm == Perm.NOTIFICATIONS && Permissions.asksWithDialog(this)) {
            AlarmStore.of(this).setNotificationsAsked()
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
            return
        }
        startActivity(Permissions.settingsIntent(this, perm))
    }

    private fun ready(): View {
        val block = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val at = testAt
        if (at == null) {
            val test = Ui.block(this, "Ring a test alarm in 1 min", R.color.ok, R.color.on_ok, 52f, 16f, 16f).apply {
                setPadding(Ui.dp(context, 22f), 0, Ui.dp(context, 22f), 0)
                setOnClickListener {
                    testAt = Actions.testAlarm(this@SetupActivity, TEST_IN_MS)
                    render()
                }
            }
            block.addView(test, LinearLayout.LayoutParams(-2, -2))
        } else {
            block.addView(Ui.text(this, 16f, Ui.sans(this), R.color.text, 24f).apply {
                text = "Test alarm at ${Clock.hhmm(at)}. Lock the phone and wait for it."
                background = Ui.rounded(Ui.color(context, R.color.surface), 16f, context)
                setPadding(Ui.dp(context, 16f), Ui.dp(context, 14f), Ui.dp(context, 16f), Ui.dp(context, 14f))
            }, lp())
        }
        block.addView(Ui.text(this, 16f, Ui.semibold(this), R.color.accent_text).apply {
            text = "Go to Factotum Alarms"
            minHeight = Ui.dp(context, 44f)
            gravity = Gravity.CENTER_VERTICAL
            setOnClickListener { finish() }
        }, lp(top = 8f))
        Ui.rise(block, 0, 320)
        return block
    }

    private fun lp(top: Float = 0f) = LinearLayout.LayoutParams(-1, -2).apply { topMargin = Ui.dp(this@SetupActivity, top) }

    private fun divider(): View = View(this).apply {
        setBackgroundColor(Ui.color(context, R.color.line))
        layoutParams = LinearLayout.LayoutParams(-1, Ui.dp(context, 1f))
    }

    private companion object {
        const val REQUEST_NOTIFICATIONS = 1
        const val TEST_IN_MS = 60_000L
    }
}
