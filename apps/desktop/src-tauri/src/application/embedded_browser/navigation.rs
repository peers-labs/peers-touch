//! Document replacement proof comes from WebKit callbacks, not isLoading.
use std::collections::{HashMap, VecDeque};
use serde::Serialize;
#[derive(Clone, Copy, Debug)]
pub(crate) struct NavigationTicket {
    pub id: u64,
    pub document_revision: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NavigationOutcome {
    pub id: u64,
    pub document_revision: u64,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub(super) struct NavigationState {
    pub id: u64,
    pub document_revision: u64,
    pub finished: bool,
    pub committed: bool,
    pub error: Option<String>,
    pub outcomes: VecDeque<NavigationOutcome>,
}

/// The main-thread owner retains each native object while its ticket can still
/// be observed. Addresses are lookup keys only; tickets are monotonic occurrences.
pub(super) struct NavigationIdentities<T> {
    next_id: u64,
    objects: HashMap<usize, (u64, T)>,
}

impl<T> Default for NavigationIdentities<T> {
    fn default() -> Self { Self { next_id: 0, objects: HashMap::new() } }
}

impl<T> NavigationIdentities<T> {
    pub fn track(&mut self, address: usize, object: T) -> u64 {
        if let Some((id, _)) = self.objects.get(&address) { return *id; }
        self.next_id = self.next_id.checked_add(1).expect("navigation identity exhausted");
        self.objects.insert(address, (self.next_id, object));
        self.next_id
    }
    pub fn find(&self, address: usize) -> Option<u64> {
        self.objects.get(&address).map(|(id, _)| *id)
    }
    pub fn retain_observable(&mut self, state: &NavigationState) {
        self.objects.retain(|_, (id, _)| *id == state.id || state.outcomes.iter().any(|outcome| outcome.id == *id));
    }
}

impl NavigationState {
    pub fn started(&mut self, id: u64) {
        // loadRequest and didStart can both announce this same occurrence.
        if id <= self.id { return; }
        if self.id != 0 && self.id != id && !self.finished && self.error.is_none() {
            self.record(Some("Navigation was superseded by another page navigation".into()));
        }
        self.id = id;
        self.finished = false;
        self.committed = false;
        self.error = None;
    }
    pub fn committed(&mut self, id: u64) {
        if self.id == id { self.document_revision += 1; self.committed = true; }
    }
    pub fn finished(&mut self, id: u64) {
        if self.id == id { self.finished = true; self.record(None); }
    }
    pub fn failed(&mut self, id: u64, error: String) {
        if self.id == id {
            self.error = Some(error.clone()); self.finished = false; self.record(Some(error));
        }
    }
    fn record(&mut self, error: Option<String>) {
        self.outcomes.retain(|outcome| outcome.id != self.id);
        self.outcomes.push_back(NavigationOutcome { id: self.id, document_revision: self.document_revision, error });
        if self.outcomes.len() > 16 { self.outcomes.pop_front(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provisional_failure_does_not_replace_document() {
        let mut state = NavigationState::default();
        state.started(10);
        state.failed(10, "connection refused".into());
        assert_eq!(state.document_revision, 0);
        assert!(!state.finished);
        state.started(11);
        state.finished(11); // same-document/no commit
        assert_eq!(state.document_revision, 0);
        state.started(12);
        state.committed(12);
        state.finished(12);
        assert_eq!(state.document_revision, 1);
        assert!(state.finished);
        assert!(state.error.is_none());
    }

    #[test]
    fn late_callbacks_cannot_finish_or_fail_replacement() {
        let mut state = NavigationState::default();
        state.started(10);
        state.started(11);
        state.started(10); // delayed didStart after the requested replacement
        state.committed(10);
        state.finished(10);
        state.failed(10, "old error".into());
        assert_eq!(state.document_revision, 0);
        assert_eq!(state.id, 11);
        assert!(!state.finished);
        assert!(state.error.is_none());
        assert_eq!(state.outcomes[0].id, 10);
        assert!(state.outcomes[0].error.as_ref().unwrap().contains("superseded"));
    }

    #[test]
    fn next_navigation_does_not_erase_original_terminal_result() {
        let mut state = NavigationState::default();
        state.started(10);
        state.committed(10);
        state.finished(10);
        state.started(11);
        state.committed(11);
        state.finished(11);
        assert_eq!(state.outcomes[0], NavigationOutcome { id: 10, document_revision: 1, error: None });
        assert_eq!(state.outcomes[1].document_revision, 2);
    }

    #[test]
    fn native_identity_is_retained_until_its_outcome_expires_and_reuse_gets_a_new_ticket() {
        use std::rc::Rc;
        let mut identities = NavigationIdentities::default();
        let mut state = NavigationState::default();
        let object = Rc::new(());
        let first = identities.track(123, object.clone());
        state.started(first);
        state.failed(first, "first load failed".into());
        assert_eq!(identities.track(123, object.clone()), first);
        state.started(first); // duplicate didStart must not erase failure
        assert!(state.error.is_some());
        identities.retain_observable(&state);
        assert_eq!(Rc::strong_count(&object), 2);
        for address in 124..141 {
            let id = identities.track(address, Rc::new(()));
            state.started(id);
            state.committed(id);
            state.finished(id);
            identities.retain_observable(&state);
        }
        assert_eq!(Rc::strong_count(&object), 1);
        assert_eq!(identities.find(123), None);
        let reused = identities.track(123, Rc::new(()));
        assert!(reused > first);
        state.started(reused);
        assert!(!state.outcomes.iter().any(|outcome| outcome.id == reused));
        assert!(state.error.is_none());
        assert!(!state.finished);
    }
}
