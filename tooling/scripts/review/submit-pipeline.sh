#!/usr/bin/env bash
set -euo pipefail

if ! command -v make >/dev/null 2>&1; then
  if command -v gmake >/dev/null 2>&1; then
    make() {
      gmake "$@"
    }
  else
    echo "submit-pipeline: GNU Make is required" >&2
    exit 127
  fi
fi

usage() {
  cat <<'USAGE'
Usage: submit-pipeline.sh [--base <base-ref>] [--range <git-range>]
  [--execution-plan <formal-plan>]
  --integration-plan <external-json> --integration-results <external-json>
  --integration-review <external-json> [--acceptance-run <original-run-json>]
  [--skip-ci-gates]

Runs the submit-time review pipeline before creating or updating a PR/MR.
Default base: origin/master when available, otherwise master.
USAGE
}

base_ref=""
diff_range=""
skip_ci_gates=0
integration_plan=""
integration_results=""
integration_review=""
execution_plan="${PT_EXECUTION_PLAN:-}"
acceptance_run=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --base)
      base_ref="${2:?missing --base value}"
      shift 2
      ;;
    --range)
      diff_range="${2:?missing --range value}"
      shift 2
      ;;
    --execution-plan)
      execution_plan="${2:?missing --execution-plan value}"
      shift 2
      ;;
    --acceptance-run)
      acceptance_run="${2:?missing --acceptance-run value}"
      shift 2
      ;;
    --skip-ci-gates)
      skip_ci_gates=1
      shift
      ;;
    --integration-plan|--integration-results|--integration-review)
      case "$1" in
        --integration-plan) integration_plan="${2:?missing evidence path}" ;;
        --integration-results) integration_results="${2:?missing evidence path}" ;;
        --integration-review) integration_review="${2:?missing evidence path}" ;;
      esac
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "submit-pipeline: unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"
if [[ "$skip_ci_gates" -eq 1 ]]; then
  echo "submit-pipeline: BLOCKED: --skip-ci-gates cannot produce submit approval" >&2
  exit 1
fi
if [[ -z "$integration_plan" || -z "$integration_results" || -z "$integration_review" ]]; then
  echo "submit-pipeline: BLOCKED: source-bound integration plan/results/review required" >&2
  exit 1
fi
if [[ -z "$base_ref" ]]; then
  if git rev-parse --verify --quiet origin/master >/dev/null; then
    base_ref="origin/master"
  else
    base_ref="master"
  fi
fi

base_ref="$(git rev-parse --verify "${base_ref}^{commit}")"
policy_root="$(mktemp -d "${TMPDIR:-/tmp}/pt-submit-policy.XXXXXX")"
trap 'rm -rf "$policy_root"' EXIT
git archive "$base_ref" \
  tooling/scripts/review/integration_review.py \
  tooling/scripts/review/merge_scope.py \
  tooling/scripts/review/integration_gate.py \
  tooling/scripts/review/integration_evidence.py \
  docs/architecture/engineering/quality/integration-review.md \
  | tar -x -C "$policy_root"

python3 "$policy_root/tooling/scripts/review/integration_review.py" verify \
  --repo-root "$repo_root" --ours HEAD --theirs "$base_ref" --candidate auto \
  --plan "$integration_plan" --results "$integration_results" --review "$integration_review"

if [[ -z "$diff_range" ]]; then
  if [[ -z "$base_ref" ]]; then
    if git rev-parse --verify --quiet origin/master >/dev/null; then
      base_ref="origin/master"
    else
      base_ref="master"
    fi
  fi
  diff_range="${base_ref}...HEAD"
fi

if ! git diff --name-only "$diff_range" -- >/dev/null; then
  echo "submit-pipeline: invalid or unreadable git range: $diff_range" >&2
  exit 1
fi

scope_plan="$(mktemp)"
plan_resolution="$(mktemp)"
ci_output="$(mktemp)"
trap 'rm -rf "$policy_root"; rm -f "$scope_plan" "$plan_resolution" "$ci_output"' EXIT
plan_args=(--allow-untracked)
if [[ -n "$execution_plan" ]]; then
  plan_args+=(--plan "$execution_plan")
fi
python3 tooling/scripts/execution-plan.py "${plan_args[@]}" > "$plan_resolution"
tracked="$(
  python3 - "$plan_resolution" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    result = json.load(handle)
print("1" if result.get("tracked") is True else "0")
PY
)"
if [[ "$tracked" == "1" ]]; then
  execution_plan="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["plan"])' "$plan_resolution")"
  python3 tooling/scripts/acceptance-plan.py \
    --root tooling/acceptance \
    --execution-plan "$execution_plan" --range "$diff_range" \
    --completion \
    --output "$scope_plan" >/dev/null
else
  python3 tooling/scripts/acceptance-plan.py \
    --root tooling/acceptance \
    --range "$diff_range" \
    --output "$scope_plan" >/dev/null
fi
infra_only="$(
  python3 - "$scope_plan" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    plan = json.load(handle)
features = set(plan.get("impacted_features", []))
print("1" if features == {"acceptance-framework"} else "0")
PY
)"

echo "Submit-Time Review Pipeline"
echo "==========================="
echo "range: $diff_range"
echo "mode: $([[ "$tracked" == "1" ]] && echo tracked || echo standalone)"
echo "acceptance_scope: $([[ "$infra_only" == "1" ]] && echo infra || echo business-or-mixed)"

echo
echo "== Explicit execution plan inspection =="
cat "$plan_resolution"

echo
echo "== Quality evidence =="
make quality-evidence REVIEW_RANGE="$diff_range"

echo
echo "== Review framework =="
tooling/scripts/review/run.sh --range "$diff_range" --strict-knowledge

echo
echo "== Acceptance structure =="
if [[ "$infra_only" == "1" ]]; then
  make acceptance-infra-validate
else
  make acceptance-validate
fi
make acceptance-coverage-report
echo
echo "== Acceptance CI gates =="
if python3 - "$scope_plan" <<'PY'
import json
import sys
from pathlib import Path

raise SystemExit(0 if json.loads(Path(sys.argv[1]).read_text())["selected_gates"] else 1)
PY
then
  make acceptance-run-ci PLAN="$scope_plan" EXECUTION_PLAN= ACCEPTANCE_CLOSURE= ACCEPTANCE_POLICY=acceptance |
    tee "$ci_output"
else
  echo "No affected Gates in the generated scope: NOT_APPLICABLE."
fi
ci_run="$(python3 - "$ci_output" "$scope_plan" <<'PY'
import json
import sys
from pathlib import Path
from tooling.acceptance.core import ArtifactRef, EvidenceStore

lines = Path(sys.argv[1]).read_text(encoding="utf-8").splitlines()
references = [json.loads(line[5:]) for line in lines if line.startswith("run: ")]
if not references and not json.loads(Path(sys.argv[2]).read_text())["selected_gates"]:
    raise SystemExit(0)
if len(references) != 1:
    raise SystemExit("submit-pipeline: expected exactly one original Runner artifact")
reference = ArtifactRef.from_dict(references[0])
if reference.gate_id != "acceptance-run" or reference.path != "reports/run.json":
    raise SystemExit("submit-pipeline: unexpected Runner artifact identity")
store = EvidenceStore.from_environment(repo_root=Path.cwd(), worktree=Path.cwd())
store.read_json(reference)
print(store.resolve(reference))
PY
)"
if [[ -n "$ci_run" ]]; then
  make acceptance-report PLAN="$scope_plan" ACCEPTANCE_RUN="$ci_run"
else
  echo "No executable Acceptance obligations; no run report."
fi

echo
echo "== Acceptance gap detector =="
gap_args=(
  --claim "Change range $diff_range is ready for PR review"
  --range "$diff_range"
  --plan "$scope_plan"
)
if [[ -n "$acceptance_run" ]]; then
  gap_args+=(--run "$acceptance_run")
elif [[ -n "$ci_run" ]]; then
  gap_args+=(--run "$ci_run")
fi
python3 tooling/scripts/acceptance-gap-detect.py "${gap_args[@]}"

echo
echo "== Current integration admission =="
python3 "$policy_root/tooling/scripts/review/integration_review.py" verify \
  --repo-root "$repo_root" --ours HEAD --theirs "$base_ref" --candidate auto \
  --plan "$integration_plan" --results "$integration_results" --review "$integration_review"

echo
echo "submit-pipeline: pass"
echo "quality evidence: gate=quality-evidence role=quality-markdown"
echo "quality evidence inspect: python3 tooling/scripts/acceptance-artifact.py cat --gate quality-evidence --role quality-markdown"
echo "acceptance report: gate=acceptance-report role=report"
echo "acceptance report inspect: python3 tooling/scripts/acceptance-artifact.py cat --gate acceptance-report --role report"
