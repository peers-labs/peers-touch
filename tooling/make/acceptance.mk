# ─── Acceptance Framework ───────────────────────────────────────

.PHONY: acceptance-plan acceptance-plan-self acceptance-run acceptance-run-completion acceptance-run-full acceptance-run-ci acceptance-run-local-evidence \
        acceptance-run-env-evidence acceptance-run-nightly acceptance-report acceptance acceptance-validate acceptance-infra-validate \
        acceptance-driver-build acceptance-driver-build-environment acceptance-driver-smoke \
        acceptance-cell-ready acceptance-cell-status acceptance-cell-logs acceptance-cell-stop \
        acceptance-coverage-report acceptance-chat acceptance-chat-domain-validation \
        acceptance-chat-native-static acceptance-chat-native-two-client \
        acceptance-chat-native-interactions acceptance-chat-native-product-closure \
        acceptance-chat-native-typing \
        acceptance-chat-native-multi-device acceptance-chat-native-recovery \
        acceptance-chat-native-group-mls acceptance-chat-native-w8 \
        acceptance-chat-contact-message-resilience \
        acceptance-chat-w11 \
        acceptance-station-dashboard acceptance-station-dashboard-domain-validation \
        acceptance-federation acceptance-federation-domain-validation \
        acceptance-desktop-telemetry-mirror-static \
        acceptance-desktop-telemetry-mirror-template-static acceptance-desktop-telemetry-mirror-template \
        acceptance-desktop-anchor-inventory acceptance-desktop-anchor-source-static acceptance-desktop-anchor-source \
        acceptance-desktop-anchor-dom-evidence-template-static \
        acceptance-desktop-anchor-dom-evidence-collect-static \
        acceptance-desktop-anchor-dom-evidence-template acceptance-desktop-anchor-dom-evidence \
        acceptance-desktop-performance-cell-template-static acceptance-desktop-performance-cell-template \
        acceptance-desktop-performance-cell-collect-static acceptance-desktop-performance-cell-collect \
        acceptance-desktop-performance-sampler-static acceptance-desktop-performance-sampler \
        acceptance-desktop-performance-matrix acceptance-settings-single-station \
        acceptance-test-suite-runtime-reuse

ACCEPTANCE_RANGE ?= $(if $(strip $(EXECUTION_PLAN)),,HEAD)
ACCEPTANCE_TOPOLOGY_GROUP ?= auto
ACCEPTANCE_TEMPERATURE ?= cold
ACCEPTANCE_SCOPE_ARGS = --topology-group "$(ACCEPTANCE_TOPOLOGY_GROUP)" --temperature "$(ACCEPTANCE_TEMPERATURE)" $(if $(FEATURE),--feature "$(FEATURE)",) $(if $(PLATFORM_CELL),--platform-cell "$(PLATFORM_CELL)",)
ACCEPTANCE_PLAN ?=
EXECUTION_PLAN ?=
ACCEPTANCE_CLOSURE ?=
ACCEPTANCE_POLICY ?= acceptance
ACCEPTANCE_WORK_ITEM ?=
PT_ACCEPTANCE_PYTHON ?= $(if $(wildcard $(CURDIR)/.local/acceptance/python-venv/bin/python3),$(CURDIR)/.local/acceptance/python-venv/bin/python3,python3)
export PT_ACCEPTANCE_PYTHON
ifneq ($(dir $(PT_ACCEPTANCE_PYTHON)),./)
export PATH := $(dir $(PT_ACCEPTANCE_PYTHON)):$(PATH)
endif
ifneq ($(PROFILE),)
export PT_ACCEPTANCE_PROFILE := $(PROFILE)
endif
ACCEPTANCE_PLAN_OUTPUT_ARG = $(if $(ACCEPTANCE_PLAN),--output "$(ACCEPTANCE_PLAN)",)
ACCEPTANCE_RUN_PLAN_ARG = $(if $(PLAN),--plan "$(PLAN)",$(if $(ACCEPTANCE_PLAN),--plan "$(ACCEPTANCE_PLAN)",))
ACCEPTANCE_EXECUTION_PLAN_ARG = $(if $(EXECUTION_PLAN),--execution-plan "$(EXECUTION_PLAN)",)
ACCEPTANCE_CLOSURE_ARG = $(if $(ACCEPTANCE_CLOSURE),--closure "$(ACCEPTANCE_CLOSURE)",)
ACCEPTANCE_RANGE_ARG = $(if $(strip $(ACCEPTANCE_RANGE)),--range "$(ACCEPTANCE_RANGE)",)
ACCEPTANCE_RUN_SCOPE_ARG = $(if $(strip $(PLAN)$(ACCEPTANCE_PLAN)),,$(ACCEPTANCE_RANGE_ARG))
ACCEPTANCE_WORK_ITEM_ARG = $(if $(ACCEPTANCE_WORK_ITEM),--work-item "$(ACCEPTANCE_WORK_ITEM)",)
ACCEPTANCE_DRIVER_BINARY ?= .local/acceptance/bin/peers-touch-desktop
CELL ?= desktop-linux-native
CELL_GATE ?= runtime-cell-preflight
RUNTIME_CELL ?= desktop-macos-native

acceptance-driver-build:
	"$${PT_ACCEPTANCE_PYTHON:-python3}" tooling/scripts/acceptance-driver-build.py \
		--binary "$(ACCEPTANCE_DRIVER_BINARY)"

acceptance-driver-build-environment:
	@"$${PT_ACCEPTANCE_PYTHON:-python3}" tooling/scripts/acceptance-driver-build.py \
		--environment-path

acceptance-driver-smoke:
	python3 -m tooling.acceptance.drivers.tauri \
		--port "$${PT_ACCEPTANCE_WEBDRIVER_PORT:-0}"

acceptance-cell-ready:
	python3 tooling/scripts/acceptance-cell.py ready \
		--cell "$(CELL)" \
		--gate "$(CELL_GATE)"

acceptance-cell-status:
	python3 tooling/scripts/acceptance-cell.py status --cell "$(CELL)"

acceptance-cell-logs:
	python3 tooling/scripts/acceptance-cell.py logs --cell "$(CELL)"

acceptance-cell-stop:
	python3 tooling/scripts/acceptance-cell.py stop --cell "$(CELL)"

acceptance-plan:
	python3 tooling/scripts/acceptance-plan.py --root tooling/acceptance $(ACCEPTANCE_RANGE_ARG) $(ACCEPTANCE_EXECUTION_PLAN_ARG) $(ACCEPTANCE_CLOSURE_ARG) $(ACCEPTANCE_PLAN_OUTPUT_ARG)

acceptance-plan-self:
	python3 tooling/scripts/acceptance-plan.py --root tooling/acceptance --self-check $(ACCEPTANCE_PLAN_OUTPUT_ARG)

acceptance-run:
	python3 tooling/scripts/acceptance-run.py $(ACCEPTANCE_RUN_PLAN_ARG) $(ACCEPTANCE_EXECUTION_PLAN_ARG) $(ACCEPTANCE_CLOSURE_ARG) $(ACCEPTANCE_RUN_SCOPE_ARG) --execution-policy "$(ACCEPTANCE_POLICY)" $(ACCEPTANCE_WORK_ITEM_ARG)

# Explicit Settings regression scope; topology levels are not fixed domain menus.
acceptance-settings-single-station:
	@test -n "$(PROFILE)" || { echo "PROFILE is required for the single Station"; exit 2; }
	"$(PT_ACCEPTANCE_PYTHON)" tooling/scripts/acceptance-run.py \
		--gate desktop-command-dispatch-source \
		--gate desktop-primary-navigation-e2e \
		--gate chat-lifecycle-mixed-client-same-station-e2e \
		--runtime-cell "$(RUNTIME_CELL)" \
		--station-profile "station-primary=$(PROFILE)" \
		$(if $(filter 1 true,$(DRY_RUN)),--dry-run,)

.PHONY: acceptance-unit acceptance-global acceptance-single-station acceptance-cross-station acceptance-multi-federation
acceptance-unit:
	python3 tooling/scripts/acceptance-run.py --coverage unit --range "$(ACCEPTANCE_RANGE)" $(ACCEPTANCE_SCOPE_ARGS)

acceptance-global:
	python3 tooling/scripts/acceptance-run.py --coverage global $(ACCEPTANCE_SCOPE_ARGS)

acceptance-single-station:
	$(MAKE) acceptance-unit ACCEPTANCE_TOPOLOGY_GROUP=single-station

acceptance-cross-station:
	$(MAKE) acceptance-unit ACCEPTANCE_TOPOLOGY_GROUP=cross-station

acceptance-multi-federation:
	$(MAKE) acceptance-unit ACCEPTANCE_TOPOLOGY_GROUP=multi-federation

acceptance-run-completion:
	@test -n "$(EXECUTION_PLAN)" || { echo "EXECUTION_PLAN is required; set ACCEPTANCE_RANGE to the current source range" >&2; exit 2; }
	python3 tooling/scripts/acceptance-run.py $(ACCEPTANCE_EXECUTION_PLAN_ARG) $(ACCEPTANCE_RANGE_ARG) --completion

acceptance-run-full:
	@test -n "$(EXECUTION_PLAN)" || { echo "EXECUTION_PLAN is required; set ACCEPTANCE_RANGE to the current source range" >&2; exit 2; }
	python3 tooling/scripts/acceptance-run.py $(ACCEPTANCE_EXECUTION_PLAN_ARG) $(ACCEPTANCE_RANGE_ARG) --full

acceptance-run-ci:
	python3 tooling/scripts/acceptance-run.py $(ACCEPTANCE_RUN_PLAN_ARG) $(ACCEPTANCE_EXECUTION_PLAN_ARG) $(ACCEPTANCE_CLOSURE_ARG) $(ACCEPTANCE_RUN_SCOPE_ARG) --execution-policy "$(ACCEPTANCE_POLICY)" $(ACCEPTANCE_WORK_ITEM_ARG) --tier ci-structure --tier ci-cheap

acceptance-run-local-evidence:
	python3 tooling/scripts/acceptance-run.py $(ACCEPTANCE_RUN_PLAN_ARG) $(ACCEPTANCE_EXECUTION_PLAN_ARG) $(ACCEPTANCE_CLOSURE_ARG) $(ACCEPTANCE_RUN_SCOPE_ARG) --execution-policy "$(ACCEPTANCE_POLICY)" $(ACCEPTANCE_WORK_ITEM_ARG) --tier local-evidence

acceptance-run-env-evidence:
	python3 tooling/scripts/acceptance-run.py $(ACCEPTANCE_RUN_PLAN_ARG) $(ACCEPTANCE_EXECUTION_PLAN_ARG) $(ACCEPTANCE_CLOSURE_ARG) $(ACCEPTANCE_RUN_SCOPE_ARG) --execution-policy "$(ACCEPTANCE_POLICY)" $(ACCEPTANCE_WORK_ITEM_ARG) --tier env-evidence

acceptance-run-nightly:
	python3 tooling/scripts/acceptance-run.py $(ACCEPTANCE_RUN_PLAN_ARG) $(ACCEPTANCE_EXECUTION_PLAN_ARG) $(ACCEPTANCE_CLOSURE_ARG) $(ACCEPTANCE_RUN_SCOPE_ARG) --execution-policy "$(ACCEPTANCE_POLICY)" $(ACCEPTANCE_WORK_ITEM_ARG) --tier nightly

acceptance-report:
	python3 tooling/scripts/acceptance-report.py $(ACCEPTANCE_RUN_PLAN_ARG) $(if $(ACCEPTANCE_RUN),--run "$(ACCEPTANCE_RUN)",)

acceptance:
	python3 tooling/scripts/acceptance-run.py $(ACCEPTANCE_RUN_PLAN_ARG) $(ACCEPTANCE_EXECUTION_PLAN_ARG) $(ACCEPTANCE_CLOSURE_ARG) $(ACCEPTANCE_RUN_SCOPE_ARG) --execution-policy "$(ACCEPTANCE_POLICY)" $(ACCEPTANCE_WORK_ITEM_ARG)

acceptance-validate:
	python3 tooling/scripts/acceptance-validate.py $(if $(DOMAIN),--domain $(DOMAIN),)

acceptance-infra-validate:
	python3 tooling/scripts/acceptance-validate.py --infra

# MAT-T3: synthetic Suite warm-reuse, source-identity invalidation, attach-only
# enforcement and opt-in shared compile-cache configuration checks.
acceptance-test-suite-runtime-reuse:
	"$${PT_ACCEPTANCE_PYTHON:-python3}" -m unittest \
		tooling.acceptance.tests.test_suite_runtime_reuse

acceptance-coverage-report:
	python3 tooling/scripts/acceptance-coverage-report.py

# Ratcheted ingress gate: every requirement must confirm its materials
# (resolving feature/capability/gate links, or an explicitly baseline-acknowledged
# unmapped gap with a rationale). Run --update-baseline only after review.
material-id-gate:
	python3 tooling/scripts/material-id-gate.py

material-id-baseline:
	python3 tooling/scripts/material-id-gate.py --update-baseline

acceptance-chat:
	python3 tooling/scripts/acceptance-run.py \
		--gate acceptance-plan-self \
		--gate proto-build \
		--gate station-messaging-unit \
		--gate messaging-platform-contract \
		--gate desktop-check \
		--gate chat-native-visible-static \
		--gate chat-lifecycle-onboarding-e2e \
		--gate chat-native-two-client-e2e

acceptance-chat-domain-validation:
	python3 tooling/scripts/acceptance-run.py \
		--gate acceptance-plan-self \
		--gate proto-build \
		--gate station-messaging-unit \
		--gate messaging-platform-contract \
		--gate desktop-check \
		--gate chat-native-visible-static \
		--gate chat-lifecycle-onboarding-e2e \
		--gate chat-native-two-client-e2e
	python3 tooling/scripts/acceptance-run.py --gate chat-domain-validation

acceptance-chat-native-static:
	python3 tooling/scripts/acceptance-run.py --gate chat-native-visible-static

acceptance-chat-native-two-client:
	PT_ACCEPTANCE_RUNTIME_CELL="$(RUNTIME_CELL)" \
		python3 tooling/scripts/acceptance-run.py \
		--gate chat-native-two-client-e2e \
		--runtime-cell "$(RUNTIME_CELL)"

acceptance-chat-native-submitted-command-recovery:
	PT_ACCEPTANCE_RUNTIME_CELL="$(RUNTIME_CELL)" \
		python3 tooling/scripts/acceptance-run.py \
		--gate chat-native-submitted-command-recovery-e2e \
		--runtime-cell "$(RUNTIME_CELL)"

acceptance-chat-native-interactions:
	PT_ACCEPTANCE_RUNTIME_CELL="$(RUNTIME_CELL)" \
		python3 tooling/scripts/acceptance-run.py \
		--gate chat-native-interactions-e2e \
		--runtime-cell "$(RUNTIME_CELL)"

acceptance-chat-native-product-closure:
	PT_ACCEPTANCE_RUNTIME_CELL="$(RUNTIME_CELL)" \
		python3 tooling/scripts/acceptance-run.py \
		--gate chat-native-product-closure-e2e \
		--runtime-cell "$(RUNTIME_CELL)"

acceptance-chat-native-typing:
	PT_ACCEPTANCE_RUNTIME_CELL="$(RUNTIME_CELL)" \
		python3 tooling/scripts/acceptance-run.py \
		--gate chat-native-typing-e2e \
		--runtime-cell "$(RUNTIME_CELL)"

acceptance-chat-native-multi-device:
	PT_ACCEPTANCE_RUNTIME_CELL="$(RUNTIME_CELL)" \
		python3 tooling/scripts/acceptance-run.py \
		--gate chat-native-multi-device-e2e \
		--runtime-cell "$(RUNTIME_CELL)"

acceptance-chat-native-recovery:
	PT_ACCEPTANCE_RUNTIME_CELL="$(RUNTIME_CELL)" \
		python3 tooling/scripts/acceptance-run.py \
		--gate chat-native-recovery-e2e \
		--runtime-cell "$(RUNTIME_CELL)"

acceptance-chat-native-group-mls:
	PT_ACCEPTANCE_RUNTIME_CELL="$(RUNTIME_CELL)" \
		python3 tooling/scripts/acceptance-run.py \
		--gate chat-native-group-mls-e2e \
		--runtime-cell "$(RUNTIME_CELL)"

acceptance-chat-contact-message-resilience:
	PT_ACCEPTANCE_RUNTIME_CELL="$(RUNTIME_CELL)" \
		python3 tooling/scripts/acceptance-run.py \
		--gate chat-contact-message-resilience-e2e \
		--runtime-cell "$(RUNTIME_CELL)"

acceptance-chat-native-w8:
	PT_ACCEPTANCE_RUNTIME_CELL="$(RUNTIME_CELL)" \
		python3 tooling/scripts/acceptance-run.py \
		--runtime-cell "$(RUNTIME_CELL)" \
		--gate chat-native-two-client-e2e \
		--gate chat-native-interactions-e2e \
		--gate chat-native-typing-e2e \
		--gate chat-native-multi-device-e2e \
		--gate chat-native-recovery-e2e \
		--gate chat-native-group-mls-e2e

acceptance-chat-w11:
	python3 tooling/scripts/acceptance-closure-gen.py \
		--contract tooling/acceptance/closures/messaging-w11.yaml \
		--output tooling/acceptance/plans/chat-w11-closure.json \
		--manifest-output tooling/acceptance/reports/w11-contract-manifest.json
	PT_ACCEPTANCE_RUNTIME_CELL="desktop-linux-native" \
		python3 tooling/scripts/acceptance-run.py \
		--plan tooling/acceptance/plans/chat-w11-closure.json \
		--runtime-cell "desktop-linux-native"

acceptance-desktop-anchor-inventory:
	python3 tooling/scripts/acceptance-run.py --gate desktop-anchor-inventory-gate

acceptance-desktop-anchor-source-static:
	python3 tooling/scripts/acceptance-run.py --gate desktop-anchor-source-static-gate

acceptance-desktop-anchor-source:
	python3 tooling/scripts/acceptance-run.py --gate desktop-anchor-source-gate

acceptance-desktop-anchor-dom-evidence-template-static:
	python3 tooling/scripts/acceptance-run.py --gate desktop-anchor-dom-evidence-template-static-gate

acceptance-desktop-anchor-dom-evidence-collect-static:
	python3 tooling/scripts/acceptance-run.py --gate desktop-anchor-dom-evidence-collect-static-gate

acceptance-desktop-anchor-dom-evidence-template:
	python3 tooling/scripts/acceptance-run.py --gate desktop-anchor-dom-evidence-template-gate

acceptance-desktop-anchor-dom-evidence:
	python3 tooling/scripts/acceptance-run.py --gate desktop-anchor-dom-evidence-gate

acceptance-desktop-performance-cell-template-static:
	python3 tooling/scripts/acceptance-run.py --gate desktop-performance-cell-template-static-gate

acceptance-desktop-performance-cell-template:
	python3 tooling/scripts/acceptance-run.py --gate desktop-performance-cell-template-gate

acceptance-desktop-performance-cell-collect-static:
	python3 tooling/scripts/acceptance-run.py --gate desktop-performance-cell-collect-static-gate

acceptance-desktop-performance-cell-collect:
	python3 tooling/scripts/acceptance-run.py --gate desktop-performance-cell-collect-gate

acceptance-desktop-performance-sampler-static:
	python3 tooling/scripts/acceptance-run.py --gate desktop-performance-sampler-static-gate

acceptance-desktop-performance-sampler:
	python3 tooling/scripts/acceptance-run.py --gate desktop-performance-sampler-gate

acceptance-desktop-telemetry-mirror-static:
	python3 tooling/scripts/acceptance-run.py --gate desktop-telemetry-mirror-static-gate

acceptance-desktop-telemetry-mirror-template-static:
	python3 tooling/scripts/acceptance-run.py --gate desktop-telemetry-mirror-template-static-gate

acceptance-desktop-telemetry-mirror-template:
	python3 tooling/scripts/acceptance-run.py --gate desktop-telemetry-mirror-template-gate

acceptance-station-dashboard:
	python3 tooling/scripts/acceptance-run.py \
		--gate acceptance-plan-self \
		--gate station-dashboard-unit \
		--gate station-dashboard-web-check

acceptance-station-dashboard-domain-validation: acceptance-station-dashboard
	python3 tooling/scripts/acceptance-run.py --gate station-dashboard-domain-validation

acceptance-desktop-performance-matrix:
	python3 tooling/scripts/acceptance-run.py --gate desktop-performance-matrix-gate

acceptance-federation:
	python3 tooling/scripts/acceptance-run.py \
		--gate acceptance-plan-self \
		--gate proto-build \
		--gate station-federation-unit \
		--gate desktop-check \
		--gate station-access-federation-boundary-e2e

acceptance-federation-domain-validation: acceptance-federation
	python3 tooling/scripts/acceptance-run.py --gate federation-domain-validation
