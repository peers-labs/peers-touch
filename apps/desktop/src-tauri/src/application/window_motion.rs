//! Exact critically damped size motion around a stationary outer-frame center.
//! No integration error or duration-based restart when the target changes.

const FREQUENCY: f64 = 28.0;
const POSITION_EPSILON: f64 = 0.1;
const VELOCITY_EPSILON: f64 = 1.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Frame {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Frame {
    pub fn center(self) -> (f64, f64) {
        (self.x + self.width / 2.0, self.y + self.height / 2.0)
    }

    pub fn around(center: (f64, f64), width: f64, height: f64) -> Self {
        Self {
            x: center.0 - width / 2.0,
            y: center.1 - height / 2.0,
            width,
            height,
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct Axis {
    position: f64,
    velocity: f64,
    target: f64,
}

impl Axis {
    fn advance(&mut self, seconds: f64) {
        let displacement = self.position - self.target;
        let momentum = self.velocity + FREQUENCY * displacement;
        let decay = (-FREQUENCY * seconds).exp();
        self.position = self.target + (displacement + momentum * seconds) * decay;
        self.velocity = (self.velocity - FREQUENCY * momentum * seconds) * decay;
    }

    fn settled(self) -> bool {
        (self.position - self.target).abs() <= POSITION_EPSILON
            && self.velocity.abs() <= VELOCITY_EPSILON
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct WindowMotion {
    center: (f64, f64),
    width: Axis,
    height: Axis,
}

impl WindowMotion {
    /// Use the actual native pose; an interrupted motion supplies its velocity.
    pub fn new(frame: Frame, target: Frame, velocity: (f64, f64)) -> Self {
        Self {
            center: frame.center(),
            width: Axis {
                position: frame.width,
                velocity: velocity.0,
                target: target.width,
            },
            height: Axis {
                position: frame.height,
                velocity: velocity.1,
                target: target.height,
            },
        }
    }

    pub fn advance(&mut self, seconds: f64) -> Frame {
        self.width.advance(seconds);
        self.height.advance(seconds);
        self.frame()
    }

    /// Keep the motion's anchor and momentum; native readback can round its origin.
    pub fn retarget(&mut self, observed: Frame, target: Frame) {
        self.width.position = observed.width;
        self.width.target = target.width;
        self.height.position = observed.height;
        self.height.target = target.height;
    }

    pub fn frame(self) -> Frame {
        Frame::around(self.center, self.width.position, self.height.position)
    }

    pub fn velocity(self) -> (f64, f64) {
        (self.width.velocity, self.height.velocity)
    }

    pub fn settled(self) -> bool {
        self.width.settled() && self.height.settled()
    }

    pub fn finish(self) -> Frame {
        Frame::around(self.center, self.width.target, self.height.target)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn auth() -> Frame {
        Frame::around((864.0, 671.0), 360.0, 640.0)
    }
    fn ready() -> Frame {
        Frame::around((864.0, 671.0), 1200.0, 800.0)
    }

    #[test]
    fn every_frame_keeps_center_and_converges_without_overshoot() {
        for (from, to) in [(auth(), ready()), (ready(), auth())] {
            let mut motion = WindowMotion::new(from, to, (0.0, 0.0));
            let mut previous = from;
            for _ in 0..120 {
                let frame = motion.advance(1.0 / 120.0);
                assert_eq!(frame.center(), from.center());
                assert!(frame.width >= from.width.min(to.width));
                assert!(frame.width <= from.width.max(to.width));
                assert!((to.width - frame.width).abs() <= (to.width - previous.width).abs());
                previous = frame;
            }
            assert!(motion.settled());
            assert_eq!(motion.finish(), to);
        }
    }

    #[test]
    fn retarget_inherits_live_pose_and_velocity() {
        let mut motion = WindowMotion::new(auth(), ready(), (0.0, 0.0));
        let live = motion.advance(0.06);
        let velocity = motion.velocity();
        let mut reverse = WindowMotion::new(live, auth(), velocity);
        assert_eq!(reverse.frame(), live);
        assert_eq!(reverse.velocity(), velocity);
        reverse.advance(0.001);
        assert!(
            reverse.velocity().0 > 0.0,
            "momentum cannot discontinuously reverse"
        );
        for _ in 0..120 {
            reverse.advance(1.0 / 120.0);
        }
        assert!(reverse.settled());
        assert_eq!(reverse.finish().center(), live.center());
    }

    #[test]
    fn repeated_retargets_cannot_accumulate_native_origin_rounding() {
        let mut motion = WindowMotion::new(auth(), ready(), (0.0, 0.0));
        for i in 0..20 {
            let live = motion.advance(0.06);
            let velocity = motion.velocity();
            let rounded = Frame {
                x: live.x - 0.5,
                y: live.y + 0.5,
                ..live
            };
            motion.retarget(rounded, if i % 2 == 0 { auth() } else { ready() });
            assert_eq!(motion.frame().center(), auth().center());
            assert_eq!(motion.velocity(), velocity);
            assert_eq!(motion.frame().width, rounded.width);
            assert_eq!(motion.frame().height, rounded.height);
        }
        assert_eq!(motion.finish().center(), auth().center());
    }

    #[test]
    fn exact_solution_is_independent_of_frame_rate_and_survives_suspension() {
        let mut fast = WindowMotion::new(auth(), ready(), (0.0, 0.0));
        let mut slow = fast;
        for _ in 0..120 {
            fast.advance(1.0 / 120.0);
        }
        slow.advance(1.0);
        assert!((fast.frame().width - slow.frame().width).abs() < 1e-9);
        slow.advance(30.0);
        assert!(slow.settled());
        assert_eq!(slow.finish(), ready());
    }
}
