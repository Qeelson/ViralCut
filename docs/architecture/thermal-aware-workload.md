# ViralCut thermal-aware workload adjustments

Phase 12, Step 119

`assets/js/thermal-workload-policy.js` defines a shared thermal policy and `render-resource-policy.js` applies it during render admission and checkpoint re-evaluation.

- Nominal: retain the selected mode within existing memory, battery, and storage limits.
- Fair: cap heavy-task concurrency and batch size.
- Serious: throttle before the next work unit, reduce analysis resolution/batch size, and checkpoint.
- Critical: pause at the next safe boundary.
- Unknown or unsupported telemetry: remain conservative and never increase workload based on an assumption that the device is cool.

Thermal observations are only trusted when the native host explicitly sets `thermalTelemetrySupported`. The policy never changes encoder settings mid-session; changes apply before a subsequent work unit or encoder creation. Native Android/desktop adapters must sample platform APIs and enforce the policy. Browser-only environments generally cannot provide reliable device thermal telemetry.

No device stress test, thermal measurement, or Pixel 6 Pro result is claimed.
