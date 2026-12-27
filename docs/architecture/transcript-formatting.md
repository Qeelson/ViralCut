# Local transcript punctuation and formatting

Phase 5, Step 43

## Purpose

Turn raw speech-recognition text into a readable transcript by restoring punctuation, capitalization, and optional paragraph breaks. Formatting is a separate reversible layer. The original recognizer output must remain available unchanged.

## Request and result

The request pins the transcript reference, language, formatter model ID/version, and selected operations. Supported operations are punctuation, capitalization, and paragraph formatting. Results must match the request identity, retain the exact raw transcript, provide formatted text, and preserve ordered source-time word timestamps when requested.

## Accuracy safeguards

Formatting must not silently paraphrase, summarize, translate, remove words, or invent dialogue. Punctuation and capitalization can be uncertain, especially with names, abbreviations, code-switching, and expressive speech. Keep raw text accessible and allow users to revert or edit the formatted version. This contract does not claim semantic equivalence merely because punctuation changed; a later evaluation set must test word preservation and formatting quality.

## Runtime and privacy

This module defines request/result validation and a reversible view model. It does not include or bundle a punctuation-restoration model. A future adapter must run locally, use the declared language, retain word-level source timestamps, and avoid network access or real-time playback. Formatting does not modify source audio or recognition output.
