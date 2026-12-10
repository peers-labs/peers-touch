package providerplugin

import (
	"testing"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	model "github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
)

func TestEnrollmentStateForRow(t *testing.T) {
	now := time.Now()
	enrolled := &persistence.ProviderPluginInstallation{EnrollmentRequired: true, EnrolledAt: &now, LastEnrollmentID: "t_old"}
	never := &persistence.ProviderPluginInstallation{EnrollmentRequired: true}
	legacy := &persistence.ProviderPluginInstallation{EnrollmentRequired: false}

	cases := []struct {
		name string
		row  *persistence.ProviderPluginInstallation
		has  bool
		id   string
		want model.ProviderPluginEnrollmentState
	}{
		{"legacy", legacy, false, "", model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_LEGACY},
		{"never enrolled no token pending", never, false, "", model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_PENDING},
		{"enrolled but token revoked -> revoked", enrolled, false, "", model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_REVOKED},
		{"active token matches last enrollment", enrolled, true, "t_old", model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_ENROLLED},
		{"rotated new token awaiting re-enroll", enrolled, true, "t_new", model.ProviderPluginEnrollmentState_PROVIDER_PLUGIN_ENROLLMENT_PENDING},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := EnrollmentStateForRow(tc.row, tc.has, tc.id); got != tc.want {
				t.Fatalf("got %v want %v", got, tc.want)
			}
		})
	}
}
