package com.viralcut.whisper

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import java.util.concurrent.Executor

/**
 * Conservative, advisory resource policy for long-running local Android renders.
 *
 * The render host must query this at startup and safe work-unit boundaries, then
 * apply any quality/throughput changes to the NEXT unit. This class never mutates
 * an active MediaCodec session, acquires a wake lock, or silently starts/stops work.
 */
class AndroidRenderResourceMonitor(
    context: Context,
    private val lowBatteryPercent: Int = 15,
    private val criticalBatteryPercent: Int = 5,
    private val onPolicyChanged: ((Snapshot) -> Unit)? = null
) {
    enum class Action {
        CONTINUE,
        REDUCE_THROUGHPUT,
        PAUSE_AT_SAFE_BOUNDARY
    }

    enum class ThermalLevel {
        UNKNOWN, NONE, LIGHT, MODERATE, SEVERE, CRITICAL, EMERGENCY, SHUTDOWN
    }

    data class Snapshot(
        val action: Action,
        val thermalLevel: ThermalLevel,
        val batteryPercent: Int?,
        val isCharging: Boolean?,
        val isPowerSaveMode: Boolean,
        val reason: String,
        val sampledAtMs: Long
    )

    private val appContext = context.applicationContext
    private val powerManager =
        appContext.getSystemService(Context.POWER_SERVICE) as PowerManager
    @Volatile private var listenerRegistered = false
    private var thermalListener: PowerManager.OnThermalStatusChangedListener? = null

    init {
        require(criticalBatteryPercent in 0..100)
        require(lowBatteryPercent in 0..100)
        require(criticalBatteryPercent <= lowBatteryPercent)
    }

    /** Read current thermal, battery and power-saver signals. Safe to call at job/unit boundaries. */
    fun snapshot(): Snapshot {
        val thermal = readThermalLevel()
        val battery = readBattery()
        val powerSave = powerManager.isPowerSaveMode

        val criticalThermal = thermal in setOf(
            ThermalLevel.CRITICAL, ThermalLevel.EMERGENCY, ThermalLevel.SHUTDOWN
        )
        val severeThermal = thermal == ThermalLevel.SEVERE
        val moderateThermal = thermal == ThermalLevel.MODERATE
        val criticalBattery = battery.percent != null &&
            battery.percent <= criticalBatteryPercent && battery.charging == false
        val lowBattery = battery.percent != null &&
            battery.percent <= lowBatteryPercent && battery.charging == false

        val action: Action
        val reason: String
        when {
            criticalThermal -> {
                action = Action.PAUSE_AT_SAFE_BOUNDARY
                reason = "Device thermal status is critical; stop at the next safe render boundary."
            }
            criticalBattery -> {
                action = Action.PAUSE_AT_SAFE_BOUNDARY
                reason = "Battery is critically low while not charging; pause at the next safe boundary."
            }
            severeThermal -> {
                action = Action.PAUSE_AT_SAFE_BOUNDARY
                reason = "Device is severely hot; pause at the next safe render boundary."
            }
            moderateThermal -> {
                action = Action.REDUCE_THROUGHPUT
                reason = "Device is warm; reduce work on the next render unit."
            }
            lowBattery -> {
                action = Action.REDUCE_THROUGHPUT
                reason = "Battery is low while not charging; reduce work on the next render unit."
            }
            powerSave -> {
                action = Action.REDUCE_THROUGHPUT
                reason = "Battery Saver is enabled; use a reduced render resource budget."
            }
            else -> {
                action = Action.CONTINUE
                reason = "Current device resource signals allow normal render budgeting."
            }
        }

        return Snapshot(
            action = action,
            thermalLevel = thermal,
            batteryPercent = battery.percent,
            isCharging = battery.charging,
            isPowerSaveMode = powerSave,
            reason = reason,
            sampledAtMs = System.currentTimeMillis()
        )
    }

    /**
     * Register thermal change notifications on the supplied executor.
     * The callback is advisory; the worker must still pause only at a safe boundary.
     * Returns false on Android versions without public thermal status callbacks.
     */
    fun startMonitoring(executor: Executor): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || listenerRegistered) return listenerRegistered
        val listener = PowerManager.OnThermalStatusChangedListener {
            onPolicyChanged?.invoke(snapshot())
        }
        return try {
            powerManager.addThermalStatusListener(executor, listener)
            thermalListener = listener
            listenerRegistered = true
            true
        } catch (_: RuntimeException) {
            false
        }
    }

    fun stopMonitoring() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            thermalListener?.let { listener ->
                try {
                    powerManager.removeThermalStatusListener(listener)
                } catch (_: RuntimeException) {
                    // Monitoring is best-effort; the next boundary poll remains authoritative.
                }
            }
        }
        thermalListener = null
        listenerRegistered = false
    }

    private data class BatteryState(val percent: Int?, val charging: Boolean?)

    @Suppress("DEPRECATION")
    private fun readBattery(): BatteryState {
        val intent = appContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            ?: return BatteryState(null, null)
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
        val percent = if (level >= 0 && scale > 0) ((level * 100f) / scale).toInt().coerceIn(0, 100) else null
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val charging = when (status) {
            BatteryManager.BATTERY_STATUS_CHARGING,
            BatteryManager.BATTERY_STATUS_FULL -> true
            BatteryManager.BATTERY_STATUS_DISCHARGING,
            BatteryManager.BATTERY_STATUS_NOT_CHARGING -> false
            else -> null
        }
        return BatteryState(percent, charging)
    }

    private fun readThermalLevel(): ThermalLevel {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return ThermalLevel.UNKNOWN
        return when (powerManager.currentThermalStatus) {
            PowerManager.THERMAL_STATUS_NONE -> ThermalLevel.NONE
            PowerManager.THERMAL_STATUS_LIGHT -> ThermalLevel.LIGHT
            PowerManager.THERMAL_STATUS_MODERATE -> ThermalLevel.MODERATE
            PowerManager.THERMAL_STATUS_SEVERE -> ThermalLevel.SEVERE
            PowerManager.THERMAL_STATUS_CRITICAL -> ThermalLevel.CRITICAL
            PowerManager.THERMAL_STATUS_EMERGENCY -> ThermalLevel.EMERGENCY
            PowerManager.THERMAL_STATUS_SHUTDOWN -> ThermalLevel.SHUTDOWN
            else -> ThermalLevel.UNKNOWN
        }
    }
}
