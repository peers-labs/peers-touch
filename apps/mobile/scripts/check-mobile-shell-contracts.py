#!/usr/bin/env python3
"""Validate the Mobile Shell Acceptance contract wiring."""

from __future__ import annotations

import ast
import argparse
import json
import re
import sys
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[3]
ACCEPTANCE_ROOT = REPO_ROOT / "tooling" / "acceptance"

EXPECTED_CAPABILITIES = {
    "mobile-agent-directory",
    "mobile-agent-turns",
    "mobile-profile-resource-dependencies",
    "mobile-station-access",
    "mobile-runtime-lifecycle",
    "mobile-command-recovery",
    "mobile-secure-content-portable-core",
    "mobile-secure-content-runtime",
    "mobile-social-product",
    "mobile-social-cross-platform-interoperability",
    "mobile-native-quality",
    "release-mobile-ios-desktop-operation-analysis",
}
EXPECTED_FEATURES = {
    "mobile-agent-directory",
    "mobile-agent-turns",
    "mobile-station-trust",
    "mobile-access-gate-oauth",
    "mobile-session-lifecycle",
    "mobile-command-draft-recovery",
    "mobile-recovery-degraded-states",
    "mobile-chat-contacts-groups",
    "mobile-moments-participation",
    "mobile-profile-resource-dependencies",
    "mobile-profile-settings",
    "mobile-native-accessibility-performance",
}
EXPECTED_SERVICES = {
    "station-primary": "station",
    "station-secondary": "station",
    "relay": "relay",
}
EXPECTED_NATIVE_PLUGINS = {
    "tauri-plugin-deep-link": "=2.4.9",
    "tauri-plugin-opener": "=2.5.4",
}
FORBIDDEN_WEB_OAUTH_SECRET_FIELDS = (
    "pkceVerifier",
    "pkceChallenge",
    "pkceMethod",
    "nonce",
    "nonceHash",
    "attemptHandle",
    "attemptSecret",
    "deliveryPrivateKey",
    "authorizationCode",
    "callbackUrl",
    "authorizeUrl",
    "oauthAttemptId",
    "credentialEnvelope",
    "accessToken",
    "refreshToken",
)
RETIRED_CHAT_ROUTE_PATTERN = re.compile(
    r"""(?P<quote>["'])/(?:friend-chat|group-chat)(?:/[^"']*)?(?P=quote)"""
)
GENERIC_GROUP_LEDGER_PATTERN = re.compile(
    r"""\bCMD_(?:GROUP_[A-Z_]+|CREATE_GROUP)\b|commandType:\s*["']group\.[^"']+"""
)
OPAQUE_GENERIC_LEDGER_PATTERN = re.compile(
    r"""\b(?:getInteractionAdmission|InteractionAdmission|CommandEnvelope)\b"""
)
RETIRED_RELIABILITY_PATTERN = re.compile(
    r"""\b(?:ledger_(?:initialize|admit|update_status|readback|readback_by_status|purge_committed|shutdown)|draft_store_(?:initialize|shutdown)|encryption_secret_b64|payloadJson|RustDraftProjection|RustCommandProjection)\b|recovery:draft-restore|\#\[path\s*=\s*"\.\./reliability/mod\.rs"\]"""
)
MOBILE_PRODUCTION_SOURCE_SUFFIXES = {".js", ".jsx", ".ts", ".tsx"}
RELIABILITY_SOURCE_SUFFIXES = MOBILE_PRODUCTION_SOURCE_SUFFIXES | {".rs"}
DEBUG_SOURCE_SUFFIXES = RELIABILITY_SOURCE_SUFFIXES
WEB_CREDENTIAL_PATTERN = re.compile(
    r"""\b(?:accessToken|refreshToken)\b|"""
    r"""\bAuthorization\s*:|"""
    r"""["'`]Bearer\s+|"""
    r"""\bcredentials\s*:\s*["']include["']"""
)


def display_mobile_source_path(path: Path, mobile_root: Path) -> str:
    try:
        return path.relative_to(REPO_ROOT).as_posix()
    except ValueError:
        return path.relative_to(mobile_root).as_posix()


def load_json(path: Path) -> dict:
    payload = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        raise ValueError(f"{path.relative_to(REPO_ROOT)} must contain an object")
    return payload


def runtime_manifest_fields() -> set[str]:
    source = (
        ACCEPTANCE_ROOT / "core" / "provisioning.py"
    ).read_text(encoding="utf-8")
    module = ast.parse(source)
    for node in module.body:
        if isinstance(node, ast.ClassDef) and node.name == "RuntimeManifest":
            return {
                child.target.id
                for child in node.body
                if isinstance(child, ast.AnnAssign)
                and isinstance(child.target, ast.Name)
            }
    raise ValueError("RuntimeManifest class is missing")


def rust_function_body(source: str, function_name: str) -> str:
    signature = re.search(
        rf"(?m)^\s*(?:pub(?:\([^)]*\))?\s+)?fn\s+{re.escape(function_name)}"
        r"(?:\s*<[^{}]*>)?\s*\(",
        source,
    )
    if signature is None:
        raise ValueError(f"Rust function is missing: {function_name}")

    opening_brace = source.find("{", signature.end())
    if opening_brace < 0:
        raise ValueError(f"Rust function body is missing: {function_name}")
    body, _ = rust_block_body(source, opening_brace)
    return body


def rust_block_body(source: str, opening_brace: int) -> tuple[str, int]:
    depth = 0
    for index in range(opening_brace, len(source)):
        if source[index] == "{":
            depth += 1
        elif source[index] == "}":
            depth -= 1
            if depth == 0:
                return source[opening_brace + 1:index], index
    raise ValueError("Rust block is not closed")


def validate_deep_link_emission_partition(deep_link_source: str) -> None:
    dispatch_body = rust_function_body(deep_link_source, "dispatch_deep_link")
    oauth_dispatch_body = rust_function_body(
        deep_link_source,
        "dispatch_oauth_callback",
    )
    native_callback_body = rust_function_body(
        deep_link_source,
        "handle_native_callback",
    )
    general_dispatch_body = rust_function_body(
        deep_link_source,
        "dispatch_general_deep_link",
    )

    oauth_branch = re.search(
        r"\bif\s+is_oauth_callback\s*\(\s*&url\s*\)",
        dispatch_body,
    )
    if oauth_branch is None:
        raise ValueError("Deep-link dispatcher must classify OAuth callbacks")
    oauth_opening_brace = dispatch_body.find("{", oauth_branch.end())
    oauth_branch_body, oauth_closing_brace = rust_block_body(
        dispatch_body,
        oauth_opening_brace,
    )
    else_branch = re.match(
        r"\s*else\s*",
        dispatch_body[oauth_closing_brace + 1:],
    )
    if else_branch is None:
        raise ValueError("Deep-link dispatcher must isolate non-OAuth routing")
    else_opening_brace = dispatch_body.find(
        "{",
        oauth_closing_brace + 1 + else_branch.end(),
    )
    general_branch_body, _ = rust_block_body(
        dispatch_body,
        else_opening_brace,
    )

    if (
        "dispatch_oauth_callback(app, url);" not in oauth_branch_body
        or "dispatch_general_deep_link" in oauth_branch_body
    ):
        raise ValueError("OAuth deep links must route only to the OAuth coordinator")
    if (
        "dispatch_general_deep_link(app, url);" not in general_branch_body
        or "dispatch_oauth_callback" in general_branch_body
    ):
        raise ValueError("Non-OAuth deep links must route only to the general emitter")

    raw_emit_pattern = re.compile(r"\bnative_events::emit_deep_link\s*\(")
    oauth_owned_source = "\n".join(
        (dispatch_body, oauth_dispatch_body, native_callback_body)
    )
    if raw_emit_pattern.search(oauth_owned_source):
        raise ValueError("OAuth deep links must not be forwarded raw to Mobile Web")

    general_emit_count = len(raw_emit_pattern.findall(general_dispatch_body))
    total_emit_count = len(raw_emit_pattern.findall(deep_link_source))
    if general_emit_count != 1 or total_emit_count != general_emit_count:
        raise ValueError(
            "Raw deep links may be emitted only once from the non-OAuth handler"
        )


def validate_web_oauth_secret_boundary(
    commands_source: str,
    runtime_source: str,
) -> None:
    oauth_contract_marker = "export type MobileOAuthProvider"
    oauth_contract_start = commands_source.find(oauth_contract_marker)
    if oauth_contract_start < 0:
        raise ValueError("Mobile Web OAuth contract types are missing")
    oauth_owned_source = (
        commands_source[oauth_contract_start:] + runtime_source
    )
    present_secret_fields = [
        field
        for field in FORBIDDEN_WEB_OAUTH_SECRET_FIELDS
        if re.search(rf"\b{re.escape(field)}\b", oauth_owned_source)
    ]
    if present_secret_fields:
        raise ValueError(
            f"OAuth secret fields crossed into Mobile Web: {present_secret_fields}"
        )


def validate_native_oauth_adapters() -> None:
    mobile_root = REPO_ROOT / "apps" / "mobile"
    tauri_root = mobile_root / "src-tauri"

    cargo_source = (tauri_root / "Cargo.toml").read_text(encoding="utf-8")
    actual_plugins = {
        name: match.group(1) if (
            match := re.search(
                rf"(?m)^{re.escape(name)}\s*=\s*\"([^\"]+)\"$",
                cargo_source,
            )
        ) else None
        for name in EXPECTED_NATIVE_PLUGINS
    }
    if actual_plugins != EXPECTED_NATIVE_PLUGINS:
        raise ValueError(
            f"Mobile native plugin versions differ: {actual_plugins}"
        )
    config = load_json(tauri_root / "tauri.conf.json")
    deep_link = config.get("plugins", {}).get("deep-link", {})
    expected_mobile = [
        {
            "scheme": ["peers-touch"],
            "host": "oauth",
            "path": ["/callback"],
            "appLink": False,
        }
    ]
    if deep_link.get("mobile") != expected_mobile:
        raise ValueError(
            "Deep-link mobile config must register only "
            "peers-touch://oauth/callback"
        )

    lib_source = (tauri_root / "src" / "lib.rs").read_text(encoding="utf-8")
    required_registration = (
        ".plugin(tauri_plugin_opener::init())",
        ".plugin(tauri_plugin_deep_link::init())",
        ".setup(platform::deep_link::install)",
    )
    missing_registration = [
        token for token in required_registration if token not in lib_source
    ]
    if missing_registration:
        raise ValueError(
            f"Mobile native plugin registration is missing: {missing_registration}"
        )

    browser_source = (
        tauri_root / "src" / "platform" / "browser.rs"
    ).read_text(encoding="utf-8")
    if "OpenerExt" not in browser_source or ".opener()" not in browser_source:
        raise ValueError("OAuth browser launch must use OpenerExt")
    forbidden_browser_tokens = (
        "std::process::Command",
        "UIKit",
        "objc_msgSend",
        "MOBILE_UNSUPPORTED_PLATFORM",
    )
    present_browser_tokens = [
        token for token in forbidden_browser_tokens if token in browser_source
    ]
    if present_browser_tokens:
        raise ValueError(
            f"Ad hoc OAuth browser paths remain: {present_browser_tokens}"
        )

    deep_link_source = (
        tauri_root / "src" / "platform" / "deep_link.rs"
    ).read_text(encoding="utf-8")
    required_callback_tokens = (
        ".on_open_url(",
        ".get_current()",
        'const OAUTH_CALLBACK_SCHEME: &str = "peers-touch"',
        'const OAUTH_CALLBACK_HOST: &str = "oauth"',
        'const OAUTH_CALLBACK_PATH: &str = "/callback"',
        "fn handle_native_callback",
    )
    missing_callback_tokens = [
        token for token in required_callback_tokens
        if token not in deep_link_source
    ]
    if missing_callback_tokens:
        raise ValueError(
            f"OAuth deep-link routing is incomplete: {missing_callback_tokens}"
        )
    if deep_link_source.count("native_events::emit_oauth_projection") != 1:
        raise ValueError(
            "OAuth deep links must emit one sanitized public projection"
        )
    validate_deep_link_emission_partition(deep_link_source)

    package = load_json(mobile_root / "package.json")
    npm_dependencies = {
        **package.get("dependencies", {}),
        **package.get("devDependencies", {}),
    }
    forbidden_npm = {
        "@tauri-apps/plugin-deep-link",
        "@tauri-apps/plugin-opener",
    }
    present_npm = sorted(forbidden_npm.intersection(npm_dependencies))
    if present_npm:
        raise ValueError(f"W2-D must not add npm plugin dependencies: {present_npm}")


def validate_web_oauth_hard_cut() -> None:
    mobile_root = REPO_ROOT / "apps" / "mobile"
    commands_path = mobile_root / "src" / "services" / "mobileCommands.ts"
    runtime_path = mobile_root / "src" / "runtimes" / "authRuntime.ts"
    bridge_path = mobile_root / "src" / "runtimes" / "mobileNativeEventBridge.ts"
    gateway_path = mobile_root / "src" / "features" / "auth" / "mobileOAuthGateway.ts"

    if gateway_path.exists():
        raise ValueError("Web OAuth gateway must be deleted after the Rust hard cut")

    commands_source = commands_path.read_text(encoding="utf-8")
    runtime_source = runtime_path.read_text(encoding="utf-8")
    bridge_source = bridge_path.read_text(encoding="utf-8")

    required_commands = (
        "'oauth_start', { input }",
        "'oauth_status', { input }",
        "'oauth_cancel', { input }",
        "'oauth_restore', { input }",
        "'oauth_retry_browser'",
        "'oauth_projection'",
    )
    missing_commands = [
        token for token in required_commands if token not in commands_source
    ]
    if missing_commands:
        raise ValueError(
            f"Mobile Web OAuth intents are incomplete: {missing_commands}"
        )

    forbidden_legacy_commands = (
        "oauth_prepare_attempt",
        "oauth_bind_attempt",
        "oauth_claim_callback",
        "oauth_forget_attempt",
        "oauth_open_authorize_url",
    )
    combined_source = commands_source + runtime_source
    present_legacy_commands = [
        token for token in forbidden_legacy_commands if token in combined_source
    ]
    if present_legacy_commands:
        raise ValueError(
            f"Legacy Web OAuth commands remain: {present_legacy_commands}"
        )

    forbidden_runtime_patterns = {
        "Web OAuth fetch": r"\bfetch\s*\(",
        "Web OAuth gateway import": r"mobileOAuthGateway",
        "raw callback dispatch": r"dispatchAuthRuntimeDeepLink",
        "callback URL parsing": r"\bnew\s+URL\s*\(|isOAuthCallbackUrl",
        "Web expiry authority": r"\bsetTimeout\s*\(|\bclearTimeout\s*\(",
        "Web session activation": r"activateStationSession|window\.location\.reload",
    }
    present_runtime_patterns = [
        label
        for label, pattern in forbidden_runtime_patterns.items()
        if re.search(pattern, runtime_source)
    ]
    if present_runtime_patterns:
        raise ValueError(
            f"Web OAuth authority remains in authRuntime: {present_runtime_patterns}"
        )

    validate_web_oauth_secret_boundary(commands_source, runtime_source)

    oauth_commands_source = commands_source[commands_source.index(
        "export async function oauthStart"
    ):]
    if "secure_storage_" in oauth_commands_source:
        raise ValueError("Web OAuth intents must not call generic secure storage")

    required_projection_bridge = (
        "'mobile:oauth-projection'",
        "handler(event.payload)",
        "applyAuthRuntimeProjection(payload)",
    )
    missing_projection_bridge = [
        token for token in required_projection_bridge if token not in bridge_source
    ]
    if missing_projection_bridge:
        raise ValueError(
            f"OAuth projection subscription is incomplete: {missing_projection_bridge}"
        )
    if "dispatchAuthRuntimeDeepLink" in bridge_source:
        raise ValueError("Raw OAuth deep-link dispatch remains in Mobile Web")


def css_rule_body(source: str, selector: str) -> str:
    selector_offset = source.find(selector)
    if selector_offset < 0:
        raise ValueError(f"CSS selector is missing: {selector}")
    opening_brace = source.find("{", selector_offset + len(selector))
    if opening_brace < 0:
        raise ValueError(f"CSS selector body is missing: {selector}")
    body, _ = rust_block_body(source, opening_brace)
    return body


def validate_auth_logo_parity(repo_root: Path = REPO_ROOT) -> None:
    paths = (
        repo_root / "apps" / "desktop" / "src-tauri" / "icons" / "icon.png",
        repo_root / "apps" / "mobile" / "src" / "assets" / "logo.png",
        repo_root
        / "packages"
        / "prototypes"
        / "mobile"
        / "chat"
        / "src"
        / "assets"
        / "logo.png",
    )
    logos = [path.read_bytes() for path in paths]
    if len(set(logos)) != 1:
        raise ValueError(
            "Mobile and prototype Auth logos must equal the canonical Desktop icon"
        )


def validate_auth_ui_identity(repo_root: Path = REPO_ROOT) -> None:
    validate_auth_logo_parity(repo_root)
    mobile_root = repo_root / "apps" / "mobile"
    prototype_root = (
        repo_root / "packages" / "prototypes" / "mobile" / "chat"
    )
    access_source = (
        mobile_root / "src" / "features" / "auth" / "AccessGateHost.tsx"
    ).read_text(encoding="utf-8")
    recovery_source = (
        mobile_root
        / "src"
        / "components"
        / "recovery"
        / "RecoveryOverlayHost.tsx"
    ).read_text(encoding="utf-8")
    route_boundary_source = (
        mobile_root / "src" / "components" / "MobileRouteBoundary.tsx"
    ).read_text(encoding="utf-8")
    command_recovery_source = (
        mobile_root
        / "src"
        / "components"
        / "recovery"
        / "CommandRecoveryPanel.tsx"
    ).read_text(encoding="utf-8")
    draft_recovery_source = (
        mobile_root
        / "src"
        / "components"
        / "recovery"
        / "DraftRestoreOverlay.tsx"
    ).read_text(encoding="utf-8")
    mobile_css = (mobile_root / "src" / "styles.css").read_text(encoding="utf-8")
    # North-star realignment: the prototype no longer carries a second phone
    # skin. AccessGateView renders the same @peers-touch/ui components as the
    # production host, and MobilePrototype only injects scenario state into the
    # shared MobileApp inside a device frame.
    prototype_source = (
        prototype_root / "src" / "app" / "AccessGateView.tsx"
    ).read_text(encoding="utf-8")
    prototype_shell = (
        prototype_root / "src" / "MobilePrototype.tsx"
    ).read_text(encoding="utf-8")
    prototype_app = (
        prototype_root / "src" / "MobileApp.tsx"
    ).read_text(encoding="utf-8")

    required_mobile_tokens = (
        'className="auth-gate-logo"',
        'data-session-expired={visibleExpiredSession ? \'true\' : \'false\'}',
        'data-acceptance-id="auth-session-expired"',
        "t('mobile.settings.connected')",
        "authStationLabel(",
    )
    missing_mobile_tokens = [
        token for token in required_mobile_tokens if token not in access_source
    ]
    if missing_mobile_tokens:
        raise ValueError(
            f"Mobile Auth identity contract is incomplete: {missing_mobile_tokens}"
        )
    # The gate body (including the brand section) is composed once and the
    # standalone return wraps that same body in the dominant card, so verify
    # composition rather than raw source ordering. The peers-ui landing
    # replaced the legacy Card with the same-named layout div.
    if '<div className="auth-gate-card">' not in access_source:
        raise ValueError("Mobile Auth standalone gate must keep the dominant card")
    if '{gateBody}' not in access_source:
        raise ValueError("Mobile Auth card must render the composed gate body")
    if '<section className="auth-gate-brand"' not in access_source:
        raise ValueError("Mobile Auth brand must render inside the composed gate body")
    if (
        "mobile.auth.brandKicker" in access_source
        or re.search(
            r"<Text\b[^>]*>\s*\{stationUrl\}\s*</Text>",
            access_source,
        )
    ):
        raise ValueError(
            "Mobile Auth must not render a platform kicker or raw Station address"
        )

    required_recovery_tokens = (
        "launchState !== 'access-gate-chain'",
        "state.reason === 'session-expired'",
        "state.kind === 'event-overflow-reconcile'",
        "state.kind === 'deferred-capability'",
        "data-tabbar-visible={tabBarVisible}",
    )
    if any(token not in recovery_source for token in required_recovery_tokens):
        raise ValueError(
            "Mobile recovery composition must keep route and passive sync states "
            "out of the global overlay"
        )
    if (
        ".recovery-overlay-host[data-launch-state='shell']"
        "[data-tabbar-visible='true']"
    ) not in mobile_css:
        raise ValueError(
            "Mobile recovery overlays must use the active navigation tab-bar state"
        )
    forbidden_recovery_copy = (
        "mobile.recovery.command.commandId",
        "mobile.recovery.command.requestId",
        "mobile.recovery.command.target",
    )
    if any(
        token in command_recovery_source
        for token in forbidden_recovery_copy
    ):
        raise ValueError(
            "Mobile recovery UI must not expose internal command identity"
        )
    if (
        "draft.key" in draft_recovery_source
        or "mobile.recovery.draftRestore.chatCount" not in draft_recovery_source
        or "mobile.recovery.draftRestore.momentsCount" not in draft_recovery_source
    ):
        raise ValueError(
            "Mobile draft recovery must summarize draft kinds without scope keys"
        )
    required_route_recovery_tokens = (
        'data-acceptance-id="mobile-route-unavailable"',
        "data-route-state={preparing ? 'preparing' : 'unavailable'}",
        'data-acceptance-id="mobile-route-retry"',
        "restartRuntimeGraph('app-resume')",
        "mobile.route.unavailableBody",
    )
    if any(
        token not in route_boundary_source
        for token in required_route_recovery_tokens
    ):
        raise ValueError(
            "Unavailable Mobile routes must own one lifecycle-backed recovery"
        )
    # The north-star prototype deleted its hand-coded route-state demo
    # (ExperienceRecovery): route recovery now has a single owner, the
    # production MobileRouteBoundary, whose lifecycle tokens are asserted above.
    # The shared-skin prototype must not reintroduce a detached runtime notice.
    if (
        "SocialRuntimeNotice" in prototype_shell
        or "SocialRuntimeNotice" in prototype_app
    ):
        raise ValueError(
            "Mobile prototype must not reintroduce a detached runtime notice"
        )

    # The prototype AccessGateView consumes the same @peers-touch/ui design
    # system as the production host, so re-auth anatomy is asserted against the
    # shared component contract rather than a parallel mp-* skin.
    required_prototype_tokens = (
        "from '@peers-touch/ui'",
        "data-session-expired",
        "mobile.auth.sessionExpiredTitle",
    )
    if any(token not in prototype_source for token in required_prototype_tokens):
        raise ValueError("Mobile Auth prototype is missing the shared re-auth anatomy")
    if (
        "PEERS TOUCH MOBILE" in prototype_source
        or "stationUrl" in prototype_source
        or "session-revoked" not in prototype_shell
    ):
        raise ValueError(
            "Mobile Auth prototype retains a platform wordmark, raw address, "
            "or detached session-revoked flow"
        )

    # Production keeps the compact Auth logo and card anatomy; the prototype
    # no longer owns a second stylesheet for them because the shared design
    # system renders the same components.
    logo_rule = css_rule_body(mobile_css, ".auth-gate-logo")
    for declaration in (
        "width: 44px",
        "height: 44px",
        "border-radius: 8px",
    ):
        if declaration not in logo_rule:
            raise ValueError(
                f".auth-gate-logo must preserve compact Mobile Auth {declaration}"
            )

    card_rule = css_rule_body(mobile_css, ".auth-gate-card")
    if (
        "width: min(100%, 400px)" not in card_rule
        or "border-radius: 8px" not in card_rule
        or "margin-top: auto" in card_rule
    ):
        raise ValueError(
            ".auth-gate-card must preserve the compact Mobile Auth card anatomy"
        )


def retired_mobile_chat_route_references(mobile_root: Path) -> list[str]:
    source_root = mobile_root / "src"
    references: list[str] = []
    for path in sorted(source_root.rglob("*")):
        if (
            not path.is_file()
            or path.suffix not in MOBILE_PRODUCTION_SOURCE_SUFFIXES
            or "gen" in path.relative_to(source_root).parts
            or path.name.endswith((".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx"))
        ):
            continue
        for line_number, line in enumerate(
            path.read_text(encoding="utf-8").splitlines(),
            start=1,
        ):
            if RETIRED_CHAT_ROUTE_PATTERN.search(line):
                references.append(
                    f"{display_mobile_source_path(path, mobile_root)}:{line_number}"
                )
    return references


def generic_group_ledger_references(mobile_root: Path) -> list[str]:
    features_root = mobile_root / "src" / "features"
    if not features_root.is_dir():
        return []
    references: list[str] = []
    for path in sorted(features_root.rglob("*")):
        if (
            not path.is_file()
            or path.suffix not in MOBILE_PRODUCTION_SOURCE_SUFFIXES
            or path.name.endswith((".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx"))
        ):
            continue
        source = path.read_text(encoding="utf-8")
        if (
            "getInteractionAdmission" not in source
            and "InteractionAdmission" not in source
        ):
            continue
        for line_number, line in enumerate(source.splitlines(), start=1):
            if GENERIC_GROUP_LEDGER_PATTERN.search(line):
                references.append(
                    f"{display_mobile_source_path(path, mobile_root)}:{line_number}"
                )
    return references


def opaque_generic_ledger_references(mobile_root: Path) -> list[str]:
    references: list[str] = []
    for relative_root in ("src/features", "src/pages"):
        source_root = mobile_root / relative_root
        if not source_root.is_dir():
            continue
        for path in sorted(source_root.rglob("*")):
            if (
                not path.is_file()
                or path.suffix not in MOBILE_PRODUCTION_SOURCE_SUFFIXES
                or path.name.endswith(
                    (
                        ".test.ts",
                        ".test.tsx",
                        ".spec.ts",
                        ".spec.tsx",
                    )
                )
            ):
                continue
            for line_number, line in enumerate(
                path.read_text(encoding="utf-8").splitlines(),
                start=1,
            ):
                if OPAQUE_GENERIC_LEDGER_PATTERN.search(line):
                    references.append(
                        f"{display_mobile_source_path(path, mobile_root)}:"
                        f"{line_number}"
                    )
    return references


def retired_reliability_references(mobile_root: Path) -> list[str]:
    references: list[str] = []
    for relative_root in ("src", "src-tauri/src"):
        source_root = mobile_root / relative_root
        if not source_root.is_dir():
            continue
        for path in sorted(source_root.rglob("*")):
            if (
                not path.is_file()
                or path.suffix not in RELIABILITY_SOURCE_SUFFIXES
                or "gen" in path.relative_to(source_root).parts
                or path.name.endswith(
                    (
                        ".test.ts",
                        ".test.tsx",
                        ".spec.ts",
                        ".spec.tsx",
                        "_test.rs",
                    )
                )
            ):
                continue
            for line_number, line in enumerate(
                path.read_text(encoding="utf-8").splitlines(),
                start=1,
            ):
                if RETIRED_RELIABILITY_PATTERN.search(line):
                    references.append(
                        f"{display_mobile_source_path(path, mobile_root)}:"
                        f"{line_number}"
                    )
    return references


def debug_region_references(mobile_root: Path) -> list[str]:
    references: list[str] = []
    for relative_root in ("src", "src-tauri/src"):
        source_root = mobile_root / relative_root
        if not source_root.is_dir():
            continue
        for path in sorted(source_root.rglob("*")):
            if (
                not path.is_file()
                or path.suffix not in DEBUG_SOURCE_SUFFIXES
                or "gen" in path.relative_to(source_root).parts
                or path.name.endswith(
                    (
                        ".test.ts",
                        ".test.tsx",
                        ".spec.ts",
                        ".spec.tsx",
                        "_test.rs",
                    )
                )
            ):
                continue
            for line_number, line in enumerate(
                path.read_text(encoding="utf-8").splitlines(),
                start=1,
            ):
                if "// #region debug-point" in line:
                    references.append(
                        f"{display_mobile_source_path(path, mobile_root)}:"
                        f"{line_number}"
                    )
    return references


def web_credential_references(mobile_root: Path) -> list[str]:
    source_root = mobile_root / "src"
    references: list[str] = []
    for path in sorted(source_root.rglob("*")):
        if (
            not path.is_file()
            or path.suffix not in MOBILE_PRODUCTION_SOURCE_SUFFIXES
            or "gen" in path.relative_to(source_root).parts
            or path.name.endswith(
                (
                    ".test.ts",
                    ".test.tsx",
                    ".spec.ts",
                    ".spec.tsx",
                )
            )
        ):
            continue
        for line_number, line in enumerate(
            path.read_text(encoding="utf-8").splitlines(),
            start=1,
        ):
            if WEB_CREDENTIAL_PATTERN.search(line):
                references.append(
                    f"{display_mobile_source_path(path, mobile_root)}:"
                    f"{line_number}"
                )
    return references


def validate_mobile_feature_ids(capabilities: list[dict], acceptance_root: Path) -> None:
    feature_ids = {
        identity
        for capability in capabilities
        for identity in capability.get("features", [])
        if identity.startswith("mobile-")
    }
    if feature_ids != EXPECTED_FEATURES:
        raise ValueError(f"Mobile Feature IDs differ: {sorted(feature_ids)}")
    for identity in sorted(feature_ids):
        feature = load_json(acceptance_root / "features" / f"{identity}.yaml")
        if feature.get("id") != identity:
            raise ValueError(f"Mobile Feature identity differs: {identity}")


def validate() -> None:
    domain = load_json(ACCEPTANCE_ROOT / "domains" / "mobile.yaml")
    if domain.get("id") != "mobile":
        raise ValueError("Mobile Domain profile id must be 'mobile'")

    capabilities = load_json(
        ACCEPTANCE_ROOT / "capabilities" / "mobile.yaml"
    ).get("capabilities", [])
    capability_ids = {item.get("id") for item in capabilities}
    if capability_ids != EXPECTED_CAPABILITIES:
        raise ValueError(
            f"Mobile Capability IDs differ: {sorted(capability_ids)}"
        )

    validate_mobile_feature_ids(capabilities, ACCEPTANCE_ROOT)

    environment = load_json(
        ACCEPTANCE_ROOT / "environments" / "mobile-native.yaml"
    )
    services = environment.get("services")
    actual_services = {
        service_id: service.get("kind")
        for service_id, service in services.items()
    } if isinstance(services, dict) else {}
    if actual_services != EXPECTED_SERVICES:
        raise ValueError(
            f"Mobile service topology differs: {actual_services}"
        )

    fields = runtime_manifest_fields()
    if "services" not in fields or "station" in fields:
        raise ValueError(
            "RuntimeManifest must expose only the typed services map"
        )
    validate_native_oauth_adapters()
    validate_web_oauth_hard_cut()
    credential_references = web_credential_references(
        REPO_ROOT / "apps" / "mobile"
    )
    if credential_references:
        raise ValueError(
            "Mobile Web authenticated credential access remains: "
            + ", ".join(credential_references)
        )
    validate_auth_ui_identity()
    debug_regions = debug_region_references(REPO_ROOT / "apps" / "mobile")
    if debug_regions:
        raise ValueError(
            "Mobile production debug regions remain: "
            + ", ".join(debug_regions)
        )


def validate_hard_cut() -> None:
    mobile_root = REPO_ROOT / "apps" / "mobile"
    required_paths = (
        "src/app/lifecycle/MobileLifecycleKernel.ts",
        "src/runtimes/commandRuntime.ts",
        "src-tauri/src/runtime/command_ledger",
        "src-tauri/src/runtime/draft_store",
    )
    missing = [
        path
        for path in required_paths
        if not (REPO_ROOT / "apps" / "mobile" / path).exists()
    ]
    if missing:
        raise ValueError(f"Mobile hard-cut owners are missing: {missing}")

    provisioning_source = (
        ACCEPTANCE_ROOT / "core" / "provisioning.py"
    ).read_text(encoding="utf-8")
    forbidden = (
        "station: StationAttestation",
        'result["station"]',
    )
    present = [token for token in forbidden if token in provisioning_source]
    if present:
        raise ValueError(f"legacy RuntimeManifest paths remain: {present}")

    retired_routes = retired_mobile_chat_route_references(mobile_root)
    if retired_routes:
        raise ValueError(
            "retired Mobile Chat route callers remain: "
            + ", ".join(retired_routes)
        )
    generic_group_commands = generic_group_ledger_references(mobile_root)
    if generic_group_commands:
        raise ValueError(
            "group administration still uses the generic Mobile command ledger: "
            + ", ".join(generic_group_commands)
        )
    opaque_generic_commands = opaque_generic_ledger_references(mobile_root)
    if opaque_generic_commands:
        raise ValueError(
            "production Mobile surfaces still use the opaque generic command ledger: "
            + ", ".join(opaque_generic_commands)
        )
    retired_reliability = retired_reliability_references(mobile_root)
    if retired_reliability:
        raise ValueError(
            "retired Mobile reliability APIs or browser-only recovery paths remain: "
            + ", ".join(retired_reliability)
        )


def parse_arguments(argv: list[str] | None = None) -> argparse.Namespace:
    arguments = list(sys.argv[1:] if argv is None else argv)
    if arguments[:1] == ["--"]:
        arguments = arguments[1:]
    parser = argparse.ArgumentParser()
    parser.add_argument("--hard-cut", action="store_true")
    return parser.parse_args(arguments)


def main() -> int:
    args = parse_arguments()
    try:
        validate()
        if args.hard_cut:
            validate_hard_cut()
    except (OSError, ValueError, json.JSONDecodeError) as error:
        sys.stderr.write(f"mobile shell contract validation failed: {error}\n")
        return 1
    sys.stdout.write("mobile shell contracts: PASS\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
