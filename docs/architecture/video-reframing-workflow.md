# Video analysis and reframing workflow

Phase 7, Step 65.

## Purpose

Compose the Phase 7 analysis artifacts into reviewable reframing plans for every requested output aspect ratio. This is the orchestration boundary between analysis and the later rendering phase.

## API

`runVideoReframingWorkflow(...)` accepts the already-produced and validated scene, camera-motion, subject-detection, and subject-tracking requests/results; one crop geometry request; and one composition-guide request for each requested crop preset.

The workflow:
1. Validates all stage results and shared job/source identity.
2. Checks the dependency links between sampled frames, scene analysis, camera motion, detection, and tracking.
3. Plans a smoothed subject-aware crop path for each requested preset.
4. Builds composition safe-zone guides for each preset.
5. Maps detected subject boxes through the crop path for editor overlays and review.
6. Reports uncertain camera motion, missing subjects, and subjects partially outside the crop.

`validateVideoReframingWorkflowResult(...)` checks the final planning artifact and its review-only guarantees.

## Camera-motion policy

Camera-motion estimates are validated and used to add review warnings when estimates are uncertain, unstable, or incomplete. This initial workflow does not apply camera-motion compensation to subject tracking or crop coordinates. It avoids amplifying unreliable motion estimates into aggressive reframing.

## Output

The result contains stage statuses, per-preset crop keyframes, composition guides, mapped subject regions, and warnings. A valid result has status `review_required`, not ready-to-export. The editor must show the crop path and overlays for human review.

## Constraints

- Consumes supplied local artifacts only; does not decode media, run detectors, download models, or call a network service.
- Does not modify source media or render pixels.
- Does not generate captions or choose text styles.
- Does not guarantee subject containment, platform UI coverage, or visual quality.
- Does not authorize automatic export. Phase 8 rendering must consume an approved plan and produce a preview before final export.

## File

`assets/js/video-reframing-workflow.js`
