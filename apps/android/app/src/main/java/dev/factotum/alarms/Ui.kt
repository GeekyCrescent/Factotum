package dev.factotum.alarms

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.animation.PathInterpolator
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.content.res.ResourcesCompat

/**
 * The design system of the approved mockup (factotum-alertas v2), in Views: Grafito colours from
 * resources (light and night), Geist and Geist Mono, the 4 px scale, and the motion tokens.
 */
object Ui {
    /** `--ease-expo` of the mockup. */
    val EASE_EXPO = PathInterpolator(0.16f, 1f, 0.3f, 1f)
    /** `--ease-out`. */
    val EASE_OUT = PathInterpolator(0.23f, 1f, 0.32f, 1f)
    const val DUR_PRESS = 140L
    const val DUR_STATE = 220L
    const val RING_PERIOD_MS = 1_600L

    fun dp(ctx: Context, value: Float): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, ctx.resources.displayMetrics).toInt()

    fun color(ctx: Context, id: Int): Int = ContextCompat.getColor(ctx, id)

    fun sans(ctx: Context): Typeface = ResourcesCompat.getFont(ctx, R.font.geist_regular) ?: Typeface.DEFAULT
    fun semibold(ctx: Context): Typeface = ResourcesCompat.getFont(ctx, R.font.geist_semibold) ?: Typeface.DEFAULT_BOLD
    fun mono(ctx: Context): Typeface = ResourcesCompat.getFont(ctx, R.font.geist_mono_medium) ?: Typeface.MONOSPACE

    /** «Reduce motion»: Android's animator scale at 0. Everything becomes a fade, or nothing. */
    fun motionOn(): Boolean = ValueAnimator.areAnimatorsEnabled()

    fun rounded(fill: Int, radiusDp: Float, ctx: Context, stroke: Int? = null): GradientDrawable = GradientDrawable().apply {
        setColor(fill)
        cornerRadius = dp(ctx, radiusDp).toFloat()
        if (stroke != null) setStroke(dp(ctx, 1f), stroke)
    }

    fun text(ctx: Context, sizeSp: Float, face: Typeface, colorId: Int, lineSp: Float? = null): TextView = TextView(ctx).apply {
        textSize = sizeSp
        typeface = face
        setTextColor(color(ctx, colorId))
        includeFontPadding = false
        if (lineSp != null) setLineSpacing(0f, lineSp / sizeSp)
    }

    /** A button of the mockup: a rounded block, its label centred, the press feedback. */
    fun block(ctx: Context, label: CharSequence, fillId: Int, textId: Int, heightDp: Float, radiusDp: Float, sizeSp: Float = 18f): TextView =
        text(ctx, sizeSp, semibold(ctx), textId).apply {
            text = label
            gravity = Gravity.CENTER
            background = rounded(color(ctx, fillId), radiusDp, ctx)
            minHeight = dp(ctx, heightDp)
            isClickable = true
            isFocusable = true
            pressable(this)
        }

    /** The thumb knows it touched before anything happens: scale 0.96 in 140 ms (`--dur-press`). */
    @SuppressLint("ClickableViewAccessibility")
    fun pressable(view: View) {
        view.setOnTouchListener { v, event ->
            if (!motionOn()) return@setOnTouchListener false
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> v.animate().scaleX(0.96f).scaleY(0.96f).setDuration(DUR_PRESS).setInterpolator(EASE_OUT).start()
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> v.animate().scaleX(1f).scaleY(1f).setDuration(DUR_PRESS).setInterpolator(EASE_OUT).start()
            }
            false
        }
    }

    /** Two lines in one label: the second smaller, in Geist Mono, in `text_2` (the snooze's «until 15:05»). */
    fun twoLines(ctx: Context, main: String, sub: String): CharSequence {
        val text = android.text.SpannableString("$main\n$sub")
        val start = main.length + 1
        val flags = android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
        text.setSpan(android.text.style.RelativeSizeSpan(12f / 18f), start, text.length, flags)
        text.setSpan(android.text.style.TypefaceSpan(mono(ctx)), start, text.length, flags)
        text.setSpan(android.text.style.ForegroundColorSpan(color(ctx, R.color.text_2)), start, text.length, flags)
        return text
    }

    /** A block that arrives: rises 14 dp and fades in, or only fades with reduced motion. */
    fun rise(view: View, delayMs: Long = 0L, durationMs: Long = 420L) {
        view.alpha = 0f
        view.translationY = if (motionOn()) dp(view.context, 14f).toFloat() else 0f
        view.animate().alpha(1f).translationY(0f).setStartDelay(delayMs).setDuration(durationMs).setInterpolator(EASE_EXPO).start()
    }
}
