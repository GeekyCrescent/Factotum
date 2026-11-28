package dev.factotum.alarms

import android.app.Activity
import android.os.Bundle
import android.widget.TextView

/** The skeleton of C1. The real screen comes in C4, after the mockup is approved. */
class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(TextView(this).apply { text = "Factotum Alarms" })
    }
}
