"""Owned virtual X11 equipment for local development, never formal Cell proof."""
from __future__ import annotations

import os
import re
import select
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from tooling.acceptance.core.errors import DriverError


class LocalX11Session:
    def __init__(self) -> None:
        for command in ("Xvfb", "openbox", "dbus-daemon", "gdbus", "gnome-keyring-daemon"):
            if shutil.which(command) is None:
                raise DriverError(f"Local Linux development requires {command}")
        portal_commands = {
            "org.freedesktop.impl.portal.desktop.gtk": "/usr/libexec/xdg-desktop-portal-gtk",
            "org.freedesktop.portal.Desktop": "/usr/libexec/xdg-desktop-portal",
        }
        for command in portal_commands.values():
            if not os.access(command, os.X_OK):
                raise DriverError(f"Local Linux development requires {command}")
        self._root = tempfile.TemporaryDirectory(prefix="peers-native-x11-")
        self._log = (Path(self._root.name) / "display.log").open("wb")
        self._processes: list[subprocess.Popen] = []
        self._bus_owners: dict[str, subprocess.Popen] = {}
        self.display_name = ""
        environment = {
            key: value for key, value in os.environ.items()
            if key not in {
                "LD_LIBRARY_PATH", "LD_PRELOAD", "DISPLAY", "XAUTHORITY",
                "DBUS_SESSION_BUS_ADDRESS", "DBUS_SESSION_BUS_PID",
                "DBUS_STARTER_ADDRESS", "DBUS_STARTER_BUS_TYPE", "GNOME_KEYRING_CONTROL",
            }
        }
        read_fd, write_fd = os.pipe()
        try:
            server = subprocess.Popen(
                ("Xvfb", "-displayfd", str(write_fd), "-screen", "0", "1920x1080x24",
                 "-nolisten", "tcp", "-noreset"),
                env=environment, pass_fds=(write_fd,),
                stdout=self._log, stderr=subprocess.STDOUT, start_new_session=True,
            )
            self._processes.append(server)
            os.close(write_fd)
            write_fd = -1
            if not select.select([read_fd], [], [], 10)[0]:
                raise DriverError("Owned X11 server did not publish a display")
            number = os.read(read_fd, 32).decode("ascii").strip()
            if not number.isdecimal() or server.poll() is not None:
                raise DriverError("Owned X11 server returned an invalid display")
            self.display_name = f":{number}"
            runtime_root = Path(self._root.name) / "runtime"
            runtime_root.mkdir(mode=0o700)
            config_root = Path(self._root.name) / "config"
            portal_config = config_root / "xdg-desktop-portal"
            portal_config.mkdir(parents=True)
            (portal_config / "portals.conf").write_text(
                "[preferred]\ndefault=gtk\n", encoding="utf-8",
            )
            self._session_environment = {
                "DISPLAY": self.display_name, "XAUTHORITY": "", "GDK_BACKEND": "x11",
                "XDG_RUNTIME_DIR": str(runtime_root),
                "DBUS_SESSION_BUS_ADDRESS": f"unix:path={runtime_root / 'bus'}",
            }
            environment.update(self._session_environment)
            self._environment = environment
            # No activation directories: every long-lived session service is
            # launched and reaped by this owner, never by the shared host bus.
            bus_config = Path(self._root.name) / "bus.conf"
            bus_config.write_text(
                "<busconfig><type>session</type>"
                f"<listen>{self._session_environment['DBUS_SESSION_BUS_ADDRESS']}</listen>"
                "<auth>EXTERNAL</auth><policy context=\"default\">"
                "<allow own=\"*\"/><allow send_destination=\"*\"/>"
                "<allow receive_sender=\"*\"/></policy></busconfig>",
                encoding="utf-8",
            )
            bus = self._spawn(
                ("dbus-daemon", "--nofork", f"--config-file={bus_config}"), environment,
            )
            self._bus_owners["org.freedesktop.DBus"] = bus
            self._wait_for_bus_name("org.freedesktop.DBus", bus)
            manager = subprocess.Popen(
                ("openbox", "--sm-disable"),
                env=environment,
                stdout=self._log, stderr=subprocess.STDOUT, start_new_session=True,
            )
            self._processes.append(manager)
            self._manager = manager
            deadline = time.monotonic() + 10
            while True:
                if server.poll() is not None or manager.poll() is not None:
                    raise DriverError("Owned X11 equipment exited during preparation")
                if self._manager_is_ready(manager.pid):
                    break
                if time.monotonic() >= deadline:
                    raise DriverError("Owned X11 window manager did not become ready")
                time.sleep(0.05)
            portal_environment = {
                **environment, "XDG_CONFIG_HOME": str(config_root),
                "XDG_CURRENT_DESKTOP": "GNOME",
            }
            self._environment = portal_environment
            keyring_home = Path(self._root.name) / "home"
            keyring_home.mkdir(mode=0o700)
            keyring_data = keyring_home / ".local" / "share"
            keyring_data.mkdir(parents=True, mode=0o700)
            keyring_control = runtime_root / "keyring"
            keyring = self._spawn(
                ("gnome-keyring-daemon", "--foreground", "--unlock", "--components=secrets",
                 f"--control-directory={keyring_control}"),
                {**portal_environment, "HOME": str(keyring_home), "XDG_DATA_HOME": str(keyring_data)},
                startup_input=b"\n",
            )
            self._bus_owners["org.freedesktop.secrets"] = keyring
            self._wait_for_bus_name("org.freedesktop.secrets", keyring)
            if not self._keyring_is_unlocked():
                raise DriverError("Owned desktop keyring did not become unlocked")
            for name, command in portal_commands.items():
                process = self._spawn((command,), portal_environment)
                self._bus_owners[name] = process
                self._wait_for_bus_name(name, process)
            if self._file_chooser_version() <= 0:
                raise DriverError("Owned file portal did not expose FileChooser")
        except Exception:
            self.close()
            raise
        finally:
            os.close(read_fd)
            if write_fd >= 0:
                os.close(write_fd)

    def _spawn(
        self, command: tuple[str, ...], environment: dict[str, str],
        *, startup_input: bytes | None = None,
    ) -> subprocess.Popen:
        process = subprocess.Popen(
            command, env=environment, stdout=self._log,
            stdin=subprocess.PIPE if startup_input is not None else subprocess.DEVNULL,
            stderr=subprocess.STDOUT, start_new_session=True,
        )
        self._processes.append(process)
        if startup_input is not None:
            assert process.stdin is not None
            try:
                process.stdin.write(startup_input)
            finally:
                process.stdin.close()
        return process

    def _bus_call(
        self, destination: str, path: str, method: str, *arguments: str,
        timeout: float = 2,
    ) -> str:
        result = subprocess.run(
            ("gdbus", "call", "--address",
             self._session_environment["DBUS_SESSION_BUS_ADDRESS"],
             "--dest", destination, "--object-path", path,
             "--method", method, *arguments),
            env=self._environment,
            capture_output=True, text=True, timeout=timeout,
        )
        return result.stdout.strip() if result.returncode == 0 else ""

    def _bus_owner_pid(self, name: str, *, timeout: float = 2) -> int:
        reply = self._bus_call(
            "org.freedesktop.DBus", "/org/freedesktop/DBus",
            "org.freedesktop.DBus.GetConnectionUnixProcessID", name, timeout=timeout,
        )
        match = re.fullmatch(r"\(uint32 ([0-9]+),\)", reply)
        return int(match[1]) if match else 0

    def _wait_for_bus_name(self, name: str, process: subprocess.Popen) -> None:
        deadline = time.monotonic() + 10
        while True:
            if any(item.poll() is not None for item in self._processes):
                raise DriverError("Owned desktop session service exited during preparation")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise DriverError(f"Owned desktop session service did not become ready: {name}")
            try:
                if self._bus_owner_pid(name, timeout=min(2, remaining)) == process.pid:
                    return
            except subprocess.TimeoutExpired:
                pass
            time.sleep(min(0.05, max(0, deadline - time.monotonic())))

    def _file_chooser_version(self) -> int:
        reply = self._bus_call(
            "org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
            "org.freedesktop.DBus.Properties.Get",
            "org.freedesktop.portal.FileChooser", "version",
        )
        match = re.fullmatch(r"\(<uint32 ([0-9]+)>,\)", reply)
        return int(match[1]) if match else 0

    def _keyring_is_unlocked(self) -> bool:
        reply = self._bus_call(
            "org.freedesktop.secrets", "/org/freedesktop/secrets",
            "org.freedesktop.Secret.Service.ReadAlias", "default",
        )
        match = re.fullmatch(r"\(objectpath '(/org/freedesktop/secrets/collection/[^']+)',\)", reply)
        return bool(match) and self._bus_call(
            "org.freedesktop.secrets", match[1],
            "org.freedesktop.DBus.Properties.Get", "org.freedesktop.Secret.Collection", "Locked",
        ) == "(<false>,)"

    def _manager_is_ready(self, process_id: int) -> bool:
        from Xlib.display import Display

        display = Display(self.display_name)
        try:
            atom = display.intern_atom("_NET_SUPPORTING_WM_CHECK")
            result = display.screen().root.get_full_property(atom, 0)
            if result is None or len(result.value) != 1:
                return False
            window = display.create_resource_object("window", int(result.value[0]))
            check = window.get_full_property(atom, 0)
            name = window.get_full_property(display.intern_atom("_NET_WM_NAME"), 0)
            # Openbox's EWMH support window has no _NET_WM_PID. Verify its
            # self-reference and the owned process's actual display instead.
            environment = Path(f"/proc/{process_id}/environ").read_bytes().split(b"\0")
            return (
                check is not None and list(check.value) == list(result.value)
                and name is not None and name.value == b"Openbox"
                and f"DISPLAY={self.display_name}".encode() in environment
            )
        finally:
            display.close()

    def identity(self) -> dict[str, object]:
        if len(self._processes) != 6 or any(p.poll() is not None for p in self._processes):
            raise DriverError("Owned local X11 equipment is no longer live")
        if not self._manager_is_ready(self._manager.pid):
            raise DriverError("Owned local X11 window manager identity changed")
        for name, process in self._bus_owners.items():
            if self._bus_owner_pid(name) != process.pid:
                raise DriverError("Owned desktop session bus identity changed")
            if name != "org.freedesktop.DBus":
                environment = Path(f"/proc/{process.pid}/environ").read_bytes().split(b"\0")
                if any(
                    f"{key}={value}".encode() not in environment
                    for key, value in self._session_environment.items()
                ):
                    raise DriverError("Owned file portal environment changed")
        version = self._file_chooser_version()
        if version <= 0:
            raise DriverError("Owned file portal lost FileChooser")
        if not self._keyring_is_unlocked():
            raise DriverError("Owned desktop keyring is no longer unlocked")
        return {
            "display": self.display_name,
            "xserverPid": self._processes[0].pid,
            "windowManagerPid": self._manager.pid,
            "sessionBusPid": self._bus_owners["org.freedesktop.DBus"].pid,
            "keyringPid": self._bus_owners["org.freedesktop.secrets"].pid,
            "filePortalBackendPid": self._bus_owners["org.freedesktop.impl.portal.desktop.gtk"].pid,
            "filePortalPid": self._bus_owners["org.freedesktop.portal.Desktop"].pid,
            "fileChooserVersion": version,
            "isolationKind": "isolated-xvfb-development",
        }

    def environment(self) -> dict[str, str]:
        self.identity()
        return dict(self._session_environment)

    def close(self) -> dict[str, object]:
        pids = [process.pid for process in self._processes]
        errors: list[str] = []
        for process in reversed(self._processes):
            try:
                if process.poll() is None:
                    process.terminate()
                try:
                    process.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=3)
            except (OSError, subprocess.TimeoutExpired) as error:
                errors.append(f"{type(error).__name__}: owned display process {process.pid}")
        released = all(process.poll() is not None for process in self._processes)
        if released:
            self._log.close()
            try:
                self._root.cleanup()
            except OSError as error:
                errors.append(f"{type(error).__name__}: owned display files")
        return {"pids": pids, "released": released and not errors, "errors": errors}
