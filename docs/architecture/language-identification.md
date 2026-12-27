# Local language identification

Phase 5, Step 41

## Purpose

Provide a versioned request/result boundary for identifying the spoken language before transcription. Language identification is especially important when the user chooses automatic language selection, while manual language selection must always take precedence.

## Request and result

The request pins a local audio artifact and language-model ID/version, optional allowed-language list, minimum confidence, and minimum speech duration. Result validation checks matching job/request/audio/model identities, normalized BCP-47-style tags, confidence range, supported status, allowed languages, local-only execution, and no real-time playback requirement.

Statuses are `identified`, `uncertain`, `no_speech`, `unsupported_language`, and `failed`. A low-confidence or too-short sample cannot be accepted as a confirmed language result.

## Transcription language choice

Manual override has highest priority, followed by an explicit user language selection, followed by a sufficiently confident local detection result. If automatic detection is uncertain, the helper returns `auto` and requests confirmation rather than silently choosing a language. A user must be able to correct the detected language before a long transcription begins.

## Runtime boundary

This module defines contracts, normalization, validation, and precedence only. It does not include a language-identification model or runtime. A future local adapter must identify the supported languages, confidence calibration, minimum audio duration, and model resource requirements. Never treat confidence scores from different models as directly comparable without calibration.

## Privacy and limitations

Audio stays in local artifact storage; network access and real-time playback are prohibited. Short, noisy, mixed-language, accented, or code-switched speech may be uncertain. A single clip may contain multiple languages; this first contract returns one primary language and does not perform segment-level language switching or translation.
