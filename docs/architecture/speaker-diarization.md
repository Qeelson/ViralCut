# Local speaker diarization

Phase 5, Step 42

## Purpose

Group speech regions by anonymous speaker label so transcripts and captions can distinguish voice turns. Diarization answers "which voice segment belongs with which other voice segment?" It does not answer who the speaker is.

## Request and result contract

Requests pin the local audio artifact, source timestamp manifest, diarization model ID/version, minimum segment duration, maximum speaker count, and whether overlapping speech is allowed. Results must preserve job/request and input identity, use unique speaker IDs, provide ordered source-time segments, and reference only declared speaker IDs. Unknown speaker assignment is represented by a null speaker ID.

Overlapping turns may be retained when enabled. If overlap is disabled, validation rejects intersecting segments. A no-speech result must contain no speakers or segments. The validator rejects any result claiming real-person or biometric identity.

## Transcript integration

`labelDiarizedTranscript` assigns a speaker label to a transcript segment only when the best overlapping speaker region covers at least half of that transcript segment. Otherwise it leaves the speaker unknown. This conservative rule avoids inventing attribution when diarization is uncertain. The confidence value is overlap-based, not a calibrated probability.

## Runtime and quality requirements

This module defines the contract, validation, and a timestamp-overlap helper. It does not bundle a diarization model or perform audio inference. A local runtime must be tested for speaker changes, short utterances, interruptions, overlapping speech, background voices, silence, music, and long recordings. Speaker labels are local to one job and must not be treated as persistent identities across videos.

Diarization errors can split one person into multiple labels or merge different speakers. Keep labels editable in the later transcript editor and allow "unknown speaker" rather than forcing an assignment.

## Privacy

Audio and derived speaker labels remain local. Do not generate voiceprints for identity matching, infer personal identity, or upload voice data. No network access or real-time playback is required by this contract.
