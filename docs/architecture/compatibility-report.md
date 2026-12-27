# ViralCut compatibility report

Phase 3, Step 25

## Purpose

Combine the environment and capability hints collected in Steps 18–24 into one local compatibility report. The report is a diagnostic summary, not a benchmark, media-file verdict, or permission to start a processing job.

## Report contents

- Operating system, device class, and runtime.
- Browser memory and logical-processor hints, clearly marked as estimates.
- WebGPU/WebGL availability and NPU state.
- Browser playback/decoding codec hints.
- Website-origin storage estimate, not device-wide free disk space.
- Background-processing status and whether a local media engine is connected and validated.
- Counts of available, limited, and unknown checks, with a plain-language explanation for each.

## Status rules

- available means only that a specific capability signal was detected.
- limited means a signal exists but is incomplete or cannot prove the required capability.
- unknown means the capability has not been established.
- The overall report remains not-ready until a real local media engine and native adapters are integrated and validated with actual media and bounded export tests.
- processingReady and workloadApproval remain false. The report cannot approve a workload.

## Required validation before processing

1. Inspect the selected file's real streams, codecs, dimensions, duration, and bitrate.
2. Validate local demuxing, decoding, encoding, and container support on each target platform.
3. Check live memory, storage, thermal, and runtime constraints before job admission.
4. Run a bounded test encode and verify the output file.
5. Test background execution, interruption, pause/resume, and recovery independently on each native platform.

## Privacy

The report is generated locally. It does not upload device details or video metadata.

## Acceptance checks

- Missing or failed detector results produce explicit unknown states, not exceptions or optimistic success.
- Browser hints are described as hints, not verified hardware specifications.
- Browser codec hints never establish actual file or export compatibility.
- Website quota is never presented as device-wide free space.
- Mobile-browser background processing is marked limited.
- The overall status is always not-ready at this stage; processing approval is always false.
