use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

/// Physical desktop coordinates at calibration time. A window move must not
/// move the gaze origin. Only the final monitor bounds constrain the result.
#[derive(Clone, Copy)]
pub struct DisplayGeometry {
    origin: PhysicalPosition<i32>,
    bounds: PhysicalSize<u32>,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
}

impl DisplayGeometry {
    pub fn capture(window: &WebviewWindow) -> Result<Self, String> {
        let monitor = window
            .current_monitor()
            .map_err(|e| e.to_string())?
            .ok_or("No display")?;
        Ok(Self {
            origin: *monitor.position(),
            bounds: *monitor.size(),
            position: window.inner_position().map_err(|e| e.to_string())?,
            size: window.inner_size().map_err(|e| e.to_string())?,
        })
    }
    pub fn place(&self, overlay: &WebviewWindow) -> tauri::Result<()> {
        overlay.set_position(self.origin)?;
        overlay.set_size(self.bounds)
    }
    pub fn map(&self, [x, y]: [f64; 2]) -> Option<([f64; 2], [f64; 2])> {
        if self.size.width == 0
            || self.size.height == 0
            || self.bounds.width == 0
            || self.bounds.height == 0
        {
            return None;
        }
        let pixel = [
            self.position.x as f64 + x * self.size.width as f64,
            self.position.y as f64 + y * self.size.height as f64,
        ];
        let normalized = [
            (pixel[0] - self.origin.x as f64) / self.bounds.width as f64,
            (pixel[1] - self.origin.y as f64) / self.bounds.height as f64,
        ];
        normalized
            .iter()
            .all(|n| (0.0..=1.0).contains(n))
            .then_some((normalized, pixel))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn outside_window_inside_display() {
        let d = DisplayGeometry {
            origin: (-2000, 100).into(),
            bounds: (2000, 1000).into(),
            position: (-1500, 350).into(),
            size: (1000, 500).into(),
        };
        assert_eq!(d.map([-0.5, -0.5]), Some(([0., 0.], [-2000., 100.])));
        assert_eq!(d.map([1.5, 1.5]), Some(([1., 1.], [0., 1100.])));
        assert_eq!(d.map([0.5, 0.5]), Some(([0.5, 0.5], [-1000., 600.])));
        assert_eq!(d.map([1.51, 0.]), None);
        assert_eq!(d.map([f64::NAN, 0.]), None);
    }
}
