use std::path::Path;
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::{fmt, filter::LevelFilter, layer::SubscriberExt, util::SubscriberInitExt, EnvFilter, Layer};

const LOG_FILE_NAME: &str = "app.log";
const DEFAULT_LOG_LEVEL: &str = "info";

/// LaunchServices has no public stdout/stderr destination. The original
/// acceptance process redirects both streams before policy/bootstrap runs.
#[cfg(all(feature = "acceptance-webdriver", target_os = "macos"))]
pub fn redirect_acceptance_launch_log() -> Result<(), String> {
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::OpenOptionsExt;
    let Some(destination) = std::env::var_os("PT_ACCEPTANCE_LAUNCH_LOG") else {
        return Ok(());
    };
    let path = Path::new(&destination);
    if !path.is_absolute() {
        return Err("acceptance launch log must be absolute".into());
    }
    let file = std::fs::OpenOptions::new()
        .append(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(path)
        .map_err(|error| format!("cannot open original acceptance launch log: {error}"))?;
    if !file.metadata().map_err(|error| error.to_string())?.is_file() {
        return Err("acceptance launch log must be a regular file".into());
    }
    for descriptor in [libc::STDOUT_FILENO, libc::STDERR_FILENO] {
        if unsafe { libc::dup2(file.as_raw_fd(), descriptor) } == -1 {
            return Err(format!("cannot redirect acceptance launch stream: {}", std::io::Error::last_os_error()));
        }
    }
    Ok(())
}

pub fn initialize(logs_dir: &Path) -> Result<WorkerGuard, String> {
    let file_appender = tracing_appender::rolling::daily(logs_dir, LOG_FILE_NAME);
    let (non_blocking_writer, guard) = tracing_appender::non_blocking(file_appender);

    let env_filter =
        EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(DEFAULT_LOG_LEVEL));

    let file_layer = fmt::layer()
        .with_writer(non_blocking_writer)
        .with_ansi(false)
        .with_target(true)
        .with_thread_ids(false)
        .json()
        .flatten_event(true)
        .with_current_span(false)
        .with_span_list(false);

    let stdout_layer = fmt::layer()
        .with_writer(std::io::stdout)
        .with_ansi(true)
        .with_target(true)
        .with_thread_ids(false);

    tracing_subscriber::registry()
        .with(env_filter)
        .with(file_layer)
        .with(stdout_layer)
        .with(sentry::integrations::tracing::ErrorLayer::default().with_filter(LevelFilter::ERROR))
        .init();

    Ok(guard)
}
