from __future__ import annotations

import argparse
import json
import os
import queue
import re
import selectors
import shlex
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import IO, TYPE_CHECKING, Callable, Sequence

from .provisioning import utc_now
from .drivers.launcher import ObservedNativeTermination
from tooling.acceptance.remote_platform import RemotePlatform

if TYPE_CHECKING:
    from tooling.acceptance.transports.ssh import SshTransport


class ProfileLeaseUnavailable(RuntimeError):
    def __init__(self, resource: str, owner: str) -> None:
        self.resource = resource
        self.owner = owner
        detail = f" held by {owner}" if owner else ""
        super().__init__(f"profile lease {resource!r} is already held{detail}")


class RemoteGitSourceLeaseUnavailable(RuntimeError):
    def __init__(self, resource: str, reason: str) -> None:
        self.resource = resource
        self.reason = reason
        super().__init__(
            f"remote source lease {resource!r} is unavailable: {reason}"
        )


def normalize_lease_resource(resource: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9_.-]+", "-", resource.strip()).strip("-")
    if not safe:
        raise ValueError("profile lease resource is required")
    return safe


def lease_path(resource: str) -> Path:
    root = Path(
        os.environ.get(
            "PT_PROFILE_LEASE_DIR",
            str(Path(tempfile.gettempdir()) / "peers-touch-profile-leases"),
        )
    )
    return root / f"{normalize_lease_resource(resource)}.lock"


def _try_file_lock(handle: IO[str]) -> bool:
    if os.name == "nt":
        import msvcrt

        if os.fstat(handle.fileno()).st_size == 0:
            handle.write("\0")
            handle.flush()
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            return False
        return True

    import fcntl

    try:
        fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return False
    return True


def _unlock_file(handle: IO[str]) -> None:
    if os.name == "nt":
        import msvcrt

        handle.seek(0)
        msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
        return

    import fcntl

    fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


class ProfileLease:
    def __init__(self, resource: str, owner: str) -> None:
        self.resource = normalize_lease_resource(resource)
        self.owner = owner.strip() or "unknown"
        self.path = lease_path(self.resource)
        self._handle: IO[str] | None = None

    def acquire(self) -> None:
        if self._handle is not None:
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.touch(exist_ok=True)
        handle = self.path.open("r+", encoding="utf-8")
        if not _try_file_lock(handle):
            handle.seek(1 if os.name == "nt" else 0)
            try:
                metadata = json.load(handle)
            except (json.JSONDecodeError, OSError):
                metadata = {}
            handle.close()
            raise ProfileLeaseUnavailable(
                self.resource,
                str(metadata.get("owner") or ""),
            )

        handle.seek(1 if os.name == "nt" else 0)
        json.dump(
            {
                "resource": self.resource,
                "owner": self.owner,
                "pid": os.getpid(),
                "acquiredAt": utc_now(),
            },
            handle,
            sort_keys=True,
        )
        handle.write("\n")
        handle.truncate()
        handle.flush()
        os.fsync(handle.fileno())
        self._handle = handle

    def release(self) -> None:
        handle = self._handle
        if handle is None:
            return
        self._handle = None
        try:
            _unlock_file(handle)
        finally:
            handle.close()

    def __enter__(self) -> ProfileLease:
        self.acquire()
        return self

    def __exit__(self, *_: object) -> None:
        self.release()

    def __del__(self) -> None:
        # Explicit cleanup reports failures; interpreter teardown is best-effort.
        try:
            self.release()
        except Exception:
            pass


def macos_console_resource() -> str:
    import hashlib
    import platform
    return "macos-gui-session-" + hashlib.sha256(
        f"{platform.node()}:{os.getuid()}".encode(),
    ).hexdigest()[:16]


def native_console_lease_path(resource: str) -> Path:
    return Path("/tmp/peers-touch-console-leases") / f"{resource}.lock"


class NativeConsoleLease(ProfileLease):
    """One machine console, held by its existing Runtime Cell until cleanup."""

    @staticmethod
    def _require_exited(resource: str, process_id: int, label: str) -> None:
        # An absent PID proves that this registered process no longer exists.
        # A reused/live PID is deliberately refused; recovery never signals it.
        try:
            os.kill(process_id, 0)
        except ProcessLookupError:
            return
        except OSError as error:
            raise ProfileLeaseUnavailable(resource, f"{label} exit is unconfirmed") from error
        raise ProfileLeaseUnavailable(resource, f"{label} is still alive")

    @classmethod
    def recover_orphaned(cls, reference: object) -> dict:
        """Close the exact original record after all bound processes exit."""
        resource = macos_console_resource()
        if (
            not isinstance(reference, dict)
            or reference.get("resource") != resource
            or not isinstance(reference.get("owner"), str)
            or not reference["owner"].strip()
            or not isinstance(reference.get("leaseId"), str)
            or not reference["leaseId"]
            or type(reference.get("pid")) is not int
            or reference["pid"] <= 0
            or any(type(reference.get(key)) is not int for key in ("device", "inode"))
        ):
            raise ValueError("Exact original native console reference is required")
        path = native_console_lease_path(resource)
        with path.open("r+", encoding="utf-8") as handle:
            if not _try_file_lock(handle):
                raise ProfileLeaseUnavailable(resource, "original OS lock is still held")
            try:
                stat = os.fstat(handle.fileno())
                identity = (stat.st_dev, stat.st_ino)
                if identity != (reference["device"], reference["inode"]):
                    raise ProfileLeaseUnavailable(resource, "original file identity changed")
                record = json.load(handle)
                if (
                    not isinstance(record, dict)
                    or record.get("reference") != reference
                    or record.get("state") not in {"ACTIVE", "CLEANUP_FAILED"}
                    or not isinstance(record.get("actors"), dict)
                ):
                    raise ProfileLeaseUnavailable(resource, "original cleanup is unconfirmed")
                cls._require_exited(resource, reference["pid"], "original owner")
                actors = record["actors"]
                for actor, binding in actors.items():
                    if (
                        not isinstance(actor, str) or not actor
                        or not isinstance(binding, dict) or set(binding) != {"pid"}
                        or type(binding["pid"]) is not int or binding["pid"] <= 0
                    ):
                        raise ProfileLeaseUnavailable(resource, "original actor cleanup is unconfirmed")
                    cls._require_exited(resource, binding["pid"], f"original actor {actor}")
                current = path.stat()
                if (current.st_dev, current.st_ino) != identity:
                    raise ProfileLeaseUnavailable(resource, "original path identity changed")
                recovered = {
                    **record,
                    "state": "CLEANED",
                    "actors": {},
                    "recovery": {
                        "previousState": record["state"],
                        "exitedActors": actors,
                        "recoveredAt": utc_now(),
                        "recoveredByPid": os.getpid(),
                    },
                }

                def persist(value: dict) -> None:
                    handle.seek(0)
                    json.dump(value, handle, sort_keys=True)
                    handle.truncate()
                    handle.flush()
                    os.fsync(handle.fileno())

                try:
                    persist(recovered)
                except BaseException:
                    # A failed durable write cannot certify cleanup.
                    persist(record)
                    raise
                return recovered
            finally:
                _unlock_file(handle)

    @classmethod
    def require_cleaned(cls, reference: object) -> None:
        """Read the original durable cleanup before retiring its Cell state."""
        if not isinstance(reference, dict) or reference.get("resource") != macos_console_resource():
            raise ProfileLeaseUnavailable(macos_console_resource(), "original cleanup reference is missing")
        path = native_console_lease_path(reference["resource"])
        with path.open("r", encoding="utf-8") as handle:
            stat = os.fstat(handle.fileno())
            record = json.load(handle)
            if (
                (stat.st_dev, stat.st_ino) != (reference.get("device"), reference.get("inode"))
                or not isinstance(record, dict) or record.get("reference") != reference
                or record.get("state") != "CLEANED" or record.get("actors") != {}
            ):
                raise ProfileLeaseUnavailable(reference["resource"], "original cleanup is unconfirmed")
            current = path.stat()
            if (current.st_dev, current.st_ino) != (stat.st_dev, stat.st_ino):
                raise ProfileLeaseUnavailable(reference["resource"], "original path identity changed")

    def __init__(self, owner: str, expires_at: float) -> None:
        super().__init__(macos_console_resource(), owner)
        # Profile/worktree overrides cannot split the physical input console.
        self.path = native_console_lease_path(self.resource)
        self.expires_at = expires_at
        self.reference: dict = {}
        self._actors: dict[str, dict] = {}
        self._actor_cleanup: dict[str, Callable[[], None]] = {}
        self._cleanup_state = "ACTIVE"

    def _persist(self) -> None:
        if self._handle is None:
            raise RuntimeError("Native console cleanup no longer owns its lock")
        encoded = json.dumps({
            "reference": self.reference, "state": self._cleanup_state, "actors": self._actors,
        }, sort_keys=True)
        self._handle.seek(0)
        self._handle.write(encoded)
        self._handle.truncate()
        self._handle.flush()
        os.fsync(self._handle.fileno())

    def acquire(self) -> None:
        if self._handle is not None:
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.touch(exist_ok=True)
        handle = self.path.open("r+", encoding="utf-8")
        if not _try_file_lock(handle):
            handle.seek(0)
            existing = handle.read()
            handle.close()
            raise ProfileLeaseUnavailable(self.resource, existing)
        handle.seek(0)
        existing = handle.read()
        if existing:
            try:
                prior = json.loads(existing)
            except ValueError:
                prior = {}
            if not isinstance(prior, dict) or prior.get("state") != "CLEANED" or prior.get("actors") != {}:
                _unlock_file(handle)
                handle.close()
                raise ProfileLeaseUnavailable(self.resource, "native cleanup unconfirmed")
        self._handle = handle
        import secrets
        stat = os.fstat(self._handle.fileno())
        self.reference = {
            "resource": self.resource, "owner": self.owner, "pid": os.getpid(),
            "leaseId": secrets.token_hex(16), "expiresAt": self.expires_at,
            "device": stat.st_dev, "inode": stat.st_ino,
        }
        self._cleanup_state = "ACTIVE"
        self._actors = {}
        self._persist()

    def begin_actor(self, *, cleanup: Callable[[], None] | None = None) -> str:
        """Persist the launch obligation before spawning the original child."""
        import secrets
        actor = secrets.token_hex(16)
        self._actors[actor] = {"pid": None}
        self._persist()
        if cleanup is not None:
            self._actor_cleanup[actor] = cleanup
        return actor

    def bind_actor(self, actor: str, process_id: int) -> None:
        if self._actors.get(actor) != {"pid": None} or type(process_id) is not int or process_id <= 0:
            raise RuntimeError("Native console original launch identity changed")
        self._actors[actor] = {"pid": process_id}
        self._persist()

    def finish_actor(self, actor: str, process: object | None) -> None:
        original = self._actors.get(actor)
        if original is None:
            raise RuntimeError("Native console original launch is missing")
        if process is None:
            if original["pid"] is not None:
                raise RuntimeError("Native console actor exit is unconfirmed")
        else:
            if getattr(process, "pid", None) != original["pid"]:
                raise RuntimeError("Native console original child exit is unconfirmed")
            observation = process.poll()
            if not (
                type(observation) is int
                or (type(observation) is ObservedNativeTermination
                    and observation.process_id == original["pid"])
            ):
                raise RuntimeError("Native console original child exit is unconfirmed")
        del self._actors[actor]
        try:
            self._persist()
        except BaseException:
            self._actors[actor] = original
            raise
        self._actor_cleanup.pop(actor, None)

    def quarantine(self) -> None:
        self._cleanup_state = "CLEANUP_FAILED"
        self._persist()

    def release(self) -> None:
        if self._handle is None:
            return
        try:
            for actor in tuple(self._actors):
                cleanup = self._actor_cleanup.get(actor)
                if cleanup is not None:
                    cleanup()
        except BaseException:
            self.quarantine()
            raise
        if self._actors:
            self.quarantine()
            raise RuntimeError("Native console still owns an unconfirmed original child")
        self._cleanup_state = "CLEANED"
        self._persist()
        super().release()

    def __del__(self) -> None:
        # Interpreter/GC cleanup cannot certify resource cleanup. Preserve a
        # durable fence when the physical flock disappears with its holder.
        try:
            if self._handle is not None:
                self.quarantine()
                ProfileLease.release(self)
        except Exception:
            pass


def verify_native_console_lease(reference: object) -> None:
    """Borrow only a matching, live OS lock; metadata alone grants no input."""
    import fcntl
    if not isinstance(reference, dict) or reference.get("resource") != macos_console_resource():
        raise RuntimeError("Native console lease resource is missing or foreign")
    path = native_console_lease_path(reference["resource"])
    try:
        with path.open("r+", encoding="utf-8") as handle:
            stat = os.fstat(handle.fileno())
            if (stat.st_dev, stat.st_ino) != (reference.get("device"), reference.get("inode")):
                raise RuntimeError("Native console lease inode changed")
            record = json.load(handle)
            if record.get("state") == "CLEANED":
                raise RuntimeError("Native console lease is no longer held")
            if record.get("reference") != reference or record.get("state") != "ACTIVE" or reference.get("expiresAt", 0) <= time.time():
                raise RuntimeError("Native console lease is changed or expired")
            if type(reference.get("pid")) is not int or reference["pid"] <= 0:
                raise RuntimeError("Native console lease holder is invalid")
            os.kill(reference["pid"], 0)
            try:
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return
            fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
            raise RuntimeError("Native console lease is no longer held")
    except (OSError, ValueError) as error:
        raise RuntimeError("Native console lease cannot be verified") from error


def _remote_git_source_lease_payload(resource: str) -> tuple[str, str]:
    normalized_resource = normalize_lease_resource(resource)
    python_script = "\n".join(
        (
            "import os",
            "import pathlib",
            "import signal",
            "import sys",
            "",
            "if os.name == 'nt':",
            "    import msvcrt",
            "",
            "    def try_lock(handle):",
            "        if os.fstat(handle.fileno()).st_size == 0:",
            "            handle.write('\\0')",
            "            handle.flush()",
            "        handle.seek(0)",
            "        try:",
            "            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)",
            "        except OSError:",
            "            return False",
            "        return True",
            "",
            "    def unlock(handle):",
            "        handle.seek(0)",
            "        msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)",
            "else:",
            "    import fcntl",
            "",
            "    def try_lock(handle):",
            "        try:",
            "            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)",
            "        except BlockingIOError:",
            "            return False",
            "        return True",
            "",
            "    def unlock(handle):",
            "        fcntl.flock(handle.fileno(), fcntl.LOCK_UN)",
            "",
            "def read_owner(handle):",
            "    handle.seek(1 if os.name == 'nt' else 0)",
            "    return handle.readline().strip('\\0\\r\\n')",
            "",
            "def write_owner(handle, owner):",
            "    handle.seek(1 if os.name == 'nt' else 0)",
            "    handle.write(owner + '\\n' + str(os.getpid()) + '\\n')",
            "    handle.truncate()",
            "    handle.flush()",
            "    os.fsync(handle.fileno())",
            "",
            "lock_root = pathlib.Path.home() / '.cache/peers-touch/source-leases'",
            "lock_root.mkdir(parents=True, exist_ok=True)",
            "lease_path = lock_root / (sys.argv[1] + '.lock')",
            "lease_path.touch(exist_ok=True)",
            "lease = lease_path.open('r+', encoding='utf-8')",
            "if not try_lock(lease):",
            "    current_owner = read_owner(lease)",
            "    print(f'BLOCKED:lease-held:{current_owner}', flush=True)",
            "    raise SystemExit(73)",
            "write_owner(lease, sys.argv[2])",
            "",
            "def stop(*_args):",
            "    raise SystemExit(0)",
            "",
            "for name in ('SIGHUP', 'SIGINT', 'SIGTERM'):",
            "    signum = getattr(signal, name, None)",
            "    if signum is not None:",
            "        signal.signal(signum, stop)",
            "try:",
            "    print('READY', flush=True)",
            "    sys.stdin.readline()",
            "finally:",
            "    unlock(lease)",
        )
    )
    return python_script, normalized_resource


def _remote_git_source_lease_script(resource: str, owner: str) -> str:
    python_script, normalized_resource = _remote_git_source_lease_payload(
        resource
    )
    return "exec " + shlex.join(
        ["python3", "-c", python_script, normalized_resource, owner]
    )


def source_lease_guarded_argv(
    resource: str, owner: str, argv: Sequence[str],
) -> list[str]:
    """Recheck the actual remote flock and its owner within each SSH operation."""
    script = "\n".join((
        "import fcntl,json,os,pathlib,sys",
        "path = pathlib.Path.home() / '.cache/peers-touch/source-leases' / (sys.argv[1] + '.lock')",
        "def reject():",
        "    print('PT_SOURCE_LEASE_NOT_HELD', file=sys.stderr, flush=True)",
        "    raise SystemExit(74)",
        "try:",
        "    handle = path.open('r+', encoding='utf-8')",
        "except OSError:",
        "    reject()",
        "try:",
        "    fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)",
        "except BlockingIOError:",
        "    if handle.readline().strip() != sys.argv[2]:",
        "        reject()",
        "else:",
        "    fcntl.flock(handle.fileno(), fcntl.LOCK_UN)",
        "    reject()",
        "argv = json.loads(sys.argv[3])",
        "os.execvp(argv[0], argv)",
    ))
    return [
        "python3", "-c", script, normalize_lease_resource(resource), owner,
        json.dumps(list(argv), ensure_ascii=False),
    ]


def _remote_git_source_lease_argv(
    resource: str,
    owner: str,
    remote_platform: RemotePlatform,
) -> list[str]:
    if remote_platform == RemotePlatform.POSIX:
        raise ValueError("POSIX remote leases use the shell-preserving command")
    python_script, normalized_resource = _remote_git_source_lease_payload(
        resource
    )
    return ["python", "-c", python_script, normalized_resource, owner]


def _persistent_remote_git_source_lease_script(
    resource: str,
    owner: str,
    expires_at_epoch: int,
) -> str:
    normalized_resource = normalize_lease_resource(resource)
    python_script = "\n".join(
        (
            "import fcntl",
            "import os",
            "import pathlib",
            "import signal",
            "import sys",
            "import time",
            "",
            "lock_root = pathlib.Path.home() / '.cache/peers-touch/source-leases'",
            "lock_root.mkdir(parents=True, exist_ok=True)",
            "lease_path = lock_root / (sys.argv[2] + '.lock')",
            "lease_path.touch(exist_ok=True)",
            "lease = lease_path.open('r+', encoding='utf-8')",
            "try:",
            "    fcntl.flock(lease.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)",
            "except BlockingIOError:",
            "    lease.seek(0)",
            "    current_owner = lease.readline().strip()",
            "    print(f'BLOCKED:lease-held:{current_owner}', flush=True)",
            "    raise SystemExit(73)",
            "child_pid = os.fork()",
            "if child_pid:",
            "    lease.seek(0)",
            "    lease.truncate()",
            "    lease.write(sys.argv[1] + '\\n' + str(child_pid) + '\\n')",
            "    lease.flush()",
            "    os.fsync(lease.fileno())",
            "    print(f'READY:{child_pid}', flush=True)",
            "    os._exit(0)",
            "os.setsid()",
            "devnull = os.open('/dev/null', os.O_RDWR)",
            "for descriptor in (0, 1, 2):",
            "    os.dup2(devnull, descriptor)",
            "expires_at = int(sys.argv[3])",
            "try:",
            "    while time.time() < expires_at:",
            "        time.sleep(1)",
            "finally:",
            "    fcntl.flock(lease.fileno(), fcntl.LOCK_UN)",
        )
    )
    return "exec " + shlex.join(
        [
            "python3",
            "-c",
            python_script,
            owner,
            normalized_resource,
            str(expires_at_epoch),
        ]
    )


def _persistent_remote_git_source_lease_release_script(
    resource: str,
    owner: str,
) -> str:
    normalized_resource = normalize_lease_resource(resource)
    python_script = "\n".join(
        (
            "import fcntl",
            "import os",
            "import pathlib",
            "import signal",
            "import sys",
            "import time",
            "",
            "lease_path = pathlib.Path.home() / '.cache/peers-touch/source-leases' / (sys.argv[2] + '.lock')",
            "if not lease_path.exists():",
            "    raise SystemExit(0)",
            "lease = lease_path.open('r+', encoding='utf-8')",
            "try:",
            "    fcntl.flock(lease.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)",
            "    lease.seek(0)",
            "    lease.truncate()",
            "    lease.flush()",
            "    os.fsync(lease.fileno())",
            "    fcntl.flock(lease.fileno(), fcntl.LOCK_UN)",
            "    print('RELEASED', flush=True)",
            "    raise SystemExit(0)",
            "except BlockingIOError:",
            "    pass",
            "lease.seek(0)",
            "lines = lease.read().splitlines()",
            "current_owner = lines[0] if lines else ''",
            "if current_owner != sys.argv[1]:",
            "    print(f'BLOCKED:lease-owner-mismatch:{current_owner}', flush=True)",
            "    raise SystemExit(73)",
            "pid = int(lines[1]) if len(lines) > 1 and lines[1].isdigit() else 0",
            "if pid:",
            "    os.kill(pid, signal.SIGTERM)",
            "deadline = time.monotonic() + 10",
            "while time.monotonic() < deadline:",
            "    try:",
            "        fcntl.flock(lease.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)",
            "        lease.seek(0)",
            "        lease.truncate()",
            "        lease.flush()",
            "        os.fsync(lease.fileno())",
            "        fcntl.flock(lease.fileno(), fcntl.LOCK_UN)",
            "        print('RELEASED', flush=True)",
            "        raise SystemExit(0)",
            "    except BlockingIOError:",
            "        time.sleep(0.1)",
            "print('BLOCKED:lease-release-timeout', flush=True)",
            "raise SystemExit(73)",
        )
    )
    return "exec " + shlex.join(
        ["python3", "-c", python_script, owner, normalized_resource]
    )


class RemoteGitSourceLease:
    def __init__(
        self,
        resource: str,
        owner: str,
        *,
        host: str,
        user: str,
        deploy_path: str,
        port: int = 22,
        known_hosts_file: str = "",
        acquire_timeout: float = 15,
        persistent: bool = False,
        expires_at_epoch: int = 0,
        remote_platform: RemotePlatform = RemotePlatform.POSIX,
        reuse_connection: bool = False,
    ) -> None:
        from tooling.acceptance.transports.ssh import SshTarget, SshTransport

        self.resource = normalize_lease_resource(resource)
        self.owner = owner.strip() or "unknown"
        self.host = host.strip()
        self.user = user.strip()
        self.deploy_path = deploy_path.strip()
        self.port = port
        self.known_hosts_file = known_hosts_file.strip()
        self.acquire_timeout = acquire_timeout
        self.persistent = persistent
        self.expires_at_epoch = expires_at_epoch
        self.remote_platform = remote_platform
        if not self.host or not self.user or not self.deploy_path:
            raise ValueError(
                "remote source lease requires host, user, and deploy path"
            )
        self.transport = SshTransport(
            SshTarget(
                host=self.host,
                user=self.user,
                port=port,
                known_hosts_file=known_hosts_file,
                remote_platform=remote_platform,
            ),
            connection_environment={},
        )
        self._process: subprocess.Popen[str] | None = None
        self._acquired = False
        self._socket_root: tempfile.TemporaryDirectory[str] | None = None
        self.reuse_connection = reuse_connection

    @property
    def connection_descriptor(self) -> dict[str, object] | None:
        from tooling.acceptance.transports.ssh import ssh_target_identity

        if self._socket_root is None or self._process is None or not self._acquired:
            return None
        return {
            "target": ssh_target_identity(self.transport.target),
            "pid": self._process.pid,
            "controlPath": str(Path(self._socket_root.name) / "control"),
            "resource": self.resource,
            "owner": self.owner,
        }

    def _command(self) -> list[str]:
        if self.persistent:
            if self.remote_platform != RemotePlatform.POSIX:
                raise ValueError(
                    "persistent Windows source leases are owned by "
                    "the runtime-cell broker"
                )
            remote_command = _persistent_remote_git_source_lease_script(
                self.resource,
                self.owner,
                self.expires_at_epoch,
            )
        elif self.remote_platform == RemotePlatform.POSIX:
            remote_command = _remote_git_source_lease_script(
                self.resource,
                self.owner,
            )
        else:
            remote_command = self.transport.render_remote_argv(
                _remote_git_source_lease_argv(
                    self.resource,
                    self.owner,
                    self.remote_platform,
                )
            )
        prefix = self.transport.command_prefix(
            control_master=(
                Path(self._socket_root.name) / "control"
                if self._socket_root is not None else None
            ),
        )
        return [
            *prefix,
            self.transport.target.destination,
            remote_command,
        ]

    @staticmethod
    def _close_streams(process: subprocess.Popen[str]) -> None:
        for stream in (process.stdout, process.stderr):
            if stream is not None:
                stream.close()

    @staticmethod
    def _stop_process(process: subprocess.Popen[str]) -> None:
        if process.stdin is not None and not process.stdin.closed:
            process.stdin.close()
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)

    def acquire(self) -> None:
        if self._process is not None or self._acquired:
            return
        if self.reuse_connection:
            if os.name != "posix" or self.persistent or self.remote_platform != RemotePlatform.POSIX:
                raise ValueError("connection reuse requires a live POSIX-local source lease")
            self._socket_root = tempfile.TemporaryDirectory(prefix="pt-ssh-", dir="/tmp")
        started = time.monotonic()
        try:
            self._acquire()
            if self._socket_root is not None:
                from tooling.acceptance.transports.ssh import SSH_CONNECTIONS_ENV, SshTransport

                descriptor = self.connection_descriptor
                remaining = self.acquire_timeout - (time.monotonic() - started)
                if remaining <= 0:
                    raise RemoteGitSourceLeaseUnavailable(
                        self.resource, "SSH connection check exceeded lease acquisition deadline",
                    )
                SshTransport(
                    self.transport.target,
                    connection_environment={SSH_CONNECTIONS_ENV: json.dumps([descriptor])},
                ).command_prefix(
                    timeout=min(remaining, 2),
                )
        except BaseException:
            process = self._process
            self._process = None
            self._acquired = False
            try:
                if process is not None:
                    self._stop_process(process)
                    self._close_streams(process)
            finally:
                self._remove_socket_root()
            raise

    def _remove_socket_root(self) -> None:
        directory = self._socket_root
        self._socket_root = None
        if directory is not None:
            directory.cleanup()

    def _acquire(self) -> None:
        if self.persistent and self.expires_at_epoch <= int(time.time()):
            raise ValueError(
                "persistent remote source lease requires a future expiry"
            )
        try:
            process = subprocess.Popen(
                self._command(),
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                start_new_session=True,
            )
        except OSError as error:
            raise RemoteGitSourceLeaseUnavailable(
                self.resource,
                f"cannot start SSH lease process: {error}",
            ) from error
        self._process = process
        if process.stdout is None:
            self._stop_process(process)
            self._close_streams(process)
            raise RemoteGitSourceLeaseUnavailable(
                self.resource,
                "SSH stdout pipe was not created",
            )

        deadline = time.monotonic() + self.acquire_timeout
        if os.name == "nt":
            responses: queue.Queue[str] = queue.Queue(maxsize=1)
            reader = threading.Thread(
                target=lambda: responses.put(process.stdout.readline().strip()),
                daemon=True,
            )
            reader.start()
            response = ""
            while time.monotonic() < deadline:
                try:
                    response = responses.get(
                        timeout=min(0.1, max(0.0, deadline - time.monotonic()))
                    )
                    break
                except queue.Empty:
                    if process.poll() is not None:
                        break
        else:
            selector = selectors.DefaultSelector()
            selector.register(process.stdout, selectors.EVENT_READ)
            response = ""
            try:
                while time.monotonic() < deadline:
                    if selector.select(timeout=0.1):
                        response = process.stdout.readline().strip()
                        break
                    if process.poll() is not None:
                        break
            finally:
                selector.close()

        if response == "READY" and process.poll() is None and not self.persistent:
            self._process = process
            self._acquired = True
            return
        if self.persistent and response.startswith("READY:"):
            try:
                int(response.removeprefix("READY:"))
                returncode = process.wait(timeout=10)
            except (ValueError, subprocess.TimeoutExpired):
                returncode = -1
            if returncode == 0:
                self._close_streams(process)
                self._process = None
                self._acquired = True
                return

        self._stop_process(process)
        stderr = (
            process.stderr.read().strip()
            if process.stderr is not None
            else ""
        )
        self._close_streams(process)
        detail = response or stderr or "SSH lease handshake timed out"
        if detail.startswith("BLOCKED:lease-held:"):
            current_owner = detail.removeprefix("BLOCKED:lease-held:")
            detail = (
                f"deployment worktree is held by {current_owner}"
                if current_owner
                else "deployment worktree lease is already held"
            )
        elif detail == "BLOCKED:index-lock-exists":
            detail = "deployment worktree already has .git/index.lock"
        elif detail == "BLOCKED:not-a-git-worktree":
            detail = "deployment path is not a Git worktree"
        raise RemoteGitSourceLeaseUnavailable(self.resource, detail)

    def attach_persistent(self) -> None:
        if not self.persistent:
            raise ValueError(
                "only persistent remote source leases can be attached"
            )
        self._acquired = True

    def release(self) -> None:
        try:
            self._release()
        finally:
            self._remove_socket_root()

    def _release(self) -> None:
        if self.persistent:
            if not self._acquired:
                return
            completed = subprocess.run(
                [
                    *self.transport.command_prefix(),
                    self.transport.target.destination,
                    _persistent_remote_git_source_lease_release_script(
                        self.resource,
                        self.owner,
                    ),
                ],
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            if completed.returncode != 0:
                detail = completed.stdout.strip() or completed.stderr.strip()
                raise RuntimeError(
                    f"remote source lease {self.resource!r} cleanup failed: "
                    f"{detail or f'exit {completed.returncode}'}"
                )
            self._acquired = False
            return
        process = self._process
        if process is None:
            return
        self._process = None
        self._acquired = False
        exited_early = process.poll() is not None
        if process.stdin is not None and not process.stdin.closed:
            process.stdin.close()
        try:
            returncode = process.wait(timeout=10)
        except subprocess.TimeoutExpired as error:
            self._stop_process(process)
            self._close_streams(process)
            raise RuntimeError(
                f"remote source lease {self.resource!r} did not release"
            ) from error

        stderr = (
            process.stderr.read().strip()
            if process.stderr is not None
            else ""
        )
        self._close_streams(process)
        if exited_early:
            raise RuntimeError(
                f"remote source lease {self.resource!r} exited before cleanup"
            )
        if returncode != 0:
            raise RuntimeError(
                f"remote source lease {self.resource!r} cleanup failed: "
                f"{stderr or f'exit {returncode}'}"
            )

    def __enter__(self) -> RemoteGitSourceLease:
        self.acquire()
        return self

    def __exit__(self, *_: object) -> None:
        self.release()

    def __del__(self) -> None:
        if self.persistent:
            return
        try:
            self.release()
        except Exception:
            pass


def run_with_lease(
    resource: str,
    owner: str,
    command: Sequence[str],
) -> int:
    if not command:
        raise ValueError("lease command is required")
    with ProfileLease(resource, owner):
        completed = subprocess.run(command, check=False)
    return completed.returncode


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--resource", required=True)
    parser.add_argument("--owner", required=True)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = list(args.command)
    if command and command[0] == "--":
        command = command[1:]
    try:
        return run_with_lease(args.resource, args.owner, command)
    except ProfileLeaseUnavailable as error:
        sys.stderr.write(f"BLOCKED: {error}\n")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
