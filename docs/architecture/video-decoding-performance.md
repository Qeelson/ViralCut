# ViralCut video decoding performance policy

Phase 12, Step 113

## Goal

Reduce peak memory and unnecessary frame work during indexing and sparse frame extraction, especially on phones with limited RAM or decoder resources.

## Implemented policy

- Video index plans now include a bounded decode policy.
- Frame extraction requests also include a policy sized for their requested output dimensions.
- The policy caps concurrent decoders at one, decoder queue depth at two, and retained decoded frames at two.
- It prefers hardware decoding when supported and permits a software fallback when the native adapter reports that hardware decoding is unavailable.
- It requests decode from a preceding random-access point only until the target timestamp, then discards intermediate frames.
- Frame buffers are reused and scaled to fit a declared memory budget.
- Capability validation for video indexing rejects invalid policy budgets.

## Native adapter obligations

Adapters must honor the supplied dimensions and memory limits, release decoder surfaces and buffers on every exit path, use presentation timestamps rather than average-FPS estimates, and avoid retaining decoded frames after their requested use. Hardware selection must be based on actual codec/device support, not a device-brand assumption. Software fallback must remain within the same memory limits.

## Not claimed

This policy does not implement a native decoder, prove hardware acceleration is active, or measure decode throughput. Native Android and desktop adapters must consume the policy and be benchmarked with real variable-frame-rate and high-resolution media before performance gains can be claimed.

## Acceptance

- Index and frame requests carry a valid decode policy.
- Decoder concurrency, queue depth, and retained frames are bounded.
- Decoding is limited to requested timestamps and does not require decoding the full source.
- Output frame buffers are sized against a declared memory budget.
- Source timestamps and original source files remain unchanged.
