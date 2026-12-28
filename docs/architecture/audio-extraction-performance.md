# ViralCut audio extraction performance policy

Phase 12, Step 112

## Goal

Reduce peak memory, allocation churn, and unnecessary decoder work during local audio extraction, especially for long recordings and memory-constrained phones.

## Implemented policy

- Every new audio pipeline plan includes a bounded execution policy.
- A reusable Float32 decode workspace is sized from the source sample rate, channel count, and memory budget.
- PCM is processed in blocks rather than accumulated for the full source duration.
- Packet queue memory is capped, decoder queue depth is two, and concurrent decoder count is one.
- Output writes are incremental, with periodic flush guidance for adapters.
- Capability validation rejects a malformed policy before extraction starts.
- The source master remains separate from the speech derivative. This optimization does not change sample values, apply gain, or discard source channels.

## Adapter obligations

Native adapters must allocate the workspace once per job, reuse it across blocks, respect packet and decoder queue bounds, write artifacts incrementally, and release codec/workspace resources on completion, cancellation, and error. Adapters may lower block sizes when runtime memory pressure requires it. They must not exceed the supplied budget to chase throughput.

## Memory model

The policy reports a conservative working-set estimate consisting of one Float32 PCM block, a bounded compressed-packet queue, and a fixed decoder overhead allowance. Actual codec libraries may allocate additional internal memory, so this estimate is a scheduling limit, not a guarantee of process RSS. The host should pass a realistic budget based on device class and current memory pressure.

## Not claimed

This commit does not implement a native audio decoder, resampler, WAV/FLAC writer, hardware acceleration, or real-device benchmark. Existing Android and desktop media adapters must consume this policy in their extraction loops before runtime performance gains can be measured.

## Acceptance

- Plans include a valid memory-bounded extraction policy.
- Policy bounds decoder concurrency, queue depth, PCM block size, and full-duration buffering.
- Capability validation fails if the policy is invalid.
- Existing audio master/speech output and timestamp-preservation contracts remain unchanged.
