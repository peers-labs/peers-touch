# ─── Proto / Model ──────────────────────────────────────────────

.PHONY: model-gen model-lint plugin-conformance

MODEL_DOMAIN ?= agent
model-gen:
	bash tooling/scripts/proto-gen-domain.sh "$(MODEL_DOMAIN)"

model-lint:
	cd packages/model && buf lint

# Validate the canonical peers.plugin/v1 schema, six-kind examples, real
# peers-plugins manifests, and root-vs-follower schema drift (UEA-D12/C0).
plugin-conformance:
	python3 tooling/scripts/plugin-conformance/conformance.py
