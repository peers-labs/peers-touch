use std::sync::Arc;

use tauri::{State, Window};

use crate::application::{agent_turn, session_resolver};
use crate::error::AppResult;
use crate::state::AppState;

// The existing generated-command dispatcher owns scheduling off the event
// thread. Per-window Session resolution supplies the original Actor authority.
macro_rules! hook_command {
    ($name:ident) => {
        #[tauri::command]
        pub fn $name(
            input: agent_turn::EncodedHookRequest,
            state: State<'_, Arc<AppState>>,
            window: Window,
        ) -> AppResult<Vec<u8>> {
            let token = session_resolver::token_for_window(state.inner(), &window).unwrap_or_default();
            agent_turn::$name(state.station.client(), input, &token)
        }
    };
}

hook_command!(agent_hooks_list);
hook_command!(agent_hooks_put);
hook_command!(agent_hooks_delete);
hook_command!(agent_hooks_selection);
hook_command!(agent_hooks_runs);
