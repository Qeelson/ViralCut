//! Shared caption placement model for ViralCut clients.
//!
//! Coordinates are normalized to the output frame (0.0..=1.0). Placement is
//! independent of rendering so Android and desktop adapters can consume the same data.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaptionAnchor { Top, Center, Bottom, Custom }

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaptionAlignment { Left, Center, Right }

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct NormalizedRect { pub x: f32, pub y: f32, pub width: f32, pub height: f32 }

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SafeMargins { pub top: f32, pub right: f32, pub bottom: f32, pub left: f32 }

#[derive(Debug, Clone, PartialEq)]
pub enum CaptionPlacementError {
    InvalidMargins,
    InvalidPlacement,
    OutsideSafeFrame,
    InvalidSubjectRegion,
    OverlapsProtectedSubject,
}

#[derive(Debug, Clone, PartialEq)]
pub struct CaptionPlacement {
    pub anchor: CaptionAnchor,
    pub alignment: CaptionAlignment,
    /// Normalized top-left position and size in the output frame.
    pub bounds: NormalizedRect,
    pub safe_margins: SafeMargins,
}

impl CaptionPlacement {
    pub fn preset(anchor: CaptionAnchor, alignment: CaptionAlignment, width: f32, height: f32, margins: SafeMargins) -> Result<Self, CaptionPlacementError> {
        validate_margins(margins)?;
        if !width.is_finite() || !height.is_finite() || width <= 0.0 || height <= 0.0 || width > 1.0 || height > 1.0 {
            return Err(CaptionPlacementError::InvalidPlacement);
        }
        let safe = safe_frame(margins);
        if width > safe.width || height > safe.height {
            return Err(CaptionPlacementError::OutsideSafeFrame);
        }
        let x = safe.x + (safe.width - width) / 2.0;
        let y = match anchor {
            CaptionAnchor::Top => safe.y,
            CaptionAnchor::Center | CaptionAnchor::Custom => safe.y + (safe.height - height) / 2.0,
            CaptionAnchor::Bottom => safe.y + safe.height - height,
        };
        Ok(Self { anchor, alignment, bounds: NormalizedRect { x, y, width, height }, safe_margins: margins })
    }

    pub fn move_to(&mut self, x: f32, y: f32) -> Result<(), CaptionPlacementError> {
        let candidate = NormalizedRect { x, y, ..self.bounds };
        validate_bounds(candidate, self.safe_margins)?;
        self.bounds = candidate;
        self.anchor = CaptionAnchor::Custom;
        Ok(())
    }

    pub fn validate(&self, protected_subjects: &[NormalizedRect]) -> Result<(), CaptionPlacementError> {
        validate_bounds(self.bounds, self.safe_margins)?;
        for subject in protected_subjects {
            validate_rect(*subject)?;
            if overlaps(self.bounds, *subject) {
                return Err(CaptionPlacementError::OverlapsProtectedSubject);
            }
        }
        Ok(())
    }
}

pub fn safe_frame(margins: SafeMargins) -> NormalizedRect {
    NormalizedRect {
        x: margins.left, y: margins.top,
        width: 1.0 - margins.left - margins.right,
        height: 1.0 - margins.top - margins.bottom,
    }
}

fn validate_margins(m: SafeMargins) -> Result<(), CaptionPlacementError> {
    let values = [m.top, m.right, m.bottom, m.left];
    if values.iter().any(|v| !v.is_finite() || *v < 0.0 || *v >= 0.5) ||
        m.left + m.right >= 0.9 || m.top + m.bottom >= 0.9 {
        return Err(CaptionPlacementError::InvalidMargins);
    }
    Ok(())
}

fn validate_rect(r: NormalizedRect) -> Result<(), CaptionPlacementError> {
    if ![r.x, r.y, r.width, r.height].iter().all(|v| v.is_finite()) ||
        r.x < 0.0 || r.y < 0.0 || r.width <= 0.0 || r.height <= 0.0 ||
        r.x + r.width > 1.0 || r.y + r.height > 1.0 {
        return Err(CaptionPlacementError::InvalidSubjectRegion);
    }
    Ok(())
}

fn validate_bounds(r: NormalizedRect, margins: SafeMargins) -> Result<(), CaptionPlacementError> {
    validate_margins(margins)?;
    validate_rect(r).map_err(|_| CaptionPlacementError::InvalidPlacement)?;
    let safe = safe_frame(margins);
    if r.x < safe.x || r.y < safe.y ||
        r.x + r.width > safe.x + safe.width ||
        r.y + r.height > safe.y + safe.height {
        return Err(CaptionPlacementError::OutsideSafeFrame);
    }
    Ok(())
}

fn overlaps(a: NormalizedRect, b: NormalizedRect) -> bool {
    a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.height && a.y + a.height > b.y
}

#[cfg(test)]
mod tests {
    use super::*;
    const M: SafeMargins = SafeMargins { top: 0.12, right: 0.07, bottom: 0.22, left: 0.07 };

    #[test]
    fn presets_respect_safe_frame() {
        let p = CaptionPlacement::preset(CaptionAnchor::Bottom, CaptionAlignment::Center, 0.84, 0.12, M).unwrap();
        assert!((p.bounds.y + p.bounds.height - 0.78).abs() < 0.0001);
        p.validate(&[]).unwrap();
    }

    #[test]
    fn custom_position_is_clamped_by_validation_not_silently_moved() {
        let mut p = CaptionPlacement::preset(CaptionAnchor::Center, CaptionAlignment::Center, 0.7, 0.1, M).unwrap();
        assert_eq!(p.move_to(0.0, 0.5), Err(CaptionPlacementError::OutsideSafeFrame));
        assert_ne!(p.anchor, CaptionAnchor::Custom);
    }

    #[test]
    fn detects_protected_subject_overlap() {
        let p = CaptionPlacement::preset(CaptionAnchor::Center, CaptionAlignment::Center, 0.5, 0.1, M).unwrap();
        let subject = NormalizedRect { x: 0.3, y: 0.43, width: 0.4, height: 0.2 };
        assert_eq!(p.validate(&[subject]), Err(CaptionPlacementError::OverlapsProtectedSubject));
    }

    #[test]
    fn rejects_invalid_safe_margins_and_subject_boxes() {
        let bad = SafeMargins { top: 0.6, right: 0.1, bottom: 0.1, left: 0.1 };
        assert_eq!(CaptionPlacement::preset(CaptionAnchor::Top, CaptionAlignment::Center, 0.5, 0.1, bad), Err(CaptionPlacementError::InvalidMargins));
        let p = CaptionPlacement::preset(CaptionAnchor::Top, CaptionAlignment::Center, 0.5, 0.1, M).unwrap();
        let invalid = NormalizedRect { x: 0.9, y: 0.1, width: 0.3, height: 0.2 };
        assert_eq!(p.validate(&[invalid]), Err(CaptionPlacementError::InvalidSubjectRegion));
    }
}
