# Local AI highlight detection foundation

Phase 6, Step 46

## Purpose

Define how ViralCut turns transcript, scene, motion, and optional audio-analysis evidence into candidate highlight windows. This is a candidate-discovery layer, not final clip selection or video rendering.

## Inputs

The request binds a job to its durable transcript artifact, scene manifest, motion manifest, and optional audio-analysis artifact. It records source duration, requested clip count, permitted clip-duration range, context padding, candidate cap, and language. All references must point to local artifacts from the same source/job in later integration checks.

## Evidence-based scoring

The initial normalized evidence dimensions are speech emphasis, semantic relevance, audio energy, visual activity, scene transitions, and speaker interaction. The scoring helper combines supplied values with explicit weights and returns the component evidence and weights alongside the aggregate score. The default weights are starting configuration only; they are not empirically validated and must be calibrated against reviewed videos.

A high visual-motion or loudness score alone is not proof of a meaningful moment. Transcript meaning and conversational context matter, while scene changes and activity are supporting signals. Candidate scores must remain explainable through references to the evidence that produced them.

## Candidate constraints

Candidates require unique IDs, source-relative start/end timestamps, a normalized score, and evidence references. They must stay within the source duration and requested clip-length range. Ranking is deterministic for equal scores, using earlier source time as the tie-breaker.

The requested clip count is a target, not a quota. If too few candidates meet quality requirements, ViralCut must return fewer candidates with an explanation rather than fill the list with weak moments.

## Runtime boundary

This module defines request creation, normalized evidence scoring, candidate validation, and ranking only. It does not perform semantic inference, detect highlights from raw media, or bundle a model. A future local AI adapter must consume verified transcript/scene/motion/audio artifacts, operate without network access or real-time playback, and provide traceable evidence for every candidate.
