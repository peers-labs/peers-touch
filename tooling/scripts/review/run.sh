#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: run.sh [--range <git-range>] [--strict-knowledge]

Runs the Peers-Touch review framework checks that are safe for local and CI use.
USAGE
}

diff_range="HEAD"
strict_knowledge=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --range)
      diff_range="${2:?missing --range value}"
      shift 2
      ;;
    --strict-knowledge)
      strict_knowledge=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "review run: unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if ! command -v rg >/dev/null 2>&1; then
  echo "review run: ripgrep (rg) is required; no checks were run" >&2
  exit 2
fi

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

echo "== Review route =="
route_output="$(tooling/scripts/review/route-change.sh --range "$diff_range")"
printf '%s\n' "$route_output"

echo
echo "== Hard rules =="
tooling/scripts/review/hard-rules.sh --range "$diff_range"

echo
echo "== Code structure signals =="
node tooling/skills/quality/pt-code-structure-review/scripts/structure-signals.mjs \
  --range "$diff_range"

# Advisory only: knip output is contextual input for the semantic structure
# decision. It never gates the pipeline and SKIPs without the toolchain.
echo
echo "== Dead code advisory (non-blocking) =="
node tooling/scripts/review/dead-code-advisory.mjs || true

if rg -q '^\[code-structure\]$' <<< "$route_output"; then
  echo
  echo "== Code structure decision =="
  if python3 tooling/scripts/review/code_structure_decision.py verify \
    --range "$diff_range"; then
    :
  else
    decision_status=$?
    if [[ "$decision_status" -eq 2 ]] &&
      [[ "${CI:-}" =~ ^(1|true|TRUE|yes|YES)$ ]]; then
      echo "code-structure decision: pending semantic reviewer"
    else
      exit "$decision_status"
    fi
  fi
fi

echo
echo "== Primitive layer boundary =="
# App/prototype layers compose peers-ui; they must not restyle .pt-*
# primitives or re-implement their state machinery. Ratcheted baseline,
# see docs/knowledge/invariants/app-layer-must-not-restyle-primitives.md.
node tooling/scripts/review/primitive-layer-guard.mjs

echo
echo "== Component Bill of Materials / layer direction =="
# Every UI module is registered in component-bom.json with its base/frame/
# domain layer; base must not import ui-composite. See
# docs/client/common/ui-identity/component-architecture.md.
node tooling/scripts/review/component-bom.mjs

echo
echo "== Native form-control unification ratchet =="
# Ordinary inputs/selects/textareas must compose peers Field/TextField/Select.
# Exact reason-coded inventory; new/unlisted native controls fail and migrated
# entries must be removed from the approved list (only shrinks).
node tooling/scripts/review/native-control-guard.mjs
node --test tooling/scripts/review/native-control-guard.test.mjs

echo
echo "== antd / LobeHub residue ratchet (peers-ui only) =="
# antd/@ant-design/@lobehub/antd-style must disappear from runtime, prototypes,
# applets and x-config. Shrink-only inventory; regenerate with --write after a
# migration slice. See docs/knowledge/invariants/client-ui-identity-before-edit.md.
node tooling/scripts/review/antd-residue-guard.mjs

echo
echo "== Global UI standards ratchet (buttons / danger color / CJK literals) =="
# Baseline-only-shrinks enforcement for the rest of the machine-checkable UI
# identity rules across desktop + mobile. New native buttons, hand-painted
# semantic reds, or hardcoded CJK UI literals fail until migrated.
node tooling/scripts/review/ui-standards-guard.mjs
node --test tooling/scripts/review/ui-standards-guard.test.mjs

echo
echo "== Composite dependency and style boundary =="
node tooling/scripts/ui-system/composite-layer-guard.mjs
node --test --test-reporter=tap tooling/scripts/ui-system/composite-layer-guard.test.mjs

echo
echo "== Complete UI surface structure and review status =="
# Submission checks structure; current review records are a formal release gate.
node tooling/scripts/review/ui-surface-authority.mjs inspect
node --test tooling/scripts/review/ui-surface-authority.test.mjs

echo
echo "== peers token reference guard =="
# Every var(--pt-*) the desktop renderer consumes must be emitted by the
# token package or defined as a local alias/extension point.
node tooling/scripts/review/pt-token-reference-guard.mjs "$(pwd)"
node --test tooling/scripts/review/pt-token-reference-guard.test.mjs

echo
echo "== Mobile surface boundary =="
# Product surface (mobile/chat/src/app) and the evidence harness
# (MobilePrototype/mp-*) have different machine-locked contracts; views must
# not cross-import. Sharing is via @peers-touch/ui and pure app/model.
node tooling/scripts/review/mobile-surface-boundary.mjs

echo
echo "== Frontend runtime registry =="
node tooling/scripts/check-frontend-runtime-registry.mjs --range "$diff_range"

echo
echo "== Client boundary contracts =="
# Ownership must hold for every review, not only when an agent remembers the
# per-app pnpm check: social wire placement and runtime boundaries are
# source-only scans, plus their deterministic contract test.
node tooling/devctl/index.mjs check desktop-social-wire --root .
node tooling/devctl/index.mjs check mobile-social-wire --root .
node tooling/devctl/index.mjs check social-runtime-boundaries --root .
python3 tooling/scripts/check_social_runtime_boundaries_test.py

echo
echo "== Knowledge match =="
if [[ "$strict_knowledge" -eq 1 ]]; then
  tooling/scripts/review/knowledge-match.sh --range "$diff_range" --strict
else
  tooling/scripts/review/knowledge-match.sh --range "$diff_range"
fi

echo
echo "== Doc review cadence =="
if [[ "$strict_knowledge" -eq 1 ]]; then
  tooling/scripts/review/doc-review-cadence.sh
else
  tooling/scripts/review/doc-review-cadence.sh --warn-only
fi

if ! changed_for_skill="$(git diff --name-only "$diff_range" --)"; then
  echo "review run: invalid or unreadable git range: $diff_range" >&2
  exit 1
fi
if [[ "$diff_range" == "HEAD" ]]; then
  changed="$(printf '%s\n%s\n' "$changed_for_skill" "$(git ls-files --others --exclude-standard)" | sed '/^$/d' | sort -u)"
else
  changed="$(printf '%s\n' "$changed_for_skill" | sed '/^$/d' | sort -u)"
fi
if rg -q '^(tooling/skills/|tooling/review-fixtures/|tooling/scripts/review/|docs/global/code-review-framework.md|AGENTS.md|docs/architecture/|docs/client/|docs/station/|docs/global/coding-guide/|docs/knowledge/)' <<< "$changed"; then
  echo
  echo "== Review skill freshness =="
  tooling/scripts/review/skill-check.sh
fi

echo
echo "review automation: pass"
