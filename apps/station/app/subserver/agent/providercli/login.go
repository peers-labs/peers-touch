// Package providercli implements the CLI projection of the Station Provider
// management capability. It is a thin HTTP client over the same actor-facing
// Dashboard control-plane routes the web surface uses; it never mutates
// storage directly and never bypasses actor/owner authorization.
package providercli

import (
	"bytes"
	"crypto/rand"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/peers-labs/peers-touch/station/frame/core/facility/session"
	"github.com/peers-labs/peers-touch/station/frame/core/types"
	authpb "github.com/peers-labs/peers-touch/station/frame/touch/model"
	accesspb "github.com/peers-labs/peers-touch/station/frame/touch/model/accessgate"
	peerpb "github.com/peers-labs/peers-touch/station/frame/touch/model/peer"
	"google.golang.org/protobuf/proto"
)

// LoginResult is the authenticated actor session returned by the access gate.
type LoginResult struct {
	Token         string `json:"token"`
	PTID          string `json:"ptid"`
	StationPeerID string `json:"stationPeerId,omitempty"`
}

const (
	requiredCapabilities = "access-gate,actor-ptid,station-identity"
	protobufContentType  = "application/protobuf"
)

// Login performs the canonical password access-gate flow against a Station
// origin and returns the actor access token.
func Login(station, email, password string) (*LoginResult, error) {
	origin, err := normalizeOrigin(station)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(email) == "" || password == "" {
		return nil, fmt.Errorf("email and password are required")
	}

	stationPeerID, err := verifyStationIdentity(origin)
	if err != nil {
		return nil, err
	}
	deviceID := "provider-cli-" + uuid.NewString()

	start := &accesspb.StartAccessAttemptResponse{}
	if err := postPeersProto(origin+"/actor/access/start",
		&accesspb.StartAccessAttemptRequest{
			StationUrl:    origin,
			StationPeerId: stationPeerID,
			Client: &accesspb.AccessGateClientInfo{
				Platform:            string(session.DeviceTypeDesktop),
				AppVersion:          "1",
				DeviceId:            deviceID,
				Locale:              "en",
				LifecycleGeneration: 1,
			},
		}, start); err != nil {
		return nil, fmt.Errorf("start access attempt: %w", err)
	}
	decision := start.GetDecision()
	if decision == nil || decision.GetAttemptId() == "" {
		return nil, fmt.Errorf("access start returned no decision")
	}
	gate := currentLoginGate(decision)
	if gate == nil {
		return nil, fmt.Errorf("canonical password gate is unavailable")
	}

	submit := &accesspb.SubmitAccessGateResponse{}
	if err := postPeersProto(origin+"/actor/access/submit",
		&accesspb.SubmitAccessGateRequest{
			AttemptId:           decision.GetAttemptId(),
			GateId:              gate.GetGateId(),
			Type:                accesspb.AccessGateType_ACCESS_GATE_TYPE_AUTH_LOGIN,
			ActionInput:         &accesspb.SubmitAccessGateRequest_Login{Login: &authpb.LoginRequest{Email: email, Password: password, DeviceType: string(session.DeviceTypeDesktop)}},
			ActionId:            gate.GetActionId(),
			StationPeerId:       stationPeerID,
			DeviceId:            deviceID,
			LifecycleGeneration: 1,
			SchemaRevision:      gate.GetSchemaRevision(),
			SchemaDigest:        gate.GetSchemaDigest(),
			SubmissionId:        uuid.NewString(),
		}, submit); err != nil {
		return nil, fmt.Errorf("submit access gate: %w", err)
	}
	if submit.GetDecision().GetState() != accesspb.AccessDecisionState_ACCESS_DECISION_STATE_GRANTED {
		return nil, fmt.Errorf("access decision is not granted: %s", submit.GetDecision().GetState())
	}
	sessionInfo := submit.GetLoginResponse()
	if sessionInfo == nil || sessionInfo.GetTokens().GetAccessToken() == "" || sessionInfo.GetActorRef().GetPtid() == "" {
		return nil, fmt.Errorf("access submit returned an incomplete session")
	}
	return &LoginResult{
		Token:         sessionInfo.GetTokens().GetAccessToken(),
		PTID:          sessionInfo.GetActorRef().GetPtid(),
		StationPeerID: stationPeerID,
	}, nil
}

func verifyStationIdentity(origin string) (string, error) {
	challenge := make([]byte, 32)
	if _, err := rand.Read(challenge); err != nil {
		return "", fmt.Errorf("generate Station challenge: %w", err)
	}
	response := &peerpb.StationIdentityResponse{}
	if err := postDirectProto(origin+"/sub-bootstrap/station-identity",
		&peerpb.StationIdentityRequest{Challenge: challenge}, response); err != nil {
		return "", fmt.Errorf("read Station identity: %w", err)
	}
	verified, err := peerpb.VerifyStationIdentityResponse(response, challenge, origin,
		strings.Split(requiredCapabilities, ","), time.Now().UTC())
	if err != nil {
		return "", err
	}
	return verified.Statement.GetStationPeerId(), nil
}

func currentLoginGate(decision *accesspb.AccessDecision) *accesspb.AccessGate {
	for _, gate := range decision.GetGates() {
		if gate.GetGateId() == decision.GetCurrentGateId() &&
			gate.GetType() == accesspb.AccessGateType_ACCESS_GATE_TYPE_AUTH_LOGIN {
			return gate
		}
	}
	return nil
}

func postPeersProto(endpoint string, request proto.Message, response proto.Message) error {
	body, err := requestBytes(request)
	if err != nil {
		return err
	}
	raw, err := executePost(endpoint, body)
	if err != nil {
		return err
	}
	envelope := &types.PeersResponse{}
	if err := proto.Unmarshal(raw, envelope); err != nil {
		return fmt.Errorf("decode Peers response: %w", err)
	}
	if envelope.GetData() == nil {
		return fmt.Errorf("Peers response has no data: code=%s msg=%s", envelope.GetCode(), envelope.GetMsg())
	}
	return envelope.GetData().UnmarshalTo(response)
}

func postDirectProto(endpoint string, request proto.Message, response proto.Message) error {
	body, err := requestBytes(request)
	if err != nil {
		return err
	}
	raw, err := executePost(endpoint, body)
	if err != nil {
		return err
	}
	return proto.Unmarshal(raw, response)
}

func requestBytes(message proto.Message) ([]byte, error) {
	return proto.MarshalOptions{Deterministic: true}.Marshal(message)
}

func executePost(endpoint string, body []byte) ([]byte, error) {
	return executeRequest(http.MethodPost, endpoint, body, "")
}

func executeRequest(method, endpoint string, body []byte, token string) ([]byte, error) {
	request, err := http.NewRequest(method, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("create request: %w", err)
	}
	request.Header.Set("Content-Type", protobufContentType)
	request.Header.Set("Accept", protobufContentType)
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	client := &http.Client{Timeout: 20 * time.Second}
	response, err := client.Do(request)
	if err != nil {
		return nil, fmt.Errorf("request %s: %w", endpoint, err)
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(response.Body, 4<<20))
	if err != nil {
		return nil, fmt.Errorf("read response: %w", err)
	}
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, fmt.Errorf("request %s failed: status=%d body=%q", endpoint, response.StatusCode, string(raw))
	}
	mediaType, _, err := mime.ParseMediaType(response.Header.Get("Content-Type"))
	if err != nil || mediaType != protobufContentType {
		return nil, fmt.Errorf("request %s returned non-canonical content type %q", endpoint, response.Header.Get("Content-Type"))
	}
	return raw, nil
}

func normalizeOrigin(raw string) (string, error) {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.User != nil || parsed.Hostname() == "" {
		return "", fmt.Errorf("Station URL is invalid")
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return "", fmt.Errorf("Station URL scheme must be http or https")
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" || (parsed.Path != "" && parsed.Path != "/") {
		return "", fmt.Errorf("Station URL must be an origin")
	}
	return strings.TrimSuffix(parsed.String(), "/"), nil
}
