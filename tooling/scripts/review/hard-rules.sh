#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: hard-rules.sh [--range <git-range>] [--fixture-dir <dir>]

Runs blocking Peers-Touch hard-rule checks against changed files.
Use --fixture-dir to scan a fixture tree instead of git diff files.
USAGE
}

diff_range="HEAD"
fixture_dir=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --range)
      diff_range="${2:?missing --range value}"
      shift 2
      ;;
    --fixture-dir)
      fixture_dir="${2:?missing --fixture-dir value}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "hard-rules: unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if ! command -v rg >/dev/null 2>&1; then
  echo "hard-rules: ripgrep (rg) is required; no checks were run" >&2
  exit 2
fi

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

tmp_files="$(mktemp)"
retired_match_file="$(mktemp)"
vendored_files="$(mktemp)"
secret_match_file="$(mktemp)"
secret_error_file="$(mktemp)"
generated_verify_root=""
trap 'rm -f "$tmp_files" "$retired_match_file" "$vendored_files" "$secret_match_file" "$secret_error_file"; [[ -z "$generated_verify_root" ]] || rm -rf "$generated_verify_root"' EXIT

if [[ -n "$fixture_dir" ]]; then
  find "$fixture_dir" -type f | sed "s#^\./##" > "$tmp_files"
else
  if ! git diff --name-only "$diff_range" -- > "$tmp_files"; then
    echo "hard-rules: invalid or unreadable git range: $diff_range" >&2
    exit 1
  fi
  if [[ ! -s "$tmp_files" && "$diff_range" == "HEAD" ]]; then
    git diff --name-only --cached -- > "$tmp_files"
  fi
  if [[ "$diff_range" == "HEAD" ]]; then
    git ls-files --others --exclude-standard >> "$tmp_files"
  fi
  sort -u "$tmp_files" -o "$tmp_files"
fi

# Use semantic review's generated/vendor boundary for authored-code checks.
# Secret checks below still inspect every source file in either category.
node --input-type=module -e '
  import fs from "node:fs";
  import { pathToFileURL } from "node:url";
  const { isGeneratedSource, isVendoredSource } = await import(pathToFileURL(
    process.argv[1] + "/tooling/skills/quality/pt-code-structure-review/scripts/structure-signals.mjs"
  ));
  for (const file of fs.readFileSync(0, "utf8").split("\n")) {
    if (file && (isGeneratedSource(file) || isVendoredSource(file))) process.stdout.write(file + "\n");
  }
' "$repo_root" < "$tmp_files" > "$vendored_files"

has_proto_source_change=0
if [[ -z "$fixture_dir" ]]; then
  while IFS= read -r changed_file; do
    case "$changed_file" in
      model/**/*.proto|*/model/**/*.proto)
        has_proto_source_change=1
        break
        ;;
    esac
  done < "$tmp_files"
fi

canonical_mobile_web_output=""
canonical_public_social_output=""
prepare_canonical_public_social_output() {
  if [[ -n "$canonical_public_social_output" ]]; then
    return 0
  fi
  [[ -n "$generated_verify_root" ]] || generated_verify_root="$(mktemp -d)"
  local output="$generated_verify_root/public-social"
  PT_PUBLIC_SOCIAL_PROTO_OUT="$output" bash tooling/scripts/proto-gen-public-social.sh >/dev/null 2>&1 || return 1
  canonical_public_social_output="$output"
}

prepare_canonical_mobile_web_output() {
  if [[ -n "$canonical_mobile_web_output" ]]; then
    return 0
  fi
  [[ -n "$generated_verify_root" ]] || generated_verify_root="$(mktemp -d)"
  canonical_mobile_web_output="$generated_verify_root/proto"
  if ! PT_MOBILE_WEB_PROTO_OUT="$canonical_mobile_web_output" \
    tooling/scripts/proto-gen-mobile.sh web >/dev/null 2>&1; then
    return 1
  fi
}

failures=0

report_failure() {
  local code="$1"
  local message="$2"
  failures=$((failures + 1))
  printf '[%s] %s\n' "$code" "$message"
}

scan_secret_pattern() {
  local file="$1"
  local pattern="$2"
  shift 2
  local scan_status
  if rg "$@" -n -e "$pattern" "$file" > "$secret_match_file" 2> "$secret_error_file"; then
    while IFS= read -r line; do
      report_failure "secret-exposure" "$file:$line"
    done < "$secret_match_file"
  else
    scan_status=$?
    if [[ "$scan_status" -gt 1 ]]; then
      report_failure "secret-scan-error" "$file: credential scan failed (rg exit $scan_status): $(cat "$secret_error_file")"
    fi
  fi
}

# Tests $1 against the unit-separator joined ERE allowlist in $2.
retired_is_ignored() {
  local target="$1"
  local ignore_list="$2"
  local saved_ifs="$IFS"
  local ignore_pattern
  IFS=$'\x1f'
  for ignore_pattern in $ignore_list; do
    [[ -n "$ignore_pattern" ]] || continue
    if [[ "$target" =~ $ignore_pattern ]]; then
      IFS="$saved_ifs"
      return 0
    fi
  done
  IFS="$saved_ifs"
  return 1
}

scan_retired_product_references() {
  local scan_status=0
  local had_nocasematch=0

  : > "$retired_match_file"
  if [[ -n "$fixture_dir" ]]; then
    if ! find "$fixture_dir" -type f -print0 > "$retired_match_file"; then
      report_failure "retired-reference-registry" "unable to enumerate fixture paths"
      return
    fi
  elif ! git ls-files -z > "$retired_match_file"; then
    report_failure "retired-reference-registry" "unable to enumerate tracked paths"
    return
  fi
  local candidate_files
  candidate_files="$(cat "$retired_match_file" | tr '\0' '\n')"

  if shopt -q nocasematch; then
    had_nocasematch=1
  else
    shopt -s nocasematch
  fi

  # Registry rows are emitted by retired-refs.mjs as five TSV columns; the
  # trailing column is the unit-separator joined per-entry ignore allowlist.
  while IFS=$'\t' read -r retired_code retired_pattern retired_message retired_scopes retired_ignores; do
    [[ -n "$retired_code" ]] || continue

    case ",$retired_scopes," in
      *,paths,*)
        while IFS= read -r candidate; do
          [[ -n "$candidate" ]] || continue
          if [[ "$candidate" =~ $retired_pattern ]] \
            && ! retired_is_ignored "$candidate" "$retired_ignores"; then
            report_failure "$retired_code" "$candidate $retired_message"
          fi
        done <<< "$candidate_files"
        ;;
    esac

    case ",$retired_scopes," in
      *,content,*)
        if [[ -n "$fixture_dir" ]]; then
          if rg -I -n -i -e "$retired_pattern" "$fixture_dir" > "$retired_match_file" 2>/dev/null; then
            scan_status=0
          else
            scan_status=$?
          fi
        elif git grep -I -n -i -E "$retired_pattern" -- . > "$retired_match_file" 2>/dev/null; then
          scan_status=0
        else
          scan_status=$?
        fi

        if [[ "$scan_status" -gt 1 ]]; then
          report_failure "$retired_code" "unable to scan tracked content"
          continue
        fi
        while IFS= read -r line; do
          [[ -z "$line" ]] && continue
          if ! retired_is_ignored "$line" "$retired_ignores"; then
            report_failure "$retired_code" "$line"
          fi
        done < "$retired_match_file"
        ;;
    esac
  done < <(node "$script_dir/retired-refs.mjs")

  if [[ "$had_nocasematch" -eq 0 ]]; then
    shopt -u nocasematch
  fi
}

scan_retired_product_references

# Generated outputs are declared in .gitignore. Force-adding them re-tracks
# large build artifacts (recurrence: vendored Archify HTML readers re-entered
# history despite an existing ignore rule); .gitignore never blocks files
# already in the index, so this invariant needs an executable check.
if [[ -z "$fixture_dir" ]]; then
  tracked_ignored_outputs="$(git ls-files --cached --ignored --exclude-standard || true)"
  if [[ -n "$tracked_ignored_outputs" ]]; then
    while IFS= read -r tracked_ignored_output; do
      [[ -n "$tracked_ignored_output" ]] || continue
      report_failure "ignored-output-tracked" "$tracked_ignored_output is tracked despite a .gitignore rule; generated output is rebuilt at build time and must not be committed (untrack with: git rm --cached <path>)"
    done <<< "$tracked_ignored_outputs"
  fi
fi

is_source_file() {
  case "$1" in
    *.go|*.ts|*.tsx|*.js|*.jsx|*.mjs|*.cjs|*.rs|*.kt|*.kts|*.swift|*.java|*.sh) return 0 ;;
    *) return 1 ;;
  esac
}

is_ui_file() {
  case "$1" in
    # Rendered test fixtures have fixed labels, not product localization copy.
    # Source checks above still inspect their secrets, errors and debug output.
    *.test.tsx|*.spec.tsx) return 1 ;;
    apps/desktop/src/*.tsx|apps/desktop/src/**/*.tsx|apps/mobile/src/*.tsx|apps/mobile/src/**/*.tsx|packages/ui/**/*.tsx|*/apps/desktop/src/*.tsx|*/apps/desktop/src/**/*.tsx|*/apps/mobile/src/*.tsx|*/apps/mobile/src/**/*.tsx|*/packages/ui/**/*.tsx) return 0 ;;
    *) return 1 ;;
  esac
}

is_documentation_file() {
  case "$1" in
    *.md|*.mdx|*.txt|*.yaml|*.yml|*.json|*.jsonl|*.toml) return 0 ;;
    *) return 1 ;;
  esac
}

is_historical_evidence() {
  local relative="$1"
  if [[ -n "$fixture_dir" ]]; then
    relative="${relative#"$fixture_dir"/}"
  fi
  [[ "$relative" =~ ^docs/context/implementation-reports/[0-9]{8}-[^/]+\.(md|json|jsonl)$ ]]
}

while IFS= read -r file; do
  [[ -z "$file" ]] && continue
  [[ ! -f "$file" ]] && continue
  if [[ -z "$fixture_dir" ]]; then
    case "$file" in
      tooling/review-fixtures/*) continue ;;
    esac
  fi

  if is_documentation_file "$file" && ! is_historical_evidence "$file"; then
    # Match a home root at a path boundary, including file URLs. A home/Users
    # component inside a relative repository path is not a user-home anchor.
    # Keep the two-segment requirement and the macOS Shared exclusion.
    if rg --pcre2 -n '(?<![[:alnum:]_./\\)-])(?:file://)?(/Users/(?!Shared(?:/|$))[^/[:space:]`]+/[^/[:space:]`]+|/home/[^/[:space:]`]+/[^/[:space:]`]+|[A-Za-z]:\\Users\\[^\\[:space:]`]+\\[^\\[:space:]`]+)' "$file" >/tmp/pt-review-match.$$ 2>/dev/null; then
      while IFS= read -r line; do
        report_failure "user-home-absolute-path" "$file:$line"
      done < /tmp/pt-review-match.$$
      rm -f /tmp/pt-review-match.$$
    fi
  fi

  if [[ -z "$fixture_dir" ]]; then
    case "$file" in
      tooling/scripts/review/*|tooling/skills/*) continue ;;
    esac
  fi

  case "$file" in
    *.pb.go|*.pb.dart|*.pb.rs|*/gen/proto/*|*/src/gen/proto/*)
      if [[ "$has_proto_source_change" -ne 1 ]]; then
        case "$file" in
          apps/mobile/src/gen/proto/*)
            generated_relative="${file#apps/mobile/src/gen/proto/}"
            if ! prepare_canonical_mobile_web_output \
              || [[ ! -f "$canonical_mobile_web_output/$generated_relative" ]] \
              || ! cmp -s "$file" "$canonical_mobile_web_output/$generated_relative"; then
              report_failure "generated-file-edit" "$file does not match verifiable canonical regeneration"
            fi
            ;;
          packages/client-social-feed/src/gen/proto/*)
            generated_relative="${file#packages/client-social-feed/src/gen/proto/}"
            if ! prepare_canonical_public_social_output \
              || [[ ! -f "$canonical_public_social_output/$generated_relative" ]] \
              || ! cmp -s "$file" "$canonical_public_social_output/$generated_relative"; then
              report_failure "generated-file-edit" "$file does not match public Social proto regeneration"
            fi
            ;;
          *)
            report_failure "generated-file-edit" "$file appears to be generated; update proto source and regenerate instead"
            ;;
        esac
      fi
      ;;
  esac

  if is_source_file "$file"; then
    if ! rg -Fqx -e "$file" "$vendored_files"; then
      if rg --pcre2 -n 'console\.log[[:space:]]*\(|fmt\.Println[[:space:]]*\(|println![[:space:]]*\((?![[:space:]]*"cargo:)|debugPrint[[:space:]]*\(|(^|[^[:alnum:]_])print\(' "$file" >/tmp/pt-review-match.$$ 2>/dev/null; then
        while IFS= read -r line; do
          report_failure "debug-statement" "$file:$line"
        done < /tmp/pt-review-match.$$
        rm -f /tmp/pt-review-match.$$
      fi

      if rg -n 'catch\s*\([^)]*\)\s*\{\s*\}|if\s+err\s*!=\s*nil\s*\{\s*return\s*\}|_\s*=\s*err' "$file" >/tmp/pt-review-match.$$ 2>/dev/null; then
        while IFS= read -r line; do
          report_failure "silent-error" "$file:$line"
        done < /tmp/pt-review-match.$$
        rm -f /tmp/pt-review-match.$$
      fi
    fi

    token_pattern='(AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|sk-[A-Za-z0-9]{32,})'
    credential_pattern='(api[_-]?key|secret|password)\s*[:=]\s*["'\''][^"'\'']+'
    credential_uses_pcre2=0
    case "$file" in
      *.copy.ts)
        # Copy dictionaries use colon properties as localization labels.
        # Executable credential assignments and recognizable tokens still fail.
        credential_pattern='(api[_-]?key|secret|password)\s*=\s*["'\''][^"'\'']+'
        ;;
      *.test.ts|*.test.tsx|*.test.js|*.test.jsx|*.spec.ts|*.spec.tsx|*.spec.js|*.spec.jsx)
        # Only the complete, explicitly synthetic literal is exempt. Known
        # token patterns are scanned separately, even inside that literal.
        credential_pattern='(api[_-]?key|secret|password)\s*[:=]\s*("(?!pt-test-only:[a-z0-9-]+")[^"]+|'\''(?!pt-test-only:[a-z0-9-]+'\'')[^'\'']+)'
        credential_uses_pcre2=1
        ;;
    esac
    scan_secret_pattern "$file" "$token_pattern"
    if [[ "$credential_uses_pcre2" -eq 1 ]]; then
      scan_secret_pattern "$file" "$credential_pattern" --pcre2
    else
      scan_secret_pattern "$file" "$credential_pattern"
    fi
  fi

  case "$file" in
    # Test doubles are legitimate inputs to unit tests. All source checks
    # above still apply, and product modules retain the mock API prohibition.
    *.test.ts|*.test.tsx|*.test.js|*.test.jsx|*.spec.ts|*.spec.tsx|*.spec.js|*.spec.jsx) ;;
    apps/desktop/src/**|apps/mobile/src/**|packages/**|*/apps/desktop/src/**|*/apps/mobile/src/**|*/packages/**)
      if rg -n '(mock[A-Z_]|Mock[A-Z_]|mockData|fake[A-Z_]|fixture[A-Z_]).*(api|Api|station|Station|backend|Backend)' "$file" >/tmp/pt-review-match.$$ 2>/dev/null; then
        while IFS= read -r line; do
          report_failure "mock-api" "$file:$line"
        done < /tmp/pt-review-match.$$
        rm -f /tmp/pt-review-match.$$
      fi
      ;;
  esac

  if is_ui_file "$file"; then
    # Text-node detection must not let inline arrows ("=>") split a tag:
    # the visible body cannot contain "<", ">", or braces (JSX expressions),
    # and the closing token must be a real named tag.
    # A complete URL example is a technical value; natural-language copy,
    # including copy appended to a URL, must still use the locale owner.
    if rg --pcre2 -n '<[^>]*>[[:space:]]*[A-Za-z\x{4e00}-\x{9fff}][^<>{}]*[[:space:]]*</[A-Za-z]|title=["'\''][A-Za-z\x{4e00}-\x{9fff}]|placeholder=["'\''](?!https?://[^"'\''[:space:]]+["'\''])[A-Za-z\x{4e00}-\x{9fff}]' "$file" >/tmp/pt-review-match.$$ 2> "$secret_error_file"; then
      while IFS= read -r line; do
        report_failure "hardcoded-ui-string" "$file:$line"
      done < /tmp/pt-review-match.$$
      rm -f /tmp/pt-review-match.$$
    else
      ui_scan_status=$?
      if [[ "$ui_scan_status" -gt 1 ]]; then
        report_failure "ui-scan-error" "$file: UI scan failed (rg exit $ui_scan_status): $(cat "$secret_error_file")"
      fi
    fi
  fi
done < "$tmp_files"

rm -f /tmp/pt-review-match.$$

if [[ "$failures" -gt 0 ]]; then
  echo "hard-rules: $failures blocking finding(s)" >&2
  exit 1
fi

echo "hard-rules: pass"
