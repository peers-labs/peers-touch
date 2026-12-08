# Distribution packaging — XCFG-D05
#
#   make package PRODUCT=desktop FLAVOR=geek [TARGET=dmg]
#   make package PRODUCT=mobile  FLAVOR=xx   TARGET=android-apk REGION=cn
#
# Unknown products/flavors/labels fail closed in tooling/distribution.

PRODUCT ?=
FLAVOR ?=
TARGET ?=
CHANNEL ?=
REGION ?=
VERSION ?=
LABELS ?=

DISTRIBUTION_ARGS = --product "$(PRODUCT)" --flavor "$(FLAVOR)" \
	$(if $(TARGET),--target "$(TARGET)") \
	$(if $(CHANNEL),--channel "$(CHANNEL)") \
	$(if $(REGION),--region "$(REGION)") \
	$(if $(VERSION),--version "$(VERSION)") \
	$(if $(LABELS),--labels "$(LABELS)")

.PHONY: package package-dry-run review-ui-surfaces

package package-dry-run:
	@node tooling/distribution/package.mjs $(DISTRIBUTION_ARGS) \
		$(if $(filter package-dry-run,$@),--dry-run)

review-ui-surfaces:
	@node tooling/scripts/review/ui-surface-authority.mjs verify --host apps/desktop
