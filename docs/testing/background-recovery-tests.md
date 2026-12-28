# Cross-platform background processing and recovery tests

Phase 13, Step 136

## Automated lifecycle tests

Run the shared JavaScript contract tests with Node.js:

```bash
node --experimental-default-type=module scripts/testing/background-lifecycle-tests.mjs
```

The tests exercise the actual shared background-processing contract. They cover valid job creation, guarded start/resume, rejection of resume without source revalidation, safe checkpoint requirements before pause acknowledgement, interruption to recovery-required, return to paused, verified-output requirements before completion, and browser screen-off limitations.

CI runs these contract tests on its Ubuntu, Windows, and macOS matrix. A separate Python validator checks that test scenarios, contract guards, and platform coverage remain declared.

## Device and host recovery matrix

On Android, test foreground-service notification visibility, screen lock, activity recreation, process death, reboot, low memory, battery saver, thermal pause, storage pressure, and recovery from the last durable checkpoint. Explicitly distinguish ordinary process death from user force-stop: Android force-stop prevents automatic restart until the user launches the app again. Do not promise recovery after force-stop or device shutdown without a fresh user launch.

On Windows, macOS, and Linux, test minimize, app close, worker termination, OS sleep/wake, disk-full, permission loss, and restart. Confirm durable checkpoint writes, source fingerprint revalidation, output integrity, duplicate-job prevention, and cleanup of abandoned temporary files. Native host integration remains required for real desktop process recovery.

In browsers, test tab suspension/discard and reload only as best-effort recovery. Browser background execution cannot guarantee screen-off work or continued execution after the browser suspends or terminates the page.

## Evidence and limits

Record platform-matrix ID, device/OS build, app/host version, job ID, source fingerprint, checkpoint ID/hash, interruption trigger, recovery outcome, output verification, and resource state. Never treat the shared JavaScript state-machine tests as proof of Android, desktop, or browser background execution. They validate lifecycle rules only; platform worker, durable storage, OS lifecycle, and physical-device tests are separate release gates.
