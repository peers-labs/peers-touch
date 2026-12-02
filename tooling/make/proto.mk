# ─── Proto / Model ──────────────────────────────────────────────

.PHONY: model-gen model-lint

MODEL_DOMAIN ?= agent
model-gen:
	bash tooling/scripts/proto-gen-domain.sh "$(MODEL_DOMAIN)"

model-lint:
	cd packages/model && buf lint
