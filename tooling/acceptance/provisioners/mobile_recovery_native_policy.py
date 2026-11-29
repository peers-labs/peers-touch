"""Qualify native input producers for the original Mobile Recovery owner."""
from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path
from typing import Any, Mapping

from tooling.acceptance.core import ProvisioningError


def prepare_recovery_wda(*, source: Path, destination: Path) -> dict[str, Any]:
    """Stage one isolated copy; never change the machine's shared driver."""
    if not source.is_dir() or destination.exists():
        raise ProvisioningError("Recovery WDA source or isolated destination is invalid")
    shutil.copytree(
        source, destination,
        ignore=shutil.ignore_patterns("node_modules", "build", ".git", "DerivedData"),
    )
    library = destination / "WebDriverAgentLib"
    typing = library / "Categories/XCUIElement+FBTyping.m"
    value = typing.read_text()
    start = value.index("  NSString *name = text.length <= MAX_TEXT_ABBR_LEN")
    end = value.index("  XCSynthesizedEventRecord *eventRecord", start)
    if value.count("shouldRedact:NO") != 1:
        raise ProvisioningError("Recovery WDA text-event producer changed")
    value = value[:start] + '  NSString *name = @"Native secure input";\n' + value[end:]
    typing.write_text(value.replace("shouldRedact:NO", "shouldRedact:YES"))

    # Suppress NSLog arguments before evaluation in every original producer.
    prefix = (
        '#import <Foundation/Foundation.h>\n'
        '#define NSLog(...) ((void)0)\n'
        '#define NSLogv(...) ((void)0)\n'
    )
    for file in library.rglob("*.m"):
        value = file.read_text()
        if "NSLog(" in value or "NSLogv(" in value:
            file.write_text(prefix + value)

    decorator = library / "Utilities/FBDebugLogDelegateDecorator.m"
    value = decorator.read_text()
    start = value.index("- (void)logDebugMessage:(NSString *)logEntry\n{")
    end = value.index("\n@end", start)
    decorator.write_text(
        value[:start] + "- (void)logDebugMessage:(NSString *)logEntry\n"
        "{\n  // Do not forward input or element descriptions to XCTest logs.\n}\n" + value[end:]
    )
    server = library / "Routing/FBWebServer.m"
    value = server.read_text()
    if value.count("  [self initScreenshotsBroadcaster];") != 1:
        raise ProvisioningError("Recovery WDA automatic screenshot producer changed")
    server.write_text(value.replace("  [self initScreenshotsBroadcaster];", ""))
    runner = destination / "WebDriverAgentRunner/UITestingUITests.m"
    value = runner.read_text()
    start = value.index('  if (NSProcessInfo.processInfo.environment[@"ENABLE_AUTOMATIC_SCREEN_RECORDINGS"])')
    end = value.index("  [super setUp];", start)
    runner.write_text(
        value[:start] + "  [FBConfiguration disableScreenRecordings];\n"
        "  [FBConfiguration disableScreenshots];\n" + value[end:]
    )
    # This digest is compiled into the original status response. It identifies
    # the staged policy; runtime admission also checks current staged bytes.
    files = {str(file.relative_to(destination)): hashlib.sha256(file.read_bytes()).hexdigest()
             for file in sorted(destination.rglob("*")) if file.is_file()}
    digest = hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()
    status = library / "Commands/FBSessionCommands.m"
    value = status.read_text()
    if value.count('      @"ready" : @YES,') != 1:
        raise ProvisioningError("Recovery WDA status producer changed")
    status.write_text(value.replace(
        '      @"ready" : @YES,',
        '      @"ready" : @YES,\n' + f'      @"ptNativeInputPolicy" : @"{digest}",',
    ))
    files[str(status.relative_to(destination))] = hashlib.sha256(status.read_bytes()).hexdigest()
    return {"digest": digest, "root": str(destination), "files": files}


def verify_recovery_wda_sources(policy: Mapping[str, Any]) -> None:
    root = Path(policy["root"])
    files = policy["files"]
    actual = {str(file.relative_to(root)): hashlib.sha256(file.read_bytes()).hexdigest()
              for file in sorted(root.rglob("*")) if file.is_file()
              and not any(part in {"build", "node_modules", "DerivedData"} for part in file.relative_to(root).parts)}
    if actual != files:
        raise ProvisioningError("Recovery WDA policy source changed after preparation")


def verify_recovery_wda_runtime(session: Any) -> dict[str, Any]:
    """Check the compiled producer on the original session's bound WDA port."""
    from tooling.acceptance.gates.mobile.simulator_e2e import UrllibAppiumTransport

    policy = session.ios_native_policy
    if not session.session_id or session.platform != "ios" or not policy:
        raise ProvisioningError("Recovery WDA has no original native session binding")
    verify_recovery_wda_sources(policy)
    port = session.ports.get("wda-local")
    if type(port) is not int or not 0 < port < 65536:
        raise ProvisioningError("Recovery WDA has no original local port binding")
    transport = UrllibAppiumTransport(f"http://127.0.0.1:{port}", timeout_seconds=10)
    transport.execution_guard = session.execution_guard
    transport.cancel_native_io = session.transport.cancel_native_io
    status = transport.request("GET", "/status")
    if (
        not isinstance(status, Mapping) or status.get("ready") is not True
        or status.get("ptNativeInputPolicy") != policy["digest"]
    ):
        raise ProvisioningError("Running Recovery WDA does not match its staged input policy")
    verify_recovery_wda_sources(policy)
    return {"compiledPolicyDigest": policy["digest"], "runningProducerChecked": True}
