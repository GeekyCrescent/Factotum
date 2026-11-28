package dev.factotum.alarms

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.view.Gravity
import android.view.View
import android.view.animation.AlphaAnimation
import android.view.animation.AnimationSet
import android.view.animation.TranslateAnimation
import android.widget.LinearLayout
import android.widget.TextSwitcher
import android.widget.TextView

/**
 * Sound you can see from across the room (mockup v2, «Ondas»): three thin rings leave the clock on
 * the vibration's beat. Strokes, not discs, so the digits keep their contrast. With reduced motion,
 * one still ring.
 */
class WavesView(ctx: Context) : View(ctx) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = Ui.dp(ctx, 1.5f).toFloat()
        color = Ui.color(ctx, R.color.accent)
    }
    private var phase = 0f
    private val animator = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = Ui.RING_PERIOD_MS * 3 / 2
        repeatCount = ValueAnimator.INFINITE
        addUpdateListener {
            phase = it.animatedValue as Float
            invalidate()
        }
    }

    fun start() {
        alpha = 1f
        if (Ui.motionOn()) animator.start() else invalidate()
    }

    /** The waves fade out as a group (260 ms); the loop stops once they are gone. */
    fun quiet() {
        animate().alpha(0f).setDuration(260).setInterpolator(Ui.EASE_OUT).withEndAction { animator.cancel() }.start()
    }

    override fun onDetachedFromWindow() {
        animator.cancel()
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        val base = minOf(width, height) / 2f - paint.strokeWidth
        val cx = width / 2f
        val cy = height / 2f
        if (!Ui.motionOn()) {
            paint.alpha = (0.35f * 255).toInt()
            canvas.drawCircle(cx, cy, base * 0.92f, paint)
            return
        }
        for (i in 0 until WAVES) {
            val t = (phase + i.toFloat() / WAVES) % 1f
            val eased = Ui.EASE_EXPO.getInterpolation(t)
            paint.alpha = ((1f - t) * 0.6f * 255).toInt()
            canvas.drawCircle(cx, cy, base * (0.94f + 0.38f * eased), paint)
        }
    }

    private companion object {
        const val WAVES = 3
    }
}

/** Complete: one ring in `ok` closes around the time from the top, in 640 ms, and stays. */
class DoneRingView(ctx: Context) : View(ctx) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = Ui.dp(ctx, 3f).toFloat()
        strokeCap = Paint.Cap.ROUND
        color = Ui.color(ctx, R.color.ok)
    }
    private val box = RectF()
    private var sweep = 0f

    fun close() {
        if (!Ui.motionOn()) {
            sweep = 360f
            invalidate()
            return
        }
        ValueAnimator.ofFloat(0f, 360f).apply {
            duration = 640
            interpolator = Ui.EASE_EXPO
            addUpdateListener {
                sweep = it.animatedValue as Float
                invalidate()
            }
        }.start()
    }

    override fun onDraw(canvas: Canvas) {
        if (sweep == 0f) return
        val inset = paint.strokeWidth
        val size = minOf(width, height).toFloat()
        val left = (width - size) / 2f + inset
        val top = (height - size) / 2f + inset
        box.set(left, top, left + size - 2 * inset, top + size - 2 * inset)
        canvas.drawArc(box, -90f, sweep, false, paint)
    }
}

/**
 * The time, with the digits that change rolling up (mockup v2): a `TextSwitcher` per character. Only
 * the characters that differ move, so 15:00 → 15:10 rolls one.
 */
class RollingClock(ctx: Context, private val sizeSp: Float) : LinearLayout(ctx) {
    private val switchers = mutableListOf<TextSwitcher>()
    private var shown = ""

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER
        clipChildren = true
    }

    private fun digit(): TextSwitcher = TextSwitcher(context).apply {
        setFactory {
            Ui.text(context, sizeSp, Ui.mono(context), R.color.text).apply {
                letterSpacing = -0.045f
                gravity = Gravity.CENTER
            }
        }
        if (Ui.motionOn()) {
            inAnimation = slide(fromYDelta = 1f, toYDelta = 0f, fromAlpha = 0f, toAlpha = 1f)
            outAnimation = slide(fromYDelta = 0f, toYDelta = -1f, fromAlpha = 1f, toAlpha = 0f)
        }
    }

    private fun slide(fromYDelta: Float, toYDelta: Float, fromAlpha: Float, toAlpha: Float) = AnimationSet(true).apply {
        addAnimation(TranslateAnimation(TranslateAnimation.RELATIVE_TO_SELF, 0f, TranslateAnimation.RELATIVE_TO_SELF, 0f, TranslateAnimation.RELATIVE_TO_SELF, fromYDelta, TranslateAnimation.RELATIVE_TO_SELF, toYDelta))
        addAnimation(AlphaAnimation(fromAlpha, toAlpha))
        duration = 320
        interpolator = Ui.EASE_EXPO
    }

    fun setTime(text: String, animate: Boolean) {
        while (switchers.size < text.length) switchers.add(digit().also { addView(it) })
        text.forEachIndexed { i, char ->
            val value = char.toString()
            val changed = shown.getOrNull(i) != char
            if (!changed) return@forEachIndexed
            if (animate && shown.isNotEmpty()) switchers[i].setText(value) else switchers[i].setCurrentText(value)
        }
        shown = text
        contentDescription = text
    }

    /** Dismissed: the time goes quiet. */
    fun dim() {
        switchers.forEach { s ->
            (0 until s.childCount).forEach { (s.getChildAt(it) as TextView).setTextColor(Ui.color(context, R.color.text_3)) }
        }
    }
}
