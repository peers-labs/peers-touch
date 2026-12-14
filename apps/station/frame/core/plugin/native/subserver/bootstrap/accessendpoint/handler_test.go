package accessendpoint

import (
	"context"
	"testing"

	"github.com/peers-labs/peers-touch/station/frame/core/server"
	"github.com/stretchr/testify/require"
)

type originTestRequest struct{ headers map[string]string }

func (r *originTestRequest) Context() context.Context  { return context.Background() }
func (r *originTestRequest) Header() map[string]string { return r.headers }
func (r *originTestRequest) Method() server.Method     { return server.POST }
func (r *originTestRequest) Path() string              { return Path }
func (r *originTestRequest) Body() []byte              { return nil }

type originTestResponse struct{}

func (r *originTestResponse) Header() map[string]string { return map[string]string{} }
func (r *originTestResponse) SetHeader(string, string)  {}
func (r *originTestResponse) Write([]byte) (int, error) { return 0, nil }
func (r *originTestResponse) Flush() error              { return nil }
func (r *originTestResponse) WriteHeader(int)           {}
func (r *originTestResponse) Status() int               { return 200 }

func TestRequestOriginContextExtractsForwardedEdgeOrigin(t *testing.T) {
	cases := []struct {
		name    string
		headers map[string]string
		want    string
	}{
		{
			name: "https edge via forwarded host/proto",
			headers: map[string]string{
				"X-Forwarded-Proto": "https",
				"X-Forwarded-Host":  "10.37.195.98:18443",
			},
			want: "https://10.37.195.98:18443",
		},
		{
			name: "forwarded proto list takes first hop",
			headers: map[string]string{
				"X-Forwarded-Proto": "https, http",
				"X-Forwarded-Host":  "edge.example:18443",
			},
			want: "https://edge.example:18443",
		},
		{
			name: "host header fallback defaults to http",
			headers: map[string]string{
				"Host": "10.37.195.98:18280",
			},
			want: "http://10.37.195.98:18280",
		},
		{
			name:    "no host leaves origin empty",
			headers: map[string]string{},
			want:    "",
		},
		{
			name: "header names are case insensitive",
			headers: map[string]string{
				"x-forwarded-proto": "https",
				"x-forwarded-host":  "10.0.0.1:18443",
			},
			want: "https://10.0.0.1:18443",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var got string
			next := func(ctx context.Context, _ server.Request, _ server.Response) error {
				got = RequestOrigin(ctx)
				return nil
			}
			wrapped := RequestOriginContext(next)
			err := wrapped(context.Background(), &originTestRequest{headers: tc.headers}, &originTestResponse{})
			require.NoError(t, err)
			require.Equal(t, tc.want, got)
		})
	}
}
