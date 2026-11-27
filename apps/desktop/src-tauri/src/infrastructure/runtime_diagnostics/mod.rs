//! Bounded, local-only runtime observations. Business payloads never enter this store.
mod export;
mod recorder;
pub mod request;
pub mod sampler;
pub mod sdk;

pub use export::export_run;
pub use recorder::{initialize, record, status, Recorder};

use std::cell::RefCell;

/// Owned IPC metadata can cross an async command's blocking-worker boundary.
/// Tauri derives it from the admitted message, never from business arguments.
#[derive(Clone, Default)]
pub struct InvocationContext {
    operation: Option<String>,
    command: Option<String>,
}

impl InvocationContext {
    pub fn from_headers(headers: &reqwest::header::HeaderMap) -> Self {
        let read = |name| headers.get(name).and_then(|v| v.to_str().ok())
            .filter(|v| valid_id(v)).map(str::to_owned);
        Self { operation: read("x-peers-operation-id"), command: read("x-peers-command-id") }
    }

    pub fn run<T>(self, action: impl FnOnce() -> T) -> T {
        with_operation(self.operation, || with_command(self.command, action))
    }
}

impl<'de, R: tauri::Runtime> tauri::ipc::CommandArg<'de, R> for InvocationContext {
    fn from_command(item: tauri::ipc::CommandItem<'de, R>) -> Result<Self, tauri::ipc::InvokeError> {
        Ok(Self::from_headers(item.message.headers()))
    }
}

thread_local! {
    static OPERATION: RefCell<Option<String>> = const { RefCell::new(None) };
    static COMMAND: RefCell<Option<String>> = const { RefCell::new(None) };
}

/// A scoped synchronous command context, restored before the worker is reused.
pub fn with_operation<T>(id: Option<String>, action: impl FnOnce() -> T) -> T {
    struct Restore(Option<String>);
    impl Drop for Restore {
        fn drop(&mut self) {
            OPERATION.with(|value| *value.borrow_mut() = self.0.take());
        }
    }
    let _restore = Restore(OPERATION.with(|value| value.replace(id)));
    action()
}

pub fn current_operation() -> Option<String> {
    OPERATION.with(|value| value.borrow().clone())
}

/// The command ID shares the operation's synchronous worker lifetime.
pub fn with_command<T>(id: Option<String>, action: impl FnOnce() -> T) -> T {
    struct Restore(Option<String>);
    impl Drop for Restore {
        fn drop(&mut self) {
            COMMAND.with(|value| *value.borrow_mut() = self.0.take());
        }
    }
    let _restore = Restore(COMMAND.with(|value| value.replace(id)));
    action()
}

pub fn current_command() -> Option<String> {
    COMMAND.with(|value| value.borrow().clone())
}

pub fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

pub fn valid_metadata_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 80
        && value.bytes().all(|c| c.is_ascii_alphanumeric() || b"-_.:".contains(&c))
}
