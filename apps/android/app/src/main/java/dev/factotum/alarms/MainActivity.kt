package dev.factotum.alarms

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.io.IOException
import java.net.URI
import java.time.ZoneId
import java.util.concurrent.Executors

/**
 * The app's one screen (C4; mockup factotum-alertas v2, step 8): what rings next, whether the board
 * can reach this phone, the one permission to fix, and the rest by day. With no board yet, pairing.
 * Opening it syncs (design D7, «abrir la app»).
 */
class MainActivity : Activity() {
    private val io = Executors.newSingleThreadExecutor()
    private lateinit var store: AlarmStore
    private lateinit var column: LinearLayout
    private var syncing = false
    private var pairError: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = AlarmStore.of(this)
        RingService.channel(this)
        column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(context, 20f), Ui.dp(context, 14f), Ui.dp(context, 20f), Ui.dp(context, 40f))
        }
        val scroll = ScrollView(this).apply { addView(column); isFillViewport = true }
        scroll.setOnApplyWindowInsetsListener { v, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
            v.setPadding(0, bars.top, 0, bars.bottom)
            insets
        }
        setContentView(scroll)
        SyncWorker.periodic(this)
    }

    override fun onResume() {
        super.onResume()
        render()
        if (store.url() != null && !store.isNotPaired()) sync()
    }

    override fun onDestroy() {
        io.shutdown()
        super.onDestroy()
    }

    private fun sync() {
        if (syncing) return
        syncing = true
        io.execute {
            try {
                Sync.run(this)
            } finally {
                // Always: a flag left set would skip every sync after it, in silence.
                runOnUiThread {
                    syncing = false
                    if (!isDestroyed) render()
                }
            }
        }
    }

    // --- render ---------------------------------------------------------------------------------

    private fun render() {
        column.removeAllViews()
        val paired = store.url() != null && !store.isNotPaired()
        column.addView(header(paired))
        if (!paired) {
            column.addView(pairForm())
            return
        }
        Permissions.missing(this).firstOrNull()?.let { column.addView(fix(it)) }
        val home = HomeModel.of(store.alarms(), System.currentTimeMillis(), ZoneId.systemDefault())
        column.addView(next(home.next))
        column.addView(syncLine())
        home.groups.forEach { column.addView(group(it)) }
        column.addView(footer())
    }

    private fun header(paired: Boolean): View {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        row.addView(Ui.text(this, 20f, Ui.semibold(this), R.color.text).apply { text = "Factotum Alarms" }, LinearLayout.LayoutParams(0, -2, 1f))
        if (paired) {
            val offline = store.isOffline()
            val label = if (offline) "Offline" else if (store.lastSyncMs() > 0) "Synced ${Clock.hhmm(store.lastSyncMs())}" else "Syncing…"
            // A tap on the pill syncs now: the owner never has to close the app to see a change.
            row.addView(pill(label, if (offline) R.color.ask else R.color.ok).apply {
                isClickable = true
                contentDescription = "$label. Tap to sync now"
                setOnClickListener { sync() }
                Ui.pressable(this)
            })
        }
        return row.withMargin(bottom = 8f)
    }

    private fun pill(label: String, dotColor: Int): View {
        val pill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = Ui.rounded(Ui.color(context, R.color.surface), 999f, context)
            setPadding(Ui.dp(context, 12f), 0, Ui.dp(context, 12f), 0)
            minimumHeight = Ui.dp(context, 32f)
        }
        pill.addView(View(this).apply { background = Ui.rounded(Ui.color(context, dotColor), 999f, context) },
            LinearLayout.LayoutParams(Ui.dp(this, 8f), Ui.dp(this, 8f)).apply { marginEnd = Ui.dp(this@MainActivity, 8f) })
        pill.addView(Ui.text(this, 13f, Ui.mono(this), R.color.text_2).apply { text = label })
        return pill
    }

    /** The only raised block: it is the only thing that asks for something. */
    private fun fix(perm: Perm): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Ui.rounded(Ui.color(context, R.color.ask_tint), 20f, context, Ui.color(context, R.color.ask_line))
            setPadding(Ui.dp(context, 16f), Ui.dp(context, 16f), Ui.dp(context, 16f), Ui.dp(context, 16f))
        }
        box.addView(Ui.text(this, 16f, Ui.semibold(this), R.color.text).apply { text = "${perm.title} is off" })
        box.addView(Ui.text(this, 14f, Ui.sans(this), R.color.text_2, 20f).apply { text = consequence(perm) }, lp().withTop(4f))
        val button = Ui.block(this, "Turn it on", R.color.text, R.color.bg, 44f, 14f, 15f).apply {
            setPadding(Ui.dp(context, 18f), 0, Ui.dp(context, 18f), 0)
            setOnClickListener { startActivity(Intent(this@MainActivity, SetupActivity::class.java)) }
        }
        box.addView(button, LinearLayout.LayoutParams(-2, -2).apply { topMargin = Ui.dp(this@MainActivity, 14f) })
        Ui.rise(box, 0, 260)
        return box.withMargin(top = 8f, bottom = 4f)
    }

    private fun consequence(perm: Perm): String = when (perm) {
        Perm.NOTIFICATIONS -> "Alarms still ring, but there is nothing on screen to stop them from."
        Perm.EXACT -> "No alarm can be set on this phone: they all go as a push from the board."
        Perm.FULL_SCREEN -> "Alarms still ring, but a locked phone shows a notification instead of the alarm."
    }

    private fun next(alarm: LocalAlarm?): View {
        val block = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, Ui.dp(context, 28f), 0, Ui.dp(context, 24f)) }
        if (alarm == null) {
            block.addView(Ui.text(this, 20f, Ui.semibold(this), R.color.text).apply { text = "No alarms ahead" })
            block.addView(Ui.text(this, 15f, Ui.sans(this), R.color.text_2, 22f).apply {
                text = "Mark a reminder as Alarm on the board. It shows here within seconds, and rings even offline."
            }, lp().withTop(8f))
            return block.underlined()
        }
        val now = System.currentTimeMillis()
        block.addView(Ui.text(this, 14f, Ui.sans(this), R.color.text_2).apply { text = "Next alarm · ${HomeModel.until(alarm.atMs, now)}" })
        block.addView(Ui.text(this, 64f, Ui.mono(this), R.color.text).apply { text = Clock.hhmm(alarm.atMs); letterSpacing = -0.045f }, lp().withTop(10f))
        block.addView(Ui.text(this, 20f, Ui.semibold(this), R.color.text, 26f).apply { text = alarm.title }, lp().withTop(12f))
        return block.underlined()
    }

    /** One sentence that says the consequence, not a status code. */
    private fun syncLine(): View {
        val block = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, Ui.dp(context, 18f), 0, Ui.dp(context, 18f)) }
        val held = store.alarms().count { it.atMs > System.currentTimeMillis() }
        val sentence = when {
            store.isOffline() && store.lastSyncMs() > 0 ->
                "Can't reach the board since ${Clock.hhmm(store.lastSyncMs())}. The $held alarms on this phone still ring; anything new goes as a push."
            store.isOffline() -> "Can't reach the board. Is Tailscale on? Anything new goes as a push until it can."
            else -> "In sync with the board. Changes reach this phone within seconds."
        }
        block.addView(Ui.text(this, 15f, Ui.sans(this), if (store.isOffline()) R.color.text else R.color.text_2, 22f).apply { text = sentence })
        if (Decisions.isSkewed(store.skewMs())) {
            block.addView(Ui.text(this, 14f, Ui.sans(this), R.color.ask, 20f).apply {
                text = "This phone's clock is ${Math.abs(store.skewMs()) / 60_000} min off the board's. Alarms ring by the phone's clock."
            }, lp().withTop(8f))
        }
        if (store.isOffline()) {
            val retry = Ui.block(this, "Try again", R.color.bg, R.color.text, 40f, 12f, 14f).apply {
                background = Ui.rounded(Ui.color(context, R.color.bg), 12f, context, Ui.color(context, R.color.line))
                setPadding(Ui.dp(context, 16f), 0, Ui.dp(context, 16f), 0)
                setOnClickListener { sync() }
            }
            block.addView(retry, LinearLayout.LayoutParams(-2, -2).apply { topMargin = Ui.dp(this@MainActivity, 12f) })
        }
        return block.underlined()
    }

    private fun group(group: HomeModel.Group): View {
        val block = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, Ui.dp(context, 20f), 0, 0) }
        block.addView(Ui.text(this, 15f, Ui.semibold(this), R.color.text).apply { text = group.label })
        group.alarms.forEachIndexed { i, alarm ->
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, Ui.dp(context, 12f), 0, Ui.dp(context, 12f)) }
            row.addView(Ui.text(this, 17f, Ui.mono(this), R.color.text).apply { text = Clock.hhmm(alarm.atMs) }, LinearLayout.LayoutParams(Ui.dp(this, 64f), -2))
            row.addView(Ui.text(this, 16f, Ui.sans(this), R.color.text, 22f).apply { text = alarm.title }, LinearLayout.LayoutParams(0, -2, 1f))
            block.addView(if (i < group.alarms.size - 1) row.underlined() else row)
        }
        return block
    }

    private fun footer(): View {
        val block = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, Ui.dp(context, 16f), 0, 0) }
        block.addView(divider())
        val host = store.url()?.let { runCatching { URI(it).host }.getOrNull() } ?: "?"
        block.addView(Ui.text(this, 13f, Ui.sans(this), R.color.text_3, 20f).apply { text = "Paired with $host" }, lp().withTop(16f))
        block.addView(Ui.text(this, 12f, Ui.mono(this), R.color.text_3, 20f).apply {
            text = "${Build.MODEL} · Android ${Build.VERSION.RELEASE} · v${packageManager.getPackageInfo(packageName, 0).versionName}"
        })
        store.lastOutcome()?.let { (at, what) ->
            block.addView(Ui.text(this, 12f, Ui.mono(this), R.color.text_3, 20f).apply {
                text = "Last sync ${java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.getDefault()).format(java.util.Date(at))} · $what"
            })
        }
        block.addView(Ui.text(this, 12f, Ui.mono(this), R.color.text_3, 20f).apply {
            text = if (store.isFcmTokenSent()) "FCM · on the board" else "FCM · ${store.fcmProblem() ?: "not sent yet"}"
        })
        val links = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        links.addView(link("Permissions") { startActivity(Intent(this, SetupActivity::class.java)) })
        links.addView(link("Change board") { store.setNotPaired(); render() }, LinearLayout.LayoutParams(-2, -2).apply { marginStart = Ui.dp(this@MainActivity, 24f) })
        block.addView(links, lp().withTop(4f))
        return block.withMargin(top = 12f)
    }

    // --- pairing --------------------------------------------------------------------------------

    private fun pairForm(): View {
        val block = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, Ui.dp(context, 28f), 0, 0) }
        block.addView(Ui.text(this, 28f, Ui.semibold(this), R.color.text, 34f).apply { text = "Pair with your board" })
        block.addView(Ui.text(this, 15f, Ui.sans(this), R.color.text_2, 22f).apply {
            text = "Type the address of the host that keeps the board, as the board's phone sheet shows it. Tailscale must be on."
        }, lp().withTop(12f))
        val field = EditText(this).apply {
            hint = "https://host.tail0000.ts.net"
            setText(store.url() ?: "")
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            imeOptions = EditorInfo.IME_ACTION_GO
            typeface = Ui.mono(context)
            textSize = 15f
            setTextColor(Ui.color(context, R.color.text))
            setHintTextColor(Ui.color(context, R.color.text_3))
            background = Ui.rounded(Ui.color(context, R.color.surface), 14f, context, Ui.color(context, R.color.line))
            setPadding(Ui.dp(context, 14f), Ui.dp(context, 14f), Ui.dp(context, 14f), Ui.dp(context, 14f))
        }
        block.addView(field, lp().withTop(20f))
        pairError?.let { block.addView(Ui.text(this, 14f, Ui.sans(this), R.color.ask, 20f).apply { text = it }, lp().withTop(8f)) }
        val button = Ui.block(this, "Pair this phone", R.color.accent, R.color.on_accent, 52f, 16f, 16f)
        button.setOnClickListener { pair(field.text.toString()) }
        field.setOnEditorActionListener { _, _, _ -> pair(field.text.toString()); true }
        block.addView(button, lp().withTop(16f))
        return block
    }

    private fun pair(raw: String) {
        val url = Wire.validateUrl(raw)
        if (url == null) {
            pairError = "That is not an https address with nothing after the host."
            render()
            return
        }
        io.execute {
            val error = try {
                val http = Sync.pair(this, url)
                if (http.status == 200) null else "The board answered ${http.status}. Is this the host that keeps it?"
            } catch (_: IOException) {
                "Can't reach that address. Is Tailscale on, and is the address right?"
            }
            if (error == null) {
                store.setUrl(url)
                Sync.run(this)
            }
            runOnUiThread {
                pairError = error
                if (error == null && Permissions.missing(this).isNotEmpty()) startActivity(Intent(this, SetupActivity::class.java))
                render()
            }
        }
    }

    // --- small builders -------------------------------------------------------------------------

    private fun lp() = LinearLayout.LayoutParams(-1, -2)

    private fun LinearLayout.LayoutParams.withTop(dp: Float) = apply { topMargin = Ui.dp(this@MainActivity, dp) }

    private fun View.withMargin(top: Float = 0f, bottom: Float = 0f): View {
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = Ui.dp(this@MainActivity, top); bottomMargin = Ui.dp(this@MainActivity, bottom) }
        return this
    }

    private fun divider(): View = View(this).apply {
        setBackgroundColor(Ui.color(context, R.color.line))
        layoutParams = LinearLayout.LayoutParams(-1, Ui.dp(context, 1f))
    }

    /** A block with the hairline of the mockup under it. */
    private fun View.underlined(): View {
        val wrap = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL }
        wrap.addView(this, LinearLayout.LayoutParams(-1, -2))
        wrap.addView(divider())
        return wrap
    }

    private fun link(label: String, onClick: () -> Unit): TextView = Ui.text(this, 15f, Ui.semibold(this), R.color.accent_text).apply {
        text = label
        minHeight = Ui.dp(context, 44f)
        gravity = Gravity.CENTER_VERTICAL
        setOnClickListener { onClick() }
    }
}
