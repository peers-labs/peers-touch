import subprocess

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "provisioners"))

import mobile_physical_identity as mpi  # noqa: E402


def _completed(stdout=""):
    return subprocess.CompletedProcess(args=[], returncode=0, stdout=stdout, stderr="")


def test_check_reports_ready_when_all_present(monkeypatch):
    def fake_run(cmd, timeout=20):
        joined = " ".join(cmd)
        if "list devices" in joined:
            return _completed("00008150-0012404C36C0401C connected")
        if "driver list" in joined:
            return _completed("xcuitest installed")
        if "info apps" in joined:
            return _completed("com.peers.touch.acceptance.WebDriverAgentRunner")
        return _completed()

    monkeypatch.setattr(mpi, "_run", fake_run)
    monkeypatch.setattr(mpi.shutil, "which", lambda name: "/opt/homebrew/bin/appium" if name == "appium" else "/usr/bin/xcrun")
    result = mpi.check_environment("00008150-0012404C36C0401C")
    assert result.device_visible is True
    assert result.xcuitest_driver is True
    assert result.wda_runner_installed is True
    assert result.ready is True
    assert result.blockers == []


def test_check_fails_closed_without_wda(monkeypatch):
    def fake_run(cmd, timeout=20):
        joined = " ".join(cmd)
        if "list devices" in joined:
            return _completed("udid connected")
        if "driver list" in joined:
            return _completed("xcuitest")
        if "info apps" in joined:
            return _completed("com.peers.touch.mobile")
        return _completed()

    monkeypatch.setattr(mpi, "_run", fake_run)
    monkeypatch.setattr(mpi.shutil, "which", lambda name: "/appium" if name == "appium" else "/xcrun")
    result = mpi.check_environment("udid")
    assert result.ready is False
    assert any("WebDriverAgentRunner" in b for b in result.blockers)


def test_login_blocked_returns_manual_fallback(monkeypatch):
    monkeypatch.setattr(mpi, "check_environment", lambda udid: mpi.CheckResult(
        udid=udid, device_visible=True, appium_cli="/a", xcuitest_driver=True,
        wda_runner_installed=False, ready=False, blockers=["wda missing"]))
    out = mpi.login("udid", "http://h", "alice@p.t", "1")
    assert out["status"] == "BLOCKED"
    assert "alice@p.t" in out["manual_fallback"]
