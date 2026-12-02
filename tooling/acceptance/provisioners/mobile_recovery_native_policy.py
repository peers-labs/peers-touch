"""Qualify native input producers for the original Mobile Recovery owner."""
from __future__ import annotations

import hashlib
import json
import plistlib
import re
import shutil
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Mapping

from tooling.acceptance.core import ProvisioningError


# Compiled into the existing WDA library, never a replacement XCTest binary.
# XCTest formats _XCINFLog arguments before invoking its debug delegate.
# Interpose the imported diagnostic producers and replace XCTestLog's
# diagnostic-only formatters, retaining the actual input/event path.
_XCTEST_INPUT_POLICY = r'''
#import <Foundation/Foundation.h>
#import <dlfcn.h>
#import <objc/runtime.h>
#import <objc/message.h>
#import "XCTestConfiguration.h"
extern void _XCINFLog(id format, ...);
extern void _XCINFLogSwift(void);
extern void _XCTASLog(id format, ...);
static NSUInteger PTDiagnosticCalls;
static NSUInteger PTDiagnosticFormatting;
static BOOL PTDiagnosticProbePassed;
static void PTDiscardNativeLog(id format, ...) { PTDiagnosticCalls++; }
static void PTDiscardSwiftLog(void) { PTDiagnosticCalls++; }
static void PTDiscardTestLog(id object, SEL selector, id format, ...) { PTDiagnosticCalls++; }
__attribute__((used)) static struct {
  const void *replacement;
  const void *original;
} PTNativeLogInterpositions[] __attribute__((section("__DATA,__interpose"))) = {
  {(const void *)PTDiscardNativeLog, (const void *)_XCINFLog},
  {(const void *)PTDiscardSwiftLog, (const void *)_XCINFLogSwift},
  {(const void *)PTDiscardNativeLog, (const void *)_XCTASLog},
};
@interface PTNativeDiagnosticSentinel : NSObject
@end
@implementation PTNativeDiagnosticSentinel
- (NSString *)description { PTDiagnosticFormatting++; return @"Synthetic diagnostic"; }
@end
static void PTPrepareNativeDiagnostics(void)
{
  Class logger = NSClassFromString(@"XCTestLog");
  SEL selectors[] = {sel_registerName("testLogWithFormat:"),
                     sel_registerName("testLogWithFormat:arguments:")};
  for (NSUInteger index = 0; index < 2; index++) {
    Method method = class_getInstanceMethod(logger, selectors[index]);
    NSCAssert(method != NULL, @"Original XCTest diagnostic formatter is unavailable");
    class_replaceMethod(logger, selectors[index], (IMP)PTDiscardTestLog,
                        method_getTypeEncoding(method));
  }
  id configuration = XCTestConfiguration.activeTestConfiguration;
  NSCAssert([configuration respondsToSelector:@selector(setReportActivities:)]
            && [configuration respondsToSelector:@selector(setEmitOSLogs:)],
            @"Original XCTest output configuration is unavailable");
  [configuration setReportActivities:NO];
  [configuration setEmitOSLogs:NO];
  [[NSUserDefaults standardUserDefaults] setBool:NO forKey:@"XCTEmitOSLogs"];
}
id PTNativeDiagnosticProbeSentinel(void) { return [PTNativeDiagnosticSentinel new]; }
NSUInteger PTNativeDiagnosticProbeCount(void) { return PTDiagnosticCalls; }
void PTCompleteNativeDiagnosticProbe(NSUInteger before)
{
  PTDiagnosticProbePassed = PTDiagnosticCalls >= before + 3
                            && PTDiagnosticFormatting == 0;
  NSCAssert(PTDiagnosticProbePassed, @"Native diagnostic suppression did not precede formatting");
}
NSDictionary *PTNativeXCTestPolicy(void)
{
  Class logger = NSClassFromString(@"XCTestLog");
  BOOL formatters = YES;
  for (NSString *name in @[@"testLogWithFormat:", @"testLogWithFormat:arguments:"]) {
    Method method = class_getInstanceMethod(logger, NSSelectorFromString(name));
    formatters = formatters && method && method_getImplementation(method) == (IMP)PTDiscardTestLog;
  }
  id configuration = XCTestConfiguration.activeTestConfiguration;
  return @{@"suppressionBeforeFormatting": @((BOOL)(PTDiagnosticProbePassed && formatters)),
           @"diagnosticFormatting": @(PTDiagnosticFormatting),
           @"suppressedDiagnosticCalls": @(PTDiagnosticCalls),
           @"reportActivities": @([configuration reportActivities]),
           @"emitOSLogs": @([configuration emitOSLogs])};
}
NSString *PTNativeLibraryExecutable(void)
{
  Dl_info image;
  if (!dladdr((const void *)PTNativeXCTestPolicy, &image) || !image.dli_fname) {
    return @"";
  }
  return [NSString stringWithUTF8String:image.dli_fname] ?: @"";
}
'''

# dyld excludes the interposing image's own symbol bindings. Exercise the
# original imported producers from WDA's existing XCTest runner image.
_XCTEST_RUNNER_PROBE = r'''
#import <Foundation/Foundation.h>
extern void _XCINFLog(id format, ...);
extern void _XCTASLog(id format, ...);
extern id PTNativeDiagnosticProbeSentinel(void);
extern NSUInteger PTNativeDiagnosticProbeCount(void);
extern void PTCompleteNativeDiagnosticProbe(NSUInteger before);
@protocol PTNativeDiagnosticLogger
- (void)testLogWithFormat:(NSString *)format, ...;
@end
static void PTProbeNativeDiagnostics(void)
{
  id sentinel = PTNativeDiagnosticProbeSentinel();
  NSUInteger before = PTNativeDiagnosticProbeCount();
  _XCINFLog(@"%@", sentinel);
  _XCTASLog(@"%@", sentinel);
  id<PTNativeDiagnosticLogger> log = [NSClassFromString(@"XCTestLog") new];
  [log testLogWithFormat:@"%@", sentinel];
  PTCompleteNativeDiagnosticProbe(before);
}
'''


def _suppress_wda_log_expressions(value: str) -> str:
    """Remove the original void logger messages before their arguments evaluate."""
    pattern = re.compile(r"\[FBLogger\s+(?:verboseLog|logFmt|log)\s*:")
    spans = []
    for match in pattern.finditer(value):
        # A nested logging message is covered by its enclosing replacement.
        if spans and match.start() < spans[-1][1]:
            continue
        index, depth, quote = match.start(), 0, None
        while index < len(value):
            char = value[index]
            if quote:
                if char == "\\":
                    index += 2
                    continue
                if char == quote:
                    quote = None
            elif char in {'"', "'"}:
                quote = char
            elif value.startswith("/*", index):
                end = value.find("*/", index + 2)
                if end < 0:
                    raise ProvisioningError("Recovery WDA log producer has an unterminated comment")
                index = end + 2
                continue
            elif value.startswith("//", index):
                end = value.find("\n", index + 2)
                index = len(value) if end < 0 else end
                continue
            elif char == "[":
                depth += 1
            elif char == "]":
                depth -= 1
                if depth == 0:
                    spans.append((match.start(), index + 1))
                    break
            index += 1
        else:
            raise ProvisioningError("Recovery WDA log producer has an unterminated message")
    for start, end in reversed(spans):
        value = value[:start] + "((void)0)" + value[end:]
    return value


def prepare_recovery_wda(*, source: Path, destination: Path) -> dict[str, Any]:
    """Stage one isolated copy; never change the machine's shared driver."""
    if not source.is_dir() or destination.exists():
        raise ProvisioningError("Recovery WDA source or isolated destination is invalid")
    shutil.copytree(
        source, destination,
        ignore=shutil.ignore_patterns("node_modules", "build", ".git", "DerivedData"),
    )
    # This pinned product comes from the original project, not a status
    # responder's choice of a mapped auxiliary library.
    project = (destination / "WebDriverAgent.xcodeproj/project.pbxproj").read_text()
    library_products = re.findall(
        r"explicitFileType = wrapper\.framework;[^{}\n]*"
        r"path = (WebDriverAgentLib\.framework); sourceTree = BUILT_PRODUCTS_DIR;",
        project,
    )
    if library_products != ["WebDriverAgentLib.framework"]:
        raise ProvisioningError("Recovery WDA library product declaration changed")
    test_products = re.findall(
        r"explicitFileType = wrapper\.cfbundle;[^{}\n]*"
        r"path = (WebDriverAgentRunner\.xctest); sourceTree = BUILT_PRODUCTS_DIR;",
        project,
    )
    if test_products != ["WebDriverAgentRunner.xctest"]:
        raise ProvisioningError("Recovery WDA test product declaration changed")
    # XCTest dlopens the test bundle after process startup. dyld does not
    # retroactively apply its library's __interpose section to existing imports.
    # Load that same installed library at startup; preserve XCTest's own inserts.
    # Xcode's framework override must search the installed bundle before products.
    scheme = destination / "WebDriverAgent.xcodeproj/xcshareddata/xcschemes/WebDriverAgentRunner.xcscheme"
    try:
        scheme_source = scheme.read_text()
        scheme_tree = ET.fromstring(scheme_source)
    except (OSError, ET.ParseError):
        raise ProvisioningError("Recovery WDA runner launch contract is unavailable") from None
    test_action = scheme_tree.find("TestAction")
    launch_environments = scheme_tree.findall("LaunchAction/EnvironmentVariables")
    marker = "      <EnvironmentVariables>"
    if (
        test_action is None or test_action.get("shouldUseLaunchSchemeArgsEnv") != "YES"
        or len(launch_environments) != 1 or scheme_source.count(marker) != 1
        or any(item.get("key") in {"DYLD_INSERT_LIBRARIES", "DYLD_FRAMEWORK_PATH"}
               for item in scheme_tree.iter("EnvironmentVariable"))
    ):
        raise ProvisioningError("Recovery WDA runner launch contract changed")
    installed_frameworks = f"@executable_path/PlugIns/{test_products[0]}/Frameworks"
    inserted_library = (
        f"$(DYLD_INSERT_LIBRARIES):{installed_frameworks}"
        f"/{library_products[0]}/{Path(library_products[0]).stem}"
    )
    scheme.write_text(scheme_source.replace(
        marker, marker + '\n         <EnvironmentVariable key="DYLD_INSERT_LIBRARIES" '
        f'value="{inserted_library}" isEnabled="YES"></EnvironmentVariable>'
        '\n         <EnvironmentVariable key="DYLD_FRAMEWORK_PATH" '
        f'value="{installed_frameworks}:$(DYLD_FRAMEWORK_PATH)" '
        'isEnabled="YES"></EnvironmentVariable>',
    ))
    # XCTest loads XCTAutomationSupport transitively. Its diagnostic symbol
    # must bind at runner load time: the SDK forbids linking WDA directly to
    # that private framework. Permit only this one late-bound symbol.
    linker = 'OTHER_LDFLAGS = "";'
    if project.count(linker) != 4:
        raise ProvisioningError("Recovery WDA library linker contract changed")
    project = project.replace(linker, 'OTHER_LDFLAGS = ("$(inherited)", "-Wl,-U,__XCTASLog");')
    runner_linker = re.compile(
        r'(OTHER_LDFLAGS = \(\n([ \t]*)"\$\(inherited\)",\n[ \t]*"-all_load",)'
        r'(\n[ \t]*\);\n[ \t]*PRODUCT_BUNDLE_IDENTIFIER = com\.facebook\.WebDriverAgentRunner;)'
    )
    if len(runner_linker.findall(project)) != 2:
        raise ProvisioningError("Recovery WDA runner linker contract changed")
    project = runner_linker.sub(
        lambda match: (
            match[1] + "\n" + match[2] + '"-Wl,-U,__XCTASLog",' + match[3]
        ),
        project,
    )
    (destination / "WebDriverAgent.xcodeproj/project.pbxproj").write_text(project)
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
        original = file.read_text()
        value = _suppress_wda_log_expressions(original)
        if "NSLog(" in value or "NSLogv(" in value:
            value = prefix + value
        if value != original:
            file.write_text(value)

    decorator = library / "Utilities/FBDebugLogDelegateDecorator.m"
    value = decorator.read_text()
    start = value.index("- (void)logDebugMessage:(NSString *)logEntry\n{")
    end = value.index("\n@end", start)
    decorator.write_text(
        value[:start] + "- (void)logDebugMessage:(NSString *)logEntry\n"
        "{\n  // Do not forward input or element descriptions to XCTest logs.\n}\n" + value[end:]
    )
    value = decorator.read_text()
    if value.count("+ (void)decorateXCTestLogger\n{") != 1:
        raise ProvisioningError("Recovery XCTest initialization producer changed")
    decorator.write_text(
        _XCTEST_INPUT_POLICY + value.replace(
            "+ (void)decorateXCTestLogger\n{",
            "+ (void)decorateXCTestLogger\n{\n  PTPrepareNativeDiagnostics();",
        ),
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
        _XCTEST_RUNNER_PROBE + value[:start] + "  [FBConfiguration disableScreenRecordings];\n"
        "  [FBConfiguration disableScreenshots];\n" + value[end:]
    )
    value = runner.read_text()
    initialization = "  [FBDebugLogDelegateDecorator decorateXCTestLogger];"
    if value.count(initialization) != 1:
        raise ProvisioningError("Recovery WDA runner diagnostic initialization changed")
    runner.write_text(value.replace(
        initialization, initialization + "\n  PTProbeNativeDiagnostics();",
    ))
    # This digest is compiled into the original status response. It identifies
    # the staged policy; runtime admission also checks current staged bytes.
    files = {str(file.relative_to(destination)): hashlib.sha256(file.read_bytes()).hexdigest()
             for file in sorted(destination.rglob("*")) if file.is_file()}
    digest = hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()
    status = library / "Commands/FBSessionCommands.m"
    value = status.read_text()
    if value.count('      @"ready" : @YES,') != 1:
        raise ProvisioningError("Recovery WDA status producer changed")
    status.write_text('#import <Foundation/Foundation.h>\n'
                      'extern NSDictionary *PTNativeXCTestPolicy(void);\n'
                      'extern NSString *PTNativeLibraryExecutable(void);\n' + value.replace(
        '      @"ready" : @YES,',
        '      @"ready" : @YES,\n' + f'      @"ptNativeInputPolicy" : @"{digest}",\n'
        '      @"ptNativeXCTestPolicy" : PTNativeXCTestPolicy(),\n'
        '      @"ptNativeProducer" : @{\n'
        '        @"pid" : @(NSProcessInfo.processInfo.processIdentifier),\n'
        '        @"runnerExecutable" : NSBundle.mainBundle.executablePath ?: @"",\n'
        '        @"libraryExecutable" : PTNativeLibraryExecutable(),\n'
        '        @"simulatorDevice" : NSProcessInfo.processInfo.environment[@"SIMULATOR_UDID"] ?: @"",\n'
        '        @"sessionId" : [FBSession activeSession].identifier ?: @"",\n'
        '      },',
    ))
    files[str(status.relative_to(destination))] = hashlib.sha256(status.read_bytes()).hexdigest()
    return {
        "digest": digest, "root": str(destination), "files": files,
        "libraryProduct": library_products[0],
        "testProduct": test_products[0],
    }


def verify_recovery_wda_sources(policy: Mapping[str, Any]) -> None:
    root = Path(policy["root"])
    files = policy["files"]
    actual = {str(file.relative_to(root)): hashlib.sha256(file.read_bytes()).hexdigest()
              for file in sorted(root.rglob("*")) if file.is_file()
              and not any(part in {"build", "node_modules", "DerivedData"} for part in file.relative_to(root).parts)}
    if actual != files:
        raise ProvisioningError("Recovery WDA policy source changed after preparation")


def _matching_recovery_statuses(first: Mapping[str, Any], second: object) -> bool:
    """Correlate one producer while allowing its suppression counter to advance."""
    if not isinstance(second, Mapping):
        return False
    snapshots = []
    counts = []
    for status in (first, second):
        xctest = status.get("ptNativeXCTestPolicy")
        if not isinstance(xctest, Mapping):
            return False
        count = xctest.get("suppressedDiagnosticCalls")
        if (
            type(count) is not int or count < 3
            or xctest.get("suppressionBeforeFormatting") is not True
            or type(xctest.get("diagnosticFormatting")) is not int
            or xctest["diagnosticFormatting"] != 0
            or xctest.get("reportActivities") is not False
            or xctest.get("emitOSLogs") is not False
        ):
            return False
        counts.append(count)
        snapshots.append({
            **status,
            "ptNativeXCTestPolicy": {
                key: value for key, value in xctest.items()
                if key != "suppressedDiagnosticCalls"
            },
        })
    return snapshots[0] == snapshots[1] and counts[1] >= counts[0]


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
    original = session._request("GET", session._path(""))
    binding = original.get("ptRecoveryWda") if isinstance(original, Mapping) else None
    producer = status.get("ptNativeProducer")
    if (
        not isinstance(binding, Mapping) or not isinstance(producer, Mapping)
        or binding.get("appiumSessionId") != session.session_id
        or binding.get("udid") != session.device.identifier
        or binding.get("bootstrapPath") != policy["root"]
        or binding.get("derivedDataPath") != policy["derivedDataPath"]
        or binding.get("downstream") != {
            "server": "127.0.0.1", "port": port, "scheme": "http", "base": "",
        }
        or not _matching_recovery_statuses(status, binding.get("status"))
        or not binding.get("wdaSessionId")
        or producer.get("sessionId") != binding["wdaSessionId"]
        or producer.get("simulatorDevice") != session.device.identifier
    ):
        raise ProvisioningError("Recovery WDA does not match the original Appium downstream session")
    executable = _verify_recovery_wda_executable(session, producer)
    verify_recovery_wda_sources(policy)
    return {
        "compiledPolicyDigest": policy["digest"], "runningProducerChecked": True,
        "executableDigests": executable,
        "xctest": status.get("ptNativeXCTestPolicy"),
    }


def _verify_recovery_wda_executable(session: Any, producer: Mapping[str, Any]) -> dict[str, str]:
    """Correlate the actual listening process, installed app and original build."""
    def run(command: list[str]) -> str:
        remaining = session.execution_guard()
        if remaining <= 0:
            raise ProvisioningError("Recovery WDA executable inspection expired")
        try:
            completed = subprocess.run(
                command, capture_output=True, text=True, check=False,
                timeout=min(10, remaining),
            )
        except (OSError, subprocess.TimeoutExpired):
            raise ProvisioningError("Recovery WDA executable inspection failed") from None
        session.execution_guard()
        if completed.returncode:
            raise ProvisioningError("Recovery WDA executable inspection failed")
        return completed.stdout.strip()

    pid = producer.get("pid")
    if type(pid) is not int or pid <= 0:
        raise ProvisioningError("Recovery WDA executable has no process identity")
    listeners = run([
        "/usr/sbin/lsof", "-nP", "-t",
        f"-iTCP:{session.ports['wda-local']}", "-sTCP:LISTEN",
    ]).splitlines()
    if set(listeners) != {str(pid)}:
        raise ProvisioningError("Recovery WDA listener belongs to another process")
    runner = Path(str(producer.get("runnerExecutable", "")))
    library = Path(str(producer.get("libraryExecutable", "")))
    if not runner.is_absolute() or not library.is_absolute():
        raise ProvisioningError("Recovery WDA executable paths are invalid")
    # ps is independent of the responder's claimed process/executable.
    if Path(run(["ps", "-p", str(pid), "-o", "comm="])).resolve() != runner.resolve():
        raise ProvisioningError("Recovery WDA process executable is different")
    bundle_id = session.ios_wda_bundle_id.removesuffix(".xctrunner") + ".xctrunner"
    installed = Path(run([
        "xcrun", "simctl", "get_app_container", session.device.identifier, bundle_id, "app",
    ])).resolve()
    derived = Path(session.ios_native_policy["derivedDataPath"]).resolve()
    builds = [
        path.parent for path in (derived / "Build/Products").rglob("Info.plist")
        if path.parent.suffix == ".app"
        and plistlib.loads(path.read_bytes()).get("CFBundleIdentifier") == bundle_id
    ]
    if len(builds) != 1:
        raise ProvisioningError("Recovery WDA has no unique original built application")
    built_app = builds[0].resolve()
    if not built_app.is_relative_to(derived):
        raise ProvisioningError("Recovery WDA application is outside its original build")

    def bundle_executable(
        bundle: Path, *, expected_name: str | None = None, package_type: str = "FMWK",
    ) -> Path:
        try:
            metadata = plistlib.loads((bundle / "Info.plist").read_bytes())
            name = metadata["CFBundleExecutable"]
        except (OSError, ValueError, KeyError, TypeError):
            raise ProvisioningError("Recovery WDA executable metadata is invalid") from None
        if (
            not isinstance(name, str) or not name or Path(name).name != name
            or name in {".", ".."}
            or (expected_name is not None and (
                name != expected_name or metadata.get("CFBundleName") != expected_name
                or metadata.get("CFBundlePackageType") != package_type
            ))
        ):
            raise ProvisioningError("Recovery WDA executable metadata is invalid")
        executable = (bundle / name).resolve()
        if not executable.is_relative_to(bundle.resolve()):
            raise ProvisioningError("Recovery WDA executable escaped its original bundle")
        return executable

    library_product = session.ios_native_policy["libraryProduct"]
    libraries = [
        path for path in built_app.rglob(library_product)
        if path.is_dir() and path.resolve().is_relative_to(built_app)
    ]
    if len(libraries) != 1:
        raise ProvisioningError("Recovery WDA has no unique original library product")
    test_product = session.ios_native_policy["testProduct"]
    tests = [
        path for path in built_app.rglob(test_product)
        if path.is_dir() and path.resolve().is_relative_to(built_app)
    ]
    if len(tests) != 1 or tests[0].parent != built_app / "PlugIns":
        raise ProvisioningError("Recovery WDA has no unique original test product")
    expected = {
        "runner": bundle_executable(built_app),
        "library": bundle_executable(libraries[0], expected_name=Path(library_product).stem),
        "test": bundle_executable(
            tests[0], expected_name=Path(test_product).stem, package_type="BNDL",
        ),
    }
    installed_executables = {}
    for name, built in expected.items():
        relative = built.relative_to(built_app)
        installed_executable = bundle_executable(
            (installed / relative).parent,
            expected_name=(
                Path(library_product).stem if name == "library"
                else Path(test_product).stem if name == "test" else None
            ),
            package_type="BNDL" if name == "test" else "FMWK",
        )
        claimed = {"runner": runner, "library": library}.get(name, installed_executable)
        if claimed.resolve() != installed_executable or installed_executable != (installed / relative).resolve():
            raise ProvisioningError("Recovery WDA responder selected a different executable")
        installed_executables[name] = installed_executable
    mapped = run(["/usr/sbin/lsof", "-a", "-p", str(pid), "-d", "txt", "-Fn"])
    mapped_paths = {Path(row[1:]).resolve() for row in mapped.splitlines() if row.startswith("n")}
    result = {}
    for name, executable in installed_executables.items():
        executable = executable.resolve()
        if not executable.is_relative_to(installed) or executable not in mapped_paths:
            raise ProvisioningError("Recovery WDA is not running the installed executable")
        built = expected[name]
        if not built.is_file() or not executable.is_file():
            raise ProvisioningError("Recovery WDA original or installed executable is missing")
        installed_digest = hashlib.sha256(executable.read_bytes()).hexdigest()
        if hashlib.sha256(built.read_bytes()).hexdigest() != installed_digest:
            raise ProvisioningError("Recovery WDA installed executable differs from its original build")
        result[name] = installed_digest
    # A replaced process/port cannot reuse the earlier observation.
    if set(run([
        "/usr/sbin/lsof", "-nP", "-t",
        f"-iTCP:{session.ports['wda-local']}", "-sTCP:LISTEN",
    ]).splitlines()) != {str(pid)}:
        raise ProvisioningError("Recovery WDA listener changed during inspection")
    return result
