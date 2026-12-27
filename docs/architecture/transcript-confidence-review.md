# Transcript confidence and review queue

Phase 5, Step 44

## Purpose

Expose word-level recognition confidence so users can review uncertain words instead of treating every generated transcript as equally reliable. Confidence is an advisory signal, not proof that a word is correct.

## Contract

The request pins a transcript reference and confidence model ID/version with configurable low-confidence and review thresholds. Results must map one score to each transcript word in the same order and preserve the exact word text. Each score is normalized from 0 to 1 and declares whether it came from a model, heuristic, or is unavailable.

The review queue marks low-confidence words as high priority, intermediate scores for ordinary review, and high scores as having no confidence-based review flag. Thresholds are configurable and should be calibrated separately for each model, language, and recording condition.

## Safety and editing behavior

This layer never deletes, rewrites, or silently corrects words. Users must be able to listen to the relevant source segment and edit the transcript themselves. A high score does not guarantee correctness; a low score does not prove an error. If the runtime cannot provide calibrated confidence, it must report that confidence is unavailable rather than fabricate a number.

## Runtime and privacy

This module defines request/result validation and review-queue generation only. It does not bundle a confidence model or infer calibrated scores from audio. A future local adapter must use the exact transcript word alignment, run locally, avoid network access and real-time playback, and leave transcript content unchanged.
