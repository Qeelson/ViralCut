# Local inference benchmarking and provider validation

Phase 5, Step 39

## Purpose

Measure actual inference performance for a pinned model and concrete local provider adapter. Hardware enumeration alone is not evidence that a provider is faster, stable, accurate, or suitable for a device.

## Benchmark procedure

`benchmarkInferenceProvider` accepts one to five short, locally stored benchmark chunks, a pinned model identity, an injected provider adapter, and explicit acceptance thresholds. It performs bounded warm-up runs followed by measured sequential runs. It records elapsed time, p50/p95 run latency, real-time factor, failures, and a threshold result. It reports progress and supports cancellation. The adapter session is released after success, failure, or cancellation.

The real-time factor is elapsed inference time divided by the total audio duration in the benchmark set. Values below 1.0 indicate faster-than-real-time processing for this measured workload; they do not guarantee long-video performance.

## Acceptance is not validation

A threshold pass is only benchmark evidence. The returned `providerValidated` is deliberately always `false`. A separate device-validation process must also verify:
- transcript correctness against a reviewed reference transcript, including language and timestamp tolerances;
- repeated-run stability and no crashes or memory exhaustion;
- sustained thermal and battery behavior on representative workloads;
- cancellation, cleanup, and recovery behavior;
- model/provider compatibility and memory headroom on the target device class.

Only after those independent checks may a platform capability report mark a provider validated. Do not write benchmark results into the capability report automatically.

## Privacy and limits

The benchmark receives references to local audio artifacts and does not upload audio, model weights, or transcripts. The module does not collect device identifiers, user content, temperature, or battery telemetry. Native platform adapters may add local thermal/resource checks, but must disclose unavailable measurements rather than invent them.

A short sample can be cache-friendly and unrepresentative. Benchmark multiple speech types, silence, languages, sample rates, and longer sustained sessions before selecting defaults. Compare providers using the same model version, quantization, audio, and device conditions.

## Current implementation boundary

This module is a benchmark harness, not a speech engine, dataset, or automatic hardware certification system. No provider is marked validated and no real hardware measurements have been performed by this commit.
