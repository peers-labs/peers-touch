//! Process-local cancellation observation for an already admitted OS action.
//! Native callbacks never receive a Rust pointer or create an execution grant.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

static ACTIONS: LazyLock<Mutex<HashMap<u64, Arc<Action>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

struct Action {
    active: AtomicBool,
    claimed: AtomicBool,
    observe: Box<dyn Fn() -> bool + Send + Sync>,
}

pub struct NativeActionControl {
    token: u64,
    action: Arc<Action>,
}

impl NativeActionControl {
    pub fn retain(observe: impl Fn() -> bool + Send + Sync + 'static) -> Result<Self, &'static str> {
        let mut actions = ACTIONS.lock().map_err(|_| "CLIENT_CAPABILITY_NATIVE_CONTROL_UNAVAILABLE")?;
        if actions.len() >= 64 { return Err("CLIENT_CAPABILITY_NATIVE_CONTROL_CAPACITY"); }
        let token = (0..8).find_map(|_| {
            let token = rand::random::<u64>() & i64::MAX as u64;
            (token != 0 && !actions.contains_key(&token)).then_some(token)
        }).ok_or("CLIENT_CAPABILITY_NATIVE_CONTROL_CAPACITY")?;
        let action = Arc::new(Action {
            active: AtomicBool::new(true), claimed: AtomicBool::new(false),
            observe: Box::new(observe),
        });
        actions.insert(token, action.clone());
        Ok(Self { token, action })
    }

    pub fn token(&self) -> u64 { self.token }
}

impl Drop for NativeActionControl {
    fn drop(&mut self) {
        self.action.active.store(false, Ordering::Release);
        ACTIONS.lock().unwrap_or_else(|error| error.into_inner()).remove(&self.token);
    }
}

pub fn native_action_permitted(token: u64) -> bool {
    let Some(action) = ACTIONS.lock().ok().and_then(|actions| actions.get(&token).cloned()) else {
        return false;
    };
    action.active.load(Ordering::Acquire)
        && std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| (action.observe)())).unwrap_or(false)
        && action.claimed.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).is_ok()
}

/// Observe a presentation that already consumed its single dispatch claim.
/// This cannot authorize another launch or revive a retired handle.
pub fn native_action_live(token: u64) -> bool {
    let Some(action) = ACTIONS.lock().ok().and_then(|actions| actions.get(&token).cloned()) else {
        return false;
    };
    action.active.load(Ordering::Acquire) && action.claimed.load(Ordering::Acquire)
        && std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| (action.observe)())).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn queued_native_action_reads_stop_before_effect_and_retired_tokens_never_reopen() {
        let cancelled = Arc::new(AtomicBool::new(false));
        let current = cancelled.clone();
        let action = NativeActionControl::retain(move || !current.load(Ordering::Acquire)).unwrap();
        let token = action.token();
        let (released, queued) = mpsc::channel();
        let effect = Arc::new(AtomicBool::new(false));
        let observed = effect.clone();
        let callback = std::thread::spawn(move || {
            queued.recv().unwrap();
            if native_action_permitted(token) { observed.store(true, Ordering::Release); }
        });
        cancelled.store(true, Ordering::Release);
        released.send(()).unwrap();
        callback.join().unwrap();
        assert!(!effect.load(Ordering::Acquire));
        drop(action);
        assert!(!native_action_permitted(token));
        let next = NativeActionControl::retain(|| true).unwrap();
        assert_ne!(token, next.token());
        assert!(!native_action_permitted(token));
        assert!(native_action_permitted(next.token()));
        assert!(!native_action_permitted(next.token()));
    }

    #[test]
    fn late_callback_after_timeout_or_unwind_cannot_observe_an_active_action() {
        let action = NativeActionControl::retain(|| true).unwrap();
        let token = action.token();
        assert!(native_action_permitted(token));
        drop(action);
        assert!(!native_action_permitted(token));
        let panicking = NativeActionControl::retain(|| panic!("unavailable observation")).unwrap();
        assert!(!native_action_permitted(panicking.token()));
        assert!(!native_action_permitted(0));
    }

    #[test]
    fn presentation_observation_cannot_launch_and_stop_or_drop_retires_it() {
        let stopped = Arc::new(AtomicBool::new(false));
        let current = stopped.clone();
        let action = NativeActionControl::retain(move || !current.load(Ordering::Acquire)).unwrap();
        let token = action.token();
        assert!(!native_action_live(token));
        assert!(native_action_permitted(token));
        assert!(native_action_live(token));
        assert!(native_action_live(token));
        assert!(!native_action_permitted(token));
        stopped.store(true, Ordering::Release);
        assert!(!native_action_live(token));
        drop(action);
        assert!(!native_action_live(token));
    }
}
