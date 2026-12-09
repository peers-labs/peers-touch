//! Renderer geometry is in logical pixels. Native objects stay on AppKit's
//! main thread; this contract contains only portable, validated numbers.

use serde::Deserialize;
use std::time::{Duration, Instant};

#[derive(Default)]
pub(super) struct ViewportAttachment {
    owner: String,
    revision: u64,
    heartbeat: Option<Instant>,
}

impl ViewportAttachment {
    pub(super) fn update(&mut self, owner: String, revision: u64) -> bool {
        if owner.is_empty() || revision <= self.revision { return false; }
        self.owner = owner;
        self.revision = revision;
        self.heartbeat = Some(Instant::now());
        true
    }

    pub(super) fn detach(&mut self, owner: &str, revision: u64) -> bool {
        if revision <= self.revision || (!self.owner.is_empty() && self.owner != owner) { return false; }
        self.owner.clear();
        self.revision = revision;
        self.heartbeat = None;
        true
    }

    pub(super) fn expired(&self) -> bool {
        self.heartbeat.is_none_or(|at| at.elapsed() > Duration::from_secs(3))
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ViewportBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub scale_factor: f64,
    pub visible: bool,
    #[serde(default)]
    pub occluded: bool,
}

impl ViewportBounds {
    pub(crate) fn validate(&self) -> Result<(), String> {
        if ![self.x, self.y, self.width, self.height, self.scale_factor]
            .into_iter().all(f64::is_finite)
            || self.width < 0.0 || self.height < 0.0
            || self.width > 32_768.0 || self.height > 32_768.0
            || !(0.1..=16.0).contains(&self.scale_factor)
        {
            return Err("BROWSER_INVALID_ARGUMENT: invalid viewport bounds".into());
        }
        Ok(())
    }

    pub(crate) fn shown(&self) -> bool {
        self.visible && !self.occluded && self.width > 1.0 && self.height > 1.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nonfinite_geometry_never_reaches_appkit() {
        let mut bounds = ViewportBounds { x: 0.0, y: 0.0, width: 800.0,
            height: 600.0, scale_factor: 2.0, visible: true, occluded: false };
        assert!(bounds.validate().is_ok());
        bounds.x = f64::NAN;
        assert!(bounds.validate().is_err());
        bounds.x = 0.0;
        bounds.height = -1.0;
        assert!(bounds.validate().is_err());
    }

    #[test]
    fn occluded_and_collapsed_slots_hide_native_pixels() {
        let mut bounds = ViewportBounds { x: 0.0, y: 0.0, width: 800.0,
            height: 600.0, scale_factor: 2.0, visible: true, occluded: false };
        assert!(bounds.shown());
        bounds.occluded = true;
        assert!(!bounds.shown());
        bounds.occluded = false;
        bounds.width = 0.0;
        assert!(!bounds.shown());
    }

    #[test]
    fn late_bounds_cannot_resurrect_an_unmounted_viewport() {
        let mut attachment = ViewportAttachment::default();
        assert!(attachment.update("mount-1".into(), 10));
        assert!(attachment.detach("mount-1", 12));
        assert!(!attachment.update("mount-1".into(), 11));
        assert!(attachment.expired());
        assert!(attachment.update("mount-2".into(), 13));
        assert!(!attachment.detach("mount-1", 14));
        assert!(!attachment.expired());
        assert!(attachment.detach("mount-2", 14));
    }
}
