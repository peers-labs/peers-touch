use super::{
    extract_tool_result, extract_tools, initialize_request, initialized_notification,
    tool_call_request, tools_list_request, validate_stdio_execution_policy, value_string,
    value_string_array, value_string_map, McpToolExecutionPolicy, MCP_MAX_FRAME_BYTES,
    MCP_TEST_TIMEOUT,
};
use crate::application::tools::shell_process::{
    OwnedPipe, PipeBudget, ProcessTree, CLEANUP_TAIL,
};
use client_capability_core::control::ExecutionControl;
use crate::model::agent::McpToolDescriptor;
use serde_json::Value;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::{mpsc, Arc};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// The admitted exchange owns the process tree and both pipe workers.
/// Its supervising thread never performs a potentially blocking pipe write.
struct ManagedMcpChild {
    child: ProcessTree,
    reader: Option<JoinHandle<()>>,
    writer: Option<JoinHandle<()>>,
    pipes: Option<Arc<PipeBudget>>,
}

impl ManagedMcpChild {
    fn spawn(command: Command) -> Result<Self, String> {
        let child = ProcessTree::spawn(command)
            .map_err(|error| format!("failed to spawn stdio MCP server: {error}"))?;
        Ok(Self { child, reader: None, writer: None, pipes: None })
    }

    fn exchange(
        &mut self,
        request: Value,
        control: Option<&ExecutionControl>,
        deadline: Instant,
    ) -> Result<Value, String> {
        let stdin = self.child.child.stdin.take().ok_or("MCP server stdin missing")?;
        let stdout = self.child.child.stdout.take().ok_or("MCP server stdout missing")?;
        let pipes = PipeBudget::new(deadline);
        let mut stdin = OwnedPipe::new(stdin, pipes.clone())
            .map_err(|error| format!("configure MCP stdin: {error}"))?;
        let stdout = OwnedPipe::new(stdout, pipes.clone())
            .map_err(|error| format!("configure MCP stdout: {error}"))?;
        self.pipes = Some(pipes.clone());
        let (result_tx, result_rx) = mpsc::channel();
        let (initialized_tx, initialized_rx) = mpsc::sync_channel(1);
        let reader_tx = result_tx.clone();
        self.reader = Some(std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let result = read_stdio_response_for_id(&mut reader, 1).and_then(|initialize| {
                if let Some(error) = initialize.get("error") {
                    return Err(format!("MCP initialize failed: {error}"));
                }
                initialized_tx.send(()).map_err(|_| "MCP writer disconnected")?;
                read_stdio_response_for_id(&mut reader, 2)
            });
            let _ = reader_tx.send(result);
        }));
        self.writer = Some(std::thread::spawn(move || {
            let result = (|| {
                write_stdio_message(&mut stdin, &initialize_request(1))?;
                loop {
                    let remaining = pipes.check().map_err(|error| error.to_string())?;
                    match initialized_rx.recv_timeout(remaining.min(Duration::from_millis(20))) {
                        Ok(()) => break,
                        Err(mpsc::RecvTimeoutError::Timeout) => {}
                        Err(mpsc::RecvTimeoutError::Disconnected) => {
                            return Err("MCP initialize reader disconnected".into());
                        }
                    }
                }
                write_stdio_message(&mut stdin, &initialized_notification())?;
                write_stdio_message(&mut stdin, &request)
            })();
            if let Err(error) = result {
                let _ = result_tx.send(Err(error));
            }
        }));

        let result = loop {
            if control.is_some_and(|c| c.cancelled.load(Ordering::Acquire)) {
                break Err("MCP_EXECUTION_CANCELLED".into());
            }
            if Instant::now() >= deadline {
                break Err(if control.is_some() {
                    "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED"
                } else {
                    "stdio MCP exchange timed out"
                }.into());
            }
            match result_rx.recv_timeout(deadline.saturating_duration_since(Instant::now())
                .min(Duration::from_millis(20))) {
                Ok(response) => {
                    if control.is_some_and(|c| c.cancelled.load(Ordering::Acquire)) {
                        break Err("MCP_EXECUTION_CANCELLED".into());
                    }
                    if Instant::now() >= deadline {
                        break Err(if control.is_some() {
                            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED"
                        } else {
                            "stdio MCP exchange timed out"
                        }.into());
                    }
                    break response;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    break Err("MCP pipe workers disconnected".into());
                }
            }
        };
        let cleanup = self.terminate();
        if let Err(error) = cleanup {
            return Err(format!("MCP_CLEANUP_UNCONFIRMED: {error}; exchange: {result:?}"));
        }
        result
    }

    fn terminate(&mut self) -> Result<(), String> {
        if let Some(pipes) = &self.pipes {
            pipes.cancelled.store(true, Ordering::Release);
        }
        let deadline = Instant::now() + CLEANUP_TAIL;
        let cleanup = self.child.cleanup_until(deadline);
        let reader = self.reader.take().map(|reader| reader.join()).transpose()
            .map_err(|_| "MCP reader panicked");
        let writer = self.writer.take().map(|writer| writer.join()).transpose()
            .map_err(|_| "MCP writer panicked");
        cleanup?;
        reader?;
        writer?;
        Ok(())
    }
}

impl Drop for ManagedMcpChild {
    fn drop(&mut self) {
        if let Err(error) = self.terminate() {
            tracing::error!(%error, "MCP cleanup was not confirmed");
        }
    }
}

fn server_command(data: &Value) -> Result<Command, String> {
    let command = value_string(data, "command");
    let args = value_string_array(data, "args");
    let env = value_string_map(data, "env");
    validate_stdio_execution_policy(&command, &args, &env)?;
    let mut command = Command::new(command);
    command.args(args)
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .envs(env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    Ok(command)
}

pub(super) fn probe_stdio_server(data: &Value) -> Result<Vec<McpToolDescriptor>, String> {
    let mut child = ManagedMcpChild::spawn(server_command(data)?)?;
    let response = child.exchange(tools_list_request(2), None, Instant::now() + MCP_TEST_TIMEOUT)?;
    extract_tools(&response)
}

pub(super) fn execute_stdio_tool(
    data: &Value,
    tool_name: &str,
    arguments: Value,
    policy: &McpToolExecutionPolicy,
    control: Option<Arc<ExecutionControl>>,
) -> Result<Value, String> {
    if control.as_ref().is_some_and(|c| c.cancelled.load(Ordering::Acquire)) {
        return Err("MCP_EXECUTION_CANCELLED".into());
    }
    let control = control.ok_or("CLIENT_CAPABILITY_EXECUTION_DEADLINE_REQUIRED")?;
    control.remaining_execution_budget()?;
    let deadline = control.execution_deadline()?;
    let mut command = server_command(data)?;
    if let Some(workspace_root) = &policy.workspace_root {
        command.current_dir(workspace_root)
            .env("PEERS_TOUCH_AGENT_WORKSPACE", workspace_root)
            .env("PEERS_TOUCH_ALLOWED_ROOTS", policy.allowed_roots.iter()
                .map(|path| path.display().to_string()).collect::<Vec<_>>().join(":"));
    }
    let mut child = ManagedMcpChild::spawn(command)?;
    let response = child.exchange(
        tool_call_request(2, tool_name, arguments), Some(&control), deadline,
    )?;
    extract_tool_result(&response)
}

fn write_stdio_message(stdin: &mut impl Write, message: &Value) -> Result<(), String> {
    let mut body = serde_json::to_vec(message)
        .map_err(|error| format!("failed to serialize MCP request: {error}"))?;
    body.push(b'\n');
    if body.len() > MCP_MAX_FRAME_BYTES {
        return Err(format!("MCP request exceeds {MCP_MAX_FRAME_BYTES} bytes"));
    }
    stdin.write_all(&body).map_err(|error| format!("failed to write MCP request: {error}"))?;
    stdin.flush().map_err(|error| format!("failed to flush MCP request: {error}"))
}

fn read_stdio_response_for_id(reader: &mut impl BufRead, id: i64) -> Result<Value, String> {
    loop {
        // OwnedPipe enforces the exchange deadline and local Stop even when a
        // Unix descendant retains stdout after leaving the owned process group.
        let value = read_stdio_frame(reader)?;
        if value.get("id").and_then(Value::as_i64) == Some(id) { return Ok(value); }
    }
}

fn read_stdio_frame(reader: &mut impl BufRead) -> Result<Value, String> {
    loop {
        let mut line = Vec::new();
        let read = reader.take((MCP_MAX_FRAME_BYTES + 1) as u64)
            .read_until(b'\n', &mut line)
            .map_err(|error| format!("failed to read MCP message: {error}"))?;
        if read == 0 { return Err("MCP server closed stdout".into()); }
        if line.len() > MCP_MAX_FRAME_BYTES {
            return Err(format!("MCP message exceeds {MCP_MAX_FRAME_BYTES} bytes"));
        }
        let line = std::str::from_utf8(&line).map_err(|_| "MCP message is not UTF-8")?;
        if !line.trim().is_empty() {
            return serde_json::from_str(line.trim())
                .map_err(|error| format!("invalid MCP JSON response: {error}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::atomic::AtomicBool;

    #[cfg(unix)]
    fn delayed_exchange(initialize_ms: u64, call_ms: u64, budget_ms: i64) -> Result<Value, String> {
        let mut command = Command::new("python3");
        command.args(["-c", &format!(
            "import json,sys,time\njson.loads(sys.stdin.readline())\ntime.sleep({initialize_ms}/1000)\nprint(json.dumps({{'id':1,'result':{{}}}}),flush=True)\njson.loads(sys.stdin.readline())\njson.loads(sys.stdin.readline())\ntime.sleep({call_ms}/1000)\nprint(json.dumps({{'method':'notification'}}),flush=True)\nprint(json.dumps({{'id':2,'result':{{'content':[{{'type':'text','text':'exact result'}}]}}}}),flush=True)\n"
        )]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let control = ExecutionControl::default();
        control.bind_execution_deadline(budget_ms, 0).unwrap();
        let mut child = ManagedMcpChild::spawn(command)?;
        child.exchange(tool_call_request(2, "delayed", json!({})),
            Some(&control), control.execution_deadline()?)
    }

    #[cfg(unix)]
    #[test]
    fn governed_call_can_outlive_the_connection_probe_timeout() {
        let response = delayed_exchange(100, MCP_TEST_TIMEOUT.as_millis() as u64 + 200, 12_000).unwrap();
        assert_eq!(response["result"]["content"][0]["text"], "exact result");
    }

    #[cfg(unix)]
    #[test]
    fn initialization_and_call_share_one_signed_budget() {
        let started = Instant::now();
        assert_eq!(delayed_exchange(80, 80, 120).unwrap_err(),
            "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED");
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    fn blocked_exchange(cancel: bool) -> Result<Value, String> {
        let mut command = Command::new("python3");
        command.args(["-c", "import json,sys,time; json.loads(sys.stdin.readline()); sys.stdout.write(json.dumps({'id':1,'result':{}})+'\\n'); sys.stdout.flush(); time.sleep(30)"])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let control = Arc::new(ExecutionControl::default());
        let running = control.clone();
        let started = Arc::new(AtomicBool::new(false));
        let ready = started.clone();
        let worker = std::thread::spawn(move || {
            let mut child = ManagedMcpChild::spawn(command).unwrap();
            ready.store(true, Ordering::Release);
            child.exchange(json!({"id":2,"method":"tools/call","params":{"data":"x".repeat(2*1024*1024)}}),
                Some(&running), Instant::now() + Duration::from_millis(if cancel { 5000 } else { 100 }))
        });
        let before = Instant::now();
        while !started.load(Ordering::Acquire) { std::thread::yield_now(); }
        if cancel {
            // Allow initialization and pipe saturation before requesting stop.
            std::thread::sleep(Duration::from_millis(100));
            control.cancelled.store(true, Ordering::Release);
        }
        let result = worker.join().unwrap();
        assert!(before.elapsed() < Duration::from_secs(3));
        result
    }

    #[cfg(unix)]
    #[test]
    fn stop_releases_blocked_stdin_and_joins_both_workers() {
        assert_eq!(blocked_exchange(true).unwrap_err(), "MCP_EXECUTION_CANCELLED");
    }

    #[cfg(unix)]
    #[test]
    fn deadline_releases_blocked_stdin_and_joins_both_workers() {
        assert_eq!(blocked_exchange(false).unwrap_err(), "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED");
    }

    #[cfg(unix)]
    #[test]
    fn escaped_inherited_pipes_do_not_block_stop_or_deadline_cleanup() {
        for cancel in [false, true] {
            let root = std::env::temp_dir().join(format!("mcp-escaped-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&root).unwrap();
            let script = root.join("server.py");
            let ready = root.join("ready");
            std::fs::write(&script, format!(
                "import json,os,sys,time\njson.loads(sys.stdin.readline())\nprint(json.dumps({{'id':1,'result':{{}}}}),flush=True)\nchild=os.fork()\nif child == 0:\n os.setsid()\n open({:?},'w').write(str(os.getpid()))\n time.sleep(1.5)\n os._exit(0)\ntime.sleep(1.5)\n",
                ready.display().to_string(),
            )).unwrap();
            // Exercise the existing executable/argument admission policy; the
            // fixture does not smuggle multiline source through MCP arguments.
            let command = server_command(&json!({
                "command": "python3", "args": [script.display().to_string()],
            })).unwrap();
            let control = Arc::new(ExecutionControl::default());
            control.bind_execution_deadline(if cancel { 5_000 } else { 300 }, 0).unwrap();
            let running = control.clone();
            let started = Instant::now();
            let worker = std::thread::spawn(move || {
                let mut child = ManagedMcpChild::spawn(command).unwrap();
                let result = child.exchange(
                    json!({"id":2,"method":"tools/call","params":{"data":"x".repeat(2*1024*1024)}}),
                    Some(&running), running.execution_deadline().unwrap(),
                );
                assert!(child.reader.is_none());
                assert!(child.writer.is_none());
                result
            });
            while !ready.exists() {
                assert!(started.elapsed() < Duration::from_secs(2));
                std::thread::sleep(Duration::from_millis(5));
            }
            if cancel {
                control.cancelled.store(true, Ordering::Release);
            }
            let result = worker.join().unwrap();
            assert_eq!(result.unwrap_err(), if cancel {
                "MCP_EXECUTION_CANCELLED"
            } else {
                "CLIENT_CAPABILITY_EXECUTION_DEADLINE_EXPIRED"
            });
            assert!(started.elapsed() < Duration::from_secs(1));
            std::fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn frame_limit_applies_before_write_and_during_read() {
        let mut sink = Vec::new();
        assert!(write_stdio_message(&mut sink, &json!({"data":"x".repeat(MCP_MAX_FRAME_BYTES)})).is_err());
        assert!(sink.is_empty());
        let oversized = vec![b'x'; MCP_MAX_FRAME_BYTES + 1];
        assert!(read_stdio_frame(&mut oversized.as_slice()).unwrap_err().contains("exceeds"));
    }

    #[test]
    fn stdio_frame_limit_applies_before_newline_allocation() {
        let mut reader = std::io::Cursor::new(vec![b'x'; MCP_MAX_FRAME_BYTES + 4096]);
        assert!(read_stdio_frame(&mut reader).unwrap_err().contains("exceeds"));
        assert_eq!(reader.position(), (MCP_MAX_FRAME_BYTES + 1) as u64);
    }
}
