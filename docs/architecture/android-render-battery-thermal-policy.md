# Android render battery and thermal policy

Phase 9, Step 83.

## Added

`AndroidRenderResourceMonitor` samples Android's public device thermal status (API 29+), battery level/charging state and Battery Saver state. It returns an advisory snapshot with one of three actions:

- `CONTINUE`: retain the normal resource budget.
- `REDUCE_THROUGHPUT`: lower the budget for the next safe work unit.
- `PAUSE_AT_SAFE_BOUNDARY`: request cooperative pause after the active unit has safely completed or unwound.

Default battery thresholds are 15% for reduced throughput and 5% for a pause, only while the device is not charging. Thermal MODERATE reduces throughput; SEVERE and above request a safe-boundary pause. Battery Saver also reduces throughput. Unknown battery/thermal readings do not trigger a false low-resource decision.

The host can register a thermal listener on its worker executor. It should still poll `snapshot()` at job start and before each resumable work unit because listener delivery is best-effort and battery/power-saver changes are not covered by the thermal listener.

## Integration contract

The monitor is advisory and deliberately does not:
- change encoder settings during an active MediaCodec session;
- acquire a wake lock or prevent Android from managing the device;
- automatically cancel or restart a job;
- treat screen-off as a reason to pause;
- claim a render was throttled or paused without host integration.

The render host should map REDUCE_THROUGHPUT to a conservative profile for the NEXT unit (for example, fewer concurrent analysis tasks or a lower resolution/bitrate preset selected before encoder creation). PAUSE_AT_SAFE_BOUNDARY should signal the renderer and use the Step 82 coordinator to persist the last completed unit before changing the job to paused. The foreground service should keep its notification visible while work is active.

## Limits

This policy class is not yet wired into the foreground service, queue or concrete renderer. Device thermal reporting varies by hardware and Android version. No thermal stress test, battery-drain test, Android build or Pixel 6 Pro device test is claimed.
