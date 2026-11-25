package application

import (
	"context"
	"errors"
	"reflect"
	"testing"

	keyexchangedomain "github.com/peers-labs/peers-touch/station/app/subserver/key_exchange/domain"
	socialdomain "github.com/peers-labs/peers-touch/station/app/subserver/social/domain"
	"github.com/peers-labs/peers-touch/station/app/subserver/social/infrastructure"
	securecontentpb "github.com/peers-labs/peers-touch/station/frame/core/types/securecontent"
	actormodel "github.com/peers-labs/peers-touch/station/frame/touch/model"
	dbmodel "github.com/peers-labs/peers-touch/station/frame/touch/model/db"
	privatecontentpb "github.com/peers-labs/peers-touch/station/frame/touch/model/privatecontent"
	"google.golang.org/protobuf/proto"
)

func TestRemoteContentPreKeyValidationRunsBeforeSubmitTransactionAndClassifiesFailures(
	t *testing.T,
) {
	tests := []struct {
		name      string
		failure   error
		wantCode  socialdomain.PrivateContentErrorCode
		wantState string
	}{
		{
			name: "terminal stale material",
			failure: keyexchangedomain.NewError(
				keyexchangedomain.ErrorCodeStaleMaterial,
				"test.remote_validation",
				"claim",
				"is stale",
			),
			wantCode:  socialdomain.PrivateContentStalePlan,
			wantState: dbmodel.SocialPrivatePlanStateRejectedStale,
		},
		{
			name:      "retryable peer outage",
			failure:   errors.New("remote validation peer unavailable"),
			wantCode:  socialdomain.PrivateContentDependency,
			wantState: dbmodel.SocialPrivatePlanStatePrepared,
		},
	}
	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			fixture := newPrivateContentServiceFixture(t)
			fixture.audiences.snapshot.RecipientLocalities = nil
			fixture.service.recipients = &privateContentRemoteRecipientDirectory{
				delegate: privateContentTestRecipients{
					author: fixture.author.Endpoint,
				},
				localities: []socialdomain.RecipientLocality{{
					ActorPTID:         "ptid:bob",
					HomeStationPeerID: "station-remote",
					FederationID:      "federation-one",
				}},
			}
			prepared, err := fixture.service.PreparePrivateMoment(
				context.Background(),
				fixture.author,
				privateMomentPrepareRequest(
					"prepare-remote-validation-"+testCase.name,
					"content-remote-validation-"+testCase.name,
				),
			)
			if err != nil {
				t.Fatal(err)
			}
			transactionStarted := false
			fixture.service.store = &remoteValidationBoundaryStore{
				PrivateContentStore: fixture.store,
				started:             &transactionStarted,
			}
			fixture.keyExchange.remoteValidationError = testCase.failure
			fixture.keyExchange.submitTransactionStarted = &transactionStarted

			_, err = fixture.service.SubmitPrivateMoment(
				context.Background(),
				fixture.author.Endpoint,
				privateTextSubmitRequest(
					t,
					prepared.GetPlan(),
					fixture.author.Endpoint,
					fixture.authorPrivateKey,
					"submit-remote-validation-"+testCase.name,
					"remote validation ciphertext",
				),
			)
			if !socialdomain.IsPrivateContentCode(err, testCase.wantCode) {
				t.Fatalf("submit error = %v, want %s", err, testCase.wantCode)
			}
			if fixture.keyExchange.remoteValidationCalls != 1 {
				t.Fatalf(
					"remote validation calls = %d, want 1",
					fixture.keyExchange.remoteValidationCalls,
				)
			}
			if fixture.keyExchange.remoteValidationObservedSubmitTransaction {
				t.Fatal("remote validation ran after ExecuteSubmit started")
			}
			persisted, err := fixture.store.LoadSubmitPreparation(
				context.Background(),
				prepared.GetPlan().GetPlanId(),
				fixture.author.Endpoint.GetActor().GetPtid(),
			)
			if err != nil {
				t.Fatal(err)
			}
			if persisted.Plan.State != testCase.wantState {
				t.Fatalf(
					"plan state = %s, want %s",
					persisted.Plan.State,
					testCase.wantState,
				)
			}
			assertPrivateContentCount(
				t,
				fixture.database,
				&dbmodel.SocialPrivateContentPost{},
				0,
			)
			assertPrivateContentCount(
				t,
				fixture.database,
				&dbmodel.SocialPrivateCommandReceipt{},
				0,
			)
		})
	}
}

func TestRemoteRecipientAdmissionClaimsSingleRemoteFriendsAudience(
	t *testing.T,
) {
	fixture := newPrivateContentServiceFixture(t)
	fixture.audiences.snapshot.RecipientLocalities = nil
	recipients := &privateContentRemoteRecipientDirectory{
		delegate: privateContentTestRecipients{author: fixture.author.Endpoint},
		localities: []socialdomain.RecipientLocality{{
			ActorPTID:         "ptid:bob",
			HomeStationPeerID: "station-remote",
			FederationID:      "federation-one",
		}},
	}
	fixture.service.recipients = recipients

	prepared, err := fixture.service.PreparePrivateMoment(
		context.Background(),
		fixture.author,
		privateMomentPrepareRequest(
			"prepare-broad-remote-friends",
			"content-broad-remote-friends",
		),
	)
	if err != nil {
		t.Fatal(err)
	}
	if prepared.GetPlan() == nil ||
		prepared.GetPlan().GetResource().GetContentId() == "" {
		t.Fatalf("remote FRIENDS plan = %+v", prepared.GetPlan())
	}
	if recipients.preKeyTargetCalls != 1 ||
		fixture.keyExchange.claimCalls != 1 {
		t.Fatalf(
			"remote FRIENDS target/claim calls = %d/%d, want 1/1",
			recipients.preKeyTargetCalls,
			fixture.keyExchange.claimCalls,
		)
	}
	assertRemoteRecipientAdmissionHasNoBusinessRows(t, fixture)
}

func TestRemoteRecipientAdmissionAllowsPrivateMediaWithoutBusinessCommit(
	t *testing.T,
) {
	tests := []struct {
		name string
		kind privatecontentpb.PrivateMomentKind
	}{
		{
			name: "image",
			kind: privatecontentpb.
				PrivateMomentKind_PRIVATE_MOMENT_KIND_IMAGE,
		},
		{
			name: "video",
			kind: privatecontentpb.
				PrivateMomentKind_PRIVATE_MOMENT_KIND_VIDEO,
		},
	}
	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			fixture := newPrivateContentServiceFixture(t)
			fixture.audiences.snapshot.RecipientLocalities = nil
			recipients := &privateContentRemoteRecipientDirectory{
				delegate: privateContentTestRecipients{
					author: fixture.author.Endpoint,
				},
				localities: []socialdomain.RecipientLocality{{
					ActorPTID:         "ptid:bob",
					HomeStationPeerID: "station-remote",
					FederationID:      "federation-one",
				}},
			}
			fixture.service.recipients = recipients
			request := privateMomentPrepareRequest(
				"prepare-remote-"+testCase.name,
				"content-remote-"+testCase.name,
			)
			request.Kind = testCase.kind
			request.ObjectCount = 1

			prepared, err := fixture.service.PreparePrivateMoment(
				context.Background(),
				fixture.author,
				request,
			)
			if err != nil {
				t.Fatal(err)
			}
			if len(prepared.GetPlan().GetObjectIds()) != 1 {
				t.Fatalf(
					"remote %s object IDs = %v, want one",
					testCase.name,
					prepared.GetPlan().GetObjectIds(),
				)
			}
			if recipients.preKeyTargetCalls != 1 ||
				fixture.keyExchange.claimCalls != 1 {
				t.Fatalf(
					"remote %s target/claim calls = %d/%d, want 1/1",
					testCase.name,
					recipients.preKeyTargetCalls,
					fixture.keyExchange.claimCalls,
				)
			}
			assertRemoteRecipientAdmissionHasNoBusinessRows(t, fixture)
		})
	}
}

func TestFederatedAuthorClaimLocalitiesIncludesRemoteCommentAuthor(
	t *testing.T,
) {
	author := socialdomain.PrivateContentAuthor{
		Endpoint: &actormodel.ActorDeviceRef{
			Actor: &actormodel.ActorRef{
				Ptid: "ptid:bob",
				Kind: actormodel.ActorKind_ACTOR_KIND_PERSON,
			},
			DeviceId: "bob-device",
		},
		HomeStationPeerID: "station-remote",
	}
	localities, err := federatedAuthorClaimLocalities(
		"test.remote_comment_author",
		"station-local",
		author,
		"federation-one",
		[]socialdomain.RecipientLocality{{
			ActorPTID:         "ptid:alice",
			HomeStationPeerID: "station-local",
		}},
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(localities) != 2 ||
		localities[1].ActorPTID != "ptid:bob" ||
		localities[1].HomeStationPeerID != "station-remote" ||
		localities[1].FederationID != "federation-one" {
		t.Fatalf("remote author claim localities = %+v", localities)
	}
}

func TestFederatedAuthorClaimLocalitiesRejectsMissingFederation(
	t *testing.T,
) {
	_, err := federatedAuthorClaimLocalities(
		"test.remote_comment_author",
		"station-local",
		socialdomain.PrivateContentAuthor{
			Endpoint: &actormodel.ActorDeviceRef{
				Actor: &actormodel.ActorRef{
					Ptid: "ptid:bob",
					Kind: actormodel.ActorKind_ACTOR_KIND_PERSON,
				},
				DeviceId: "bob-device",
			},
			HomeStationPeerID: "station-remote",
		},
		"",
		nil,
	)
	if !socialdomain.IsPrivateContentCode(
		err,
		socialdomain.PrivateContentInvalidArgument,
	) {
		t.Fatalf("missing remote author Federation error = %v", err)
	}
}

type remoteValidationBoundaryStore struct {
	infrastructure.PrivateContentStore
	started *bool
}

func (s *remoteValidationBoundaryStore) ExecuteSubmit(
	ctx context.Context,
	command infrastructure.SubmitCommand,
	mutation infrastructure.SubmitMutation,
) (infrastructure.SubmitResult, error) {
	*s.started = true
	return s.PrivateContentStore.ExecuteSubmit(ctx, command, mutation)
}

func TestRemoteRecipientAdmissionClaimsSelectedFriendPreKeysWithoutBusinessCommit(
	t *testing.T,
) {
	fixture := newPrivateContentServiceFixture(t)
	fixture.audiences.snapshot.Audience = &actormodel.Audience{
		Kind:       actormodel.Audience_CUSTOM_ALLOW,
		ActorPtids: []string{"ptid:bob"},
	}
	fixture.audiences.snapshot.RecipientLocalities = nil
	recipients := &privateContentRemoteRecipientDirectory{
		delegate: privateContentTestRecipients{author: fixture.author.Endpoint},
		localities: []socialdomain.RecipientLocality{{
			ActorPTID:         "ptid:bob",
			HomeStationPeerID: "station-remote",
			FederationID:      "federation-one",
		}},
	}
	fixture.service.recipients = recipients
	request := privateMomentPrepareRequest(
		"prepare-selected-remote-friend",
		"content-selected-remote-friend",
	)
	request.Audience = proto.Clone(
		fixture.audiences.snapshot.Audience,
	).(*actormodel.Audience)

	prepared, err := fixture.service.PreparePrivateMoment(
		context.Background(),
		fixture.author,
		request,
	)
	if err != nil {
		t.Fatal(err)
	}
	if prepared.GetPlan() == nil {
		t.Fatal("selected remote friend admission returned no encryption plan")
	}
	if recipients.preKeyTargetCalls != 1 ||
		fixture.keyExchange.claimCalls != 1 {
		t.Fatalf(
			"selected remote friend target/claim calls = %d/%d, want 1/1",
			recipients.preKeyTargetCalls,
			fixture.keyExchange.claimCalls,
		)
	}
	assertRemoteRecipientAdmissionHasNoBusinessRows(t, fixture)
}

func TestRemoteRecipientAdmissionUnavailablePreservesNoBusinessCommit(
	t *testing.T,
) {
	fixture := newPrivateContentServiceFixture(t)
	fixture.audiences.snapshot.Audience = &actormodel.Audience{
		Kind:       actormodel.Audience_CUSTOM_ALLOW,
		ActorPtids: []string{"ptid:bob"},
	}
	fixture.audiences.snapshot.RecipientLocalities = nil
	fixture.service.recipients = &privateContentRemoteRecipientDirectory{
		delegate: privateContentTestRecipients{author: fixture.author.Endpoint},
		localities: []socialdomain.RecipientLocality{{
			ActorPTID:         "ptid:bob",
			HomeStationPeerID: "station-remote",
			FederationID:      "federation-one",
		}},
	}
	fixture.keyExchange.claimError = keyexchangedomain.NewError(
		keyexchangedomain.ErrorCodePoolDepleted,
		"test.remote_content_prekey",
		"pool",
		"is depleted",
	)

	request := privateMomentPrepareRequest(
		"prepare-remote-unavailable",
		"content-remote-unavailable",
	)
	request.Audience = proto.Clone(
		fixture.audiences.snapshot.Audience,
	).(*actormodel.Audience)
	_, err := fixture.service.PreparePrivateMoment(
		context.Background(),
		fixture.author,
		request,
	)
	if !socialdomain.IsPrivateContentCode(
		err,
		socialdomain.PrivateContentRecipientKeyUnavailable,
	) {
		t.Fatalf("remote unavailable error = %v", err)
	}
	assertRemoteRecipientAdmissionHasNoBusinessRows(t, fixture)
}

func TestPrivateContentServiceRejectsRemoteRecipientsBeforePrepareSideEffects(
	t *testing.T,
) {
	tests := []struct {
		name               string
		audience           *actormodel.Audience
		group              socialdomain.GroupRecipientSnapshot
		resolvedLocality   []socialdomain.RecipientLocality
		blockRemote        bool
		configureFederated bool
		wantCode           socialdomain.PrivateContentErrorCode
		wantGroupCalls     int
		wantLocalityCalls  int
	}{
		{
			name: "GROUP uses Conversation locality projection",
			audience: &actormodel.Audience{
				Kind: actormodel.Audience_GROUP,
				Target: &actormodel.Audience_GroupConversationId{
					GroupConversationId: "group-remote-recipient",
				},
			},
			group: socialdomain.GroupRecipientSnapshot{
				FederationID:        "federation-one",
				ConversationID:      "group-remote-recipient",
				AuthorPTID:          "ptid:alice",
				MembershipEpoch:     7,
				AuthorityHeadSHA256: privateDigest("group-authority-head"),
				Members: []socialdomain.RecipientLocality{
					{
						ActorPTID:         "ptid:alice",
						HomeStationPeerID: "station-local",
					},
					{
						ActorPTID:         "ptid:bob",
						HomeStationPeerID: "station-remote",
					},
				},
			},
			blockRemote:        true,
			configureFederated: true,
			wantCode:           socialdomain.PrivateContentInvalidArgument,
			wantGroupCalls:     1,
		},
		{
			name: "CUSTOM_ALLOW uses Actor Identity locality projection",
			audience: &actormodel.Audience{
				Kind:       actormodel.Audience_CUSTOM_ALLOW,
				ActorPtids: []string{"ptid:bob"},
			},
			resolvedLocality: []socialdomain.RecipientLocality{
				{
					ActorPTID:         "ptid:bob",
					HomeStationPeerID: "station-remote",
				},
			},
			wantCode:          socialdomain.PrivateContentUnsupported,
			wantLocalityCalls: 1,
		},
	}

	for _, testCase := range tests {
		t.Run(testCase.name, func(t *testing.T) {
			fixture := newPrivateContentServiceFixture(t)
			audiences, err := infrastructure.NewGORMPrivateAudienceAuthority(
				fixture.database,
			)
			if err != nil {
				t.Fatal(err)
			}
			recipients := &privateContentRemoteRecipientDirectory{
				delegate: privateContentTestRecipients{
					author: fixture.author.Endpoint,
				},
				localities: testCase.resolvedLocality,
			}
			groups := &privateContentRemoteGroupReader{
				snapshot: testCase.group,
			}
			fixture.service.audiences = audiences
			fixture.service.recipients = recipients
			fixture.service.groups = groups
			if testCase.configureFederated {
				if err := fixture.service.ConfigureFederatedPrivateDelivery(
					"station-local",
					allowFederatedPrivateMembership{},
					privateContentFixtureEventPublisher(t, fixture),
				); err != nil {
					t.Fatal(err)
				}
			}
			if testCase.blockRemote {
				if err := fixture.database.Exec(
					"INSERT INTO social_directional_relationships "+
						"(actor_ptid, target_actor_ptid, actor_home_station_peer_id, "+
						"target_home_station_peer_id, blocked, revision, updated_at) "+
						"VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)",
					"ptid:alice",
					"ptid:bob",
					"station-local",
					"station-remote",
					true,
					1,
				).Error; err != nil {
					t.Fatal(err)
				}
			}

			request := privateMomentPrepareRequest(
				"prepare-remote-recipient",
				"content-remote-recipient",
			)
			request.Audience = proto.Clone(
				testCase.audience,
			).(*actormodel.Audience)
			_, err = fixture.service.PreparePrivateMoment(
				context.Background(),
				fixture.author,
				request,
			)
			if !socialdomain.IsPrivateContentCode(
				err,
				testCase.wantCode,
			) {
				t.Fatalf("PreparePrivateMoment() error = %v", err)
			}
			if groups.prepareCalls != testCase.wantGroupCalls {
				t.Fatalf(
					"Conversation PrepareSnapshot calls = %d, want %d",
					groups.prepareCalls,
					testCase.wantGroupCalls,
				)
			}
			if recipients.localityCalls != testCase.wantLocalityCalls {
				t.Fatalf(
					"Actor Identity locality calls = %d, want %d",
					recipients.localityCalls,
					testCase.wantLocalityCalls,
				)
			}
			if recipients.preKeyTargetCalls != 0 {
				t.Fatalf(
					"Content PreKey target resolution calls = %d, want 0",
					recipients.preKeyTargetCalls,
				)
			}
			if fixture.keyExchange.claimCalls != 0 {
				t.Fatalf(
					"Content PreKey claim calls = %d, want 0",
					fixture.keyExchange.claimCalls,
				)
			}
			assertPrivateContentRemotePrepareLeftNoRows(t, fixture)
		})
	}
}

func TestPrivateContentServiceSubmitFenceRejectsStaleFederationID(t *testing.T) {
	fixture := newPrivateContentServiceFixture(t)
	audiences, err := infrastructure.NewGORMPrivateAudienceAuthority(
		fixture.database,
	)
	if err != nil {
		t.Fatal(err)
	}
	preparedGroup := socialdomain.GroupRecipientSnapshot{
		FederationID:        "federation-prepared-snapshot",
		ConversationID:      "group-prepared-snapshot",
		AuthorPTID:          "ptid:alice",
		MembershipEpoch:     7,
		AuthorityHeadSHA256: privateDigest("group-authority-head-7"),
		Members: []socialdomain.RecipientLocality{
			{
				ActorPTID:         "ptid:alice",
				HomeStationPeerID: "station-local",
			},
			{
				ActorPTID:         "ptid:bob",
				HomeStationPeerID: "station-local",
			},
		},
	}
	groups := &privateContentFencedGroupReader{
		prepared: preparedGroup,
		current:  preparedGroup,
	}
	fixture.service.audiences = audiences
	fixture.service.groups = groups

	request := privateMomentPrepareRequest(
		"prepare-group-snapshot",
		"content-group-snapshot",
	)
	request.Audience = &actormodel.Audience{
		Kind: actormodel.Audience_GROUP,
		Target: &actormodel.Audience_GroupConversationId{
			GroupConversationId: preparedGroup.ConversationID,
		},
	}
	prepared, err := fixture.service.PreparePrivateMoment(
		context.Background(),
		fixture.author,
		request,
	)
	if err != nil {
		t.Fatal(err)
	}

	persisted, err := fixture.store.LoadSubmitPreparation(
		context.Background(),
		prepared.GetPlan().GetPlanId(),
		fixture.author.Endpoint.GetActor().GetPtid(),
	)
	if err != nil {
		t.Fatal(err)
	}
	persistedGroup, err := socialdomain.ParseCanonicalGroupRecipientSnapshot(
		persisted.Binding.GroupRecipientSnapshotBytes,
	)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(persistedGroup, preparedGroup) {
		t.Fatalf(
			"persisted Group snapshot = %+v, want %+v",
			persistedGroup,
			preparedGroup,
		)
	}

	groups.current.FederationID = "federation-other"
	submit := privateTextSubmitRequest(
		t,
		prepared.GetPlan(),
		fixture.author.Endpoint,
		fixture.authorPrivateKey,
		"submit-group-snapshot",
		"group ciphertext",
	)
	_, err = fixture.service.SubmitPrivateMoment(
		context.Background(),
		fixture.author.Endpoint,
		submit,
	)
	if !socialdomain.IsPrivateContentCode(
		err,
		socialdomain.PrivateContentStalePlan,
	) {
		t.Fatalf("stale Group submit error = %v", err)
	}
	if groups.prepareCalls != 1 {
		t.Fatalf(
			"Conversation PrepareSnapshot calls = %d, want prepare only",
			groups.prepareCalls,
		)
	}
	if groups.fenceCalls != 1 ||
		groups.commitCalls != 0 ||
		!reflect.DeepEqual(groups.expected, preparedGroup) {
		t.Fatalf(
			"submit fence = calls %d commit calls %d expected %+v",
			groups.fenceCalls,
			groups.commitCalls,
			groups.expected,
		)
	}
	afterReject, err := fixture.store.LoadSubmitPreparation(
		context.Background(),
		prepared.GetPlan().GetPlanId(),
		fixture.author.Endpoint.GetActor().GetPtid(),
	)
	if err != nil {
		t.Fatal(err)
	}
	if afterReject.Plan.State != persisted.Plan.State {
		t.Fatalf(
			"plan state after stale Federation ID = %s, want %s",
			afterReject.Plan.State,
			persisted.Plan.State,
		)
	}
	assertPrivateContentCount(
		t,
		fixture.database,
		&dbmodel.SocialPrivateContentPost{},
		0,
	)
	assertPrivateContentCount(
		t,
		fixture.database,
		&dbmodel.SocialPrivateCommandReceipt{},
		0,
	)
}

type privateContentRemoteRecipientDirectory struct {
	delegate          privateContentTestRecipients
	localities        []socialdomain.RecipientLocality
	localityCalls     int
	preKeyTargetCalls int
}

func (r *privateContentRemoteRecipientDirectory) ResolveRecipientLocalities(
	context.Context,
	string,
	string,
	[]string,
) ([]socialdomain.RecipientLocality, error) {
	r.localityCalls++

	return append([]socialdomain.RecipientLocality(nil), r.localities...), nil
}

func (r *privateContentRemoteRecipientDirectory) ResolveContentPreKeyTargets(
	ctx context.Context,
	author *actormodel.ActorDeviceRef,
	recipients []string,
) ([]*securecontentpb.ContentPreKeyClaimTarget, error) {
	r.preKeyTargetCalls++

	return r.delegate.ResolveContentPreKeyTargets(ctx, author, recipients)
}

func (r *privateContentRemoteRecipientDirectory) ValidateActiveEndpoint(
	ctx context.Context,
	endpoint *actormodel.ActorDeviceRef,
) error {
	return r.delegate.ValidateActiveEndpoint(ctx, endpoint)
}

type privateContentRemoteGroupReader struct {
	snapshot     socialdomain.GroupRecipientSnapshot
	prepareCalls int
}

func (r *privateContentRemoteGroupReader) PrepareSnapshot(
	context.Context,
	string,
	string,
) (socialdomain.GroupRecipientSnapshot, error) {
	r.prepareCalls++
	snapshot := r.snapshot
	snapshot.AuthorityHeadSHA256 = append(
		[]byte(nil),
		r.snapshot.AuthorityHeadSHA256...,
	)
	snapshot.Members = append(
		[]socialdomain.RecipientLocality(nil),
		r.snapshot.Members...,
	)

	return snapshot, nil
}

func (*privateContentRemoteGroupReader) WithSubmitFence(
	context.Context,
	socialdomain.GroupRecipientSnapshot,
	func(socialdomain.GroupRecipientSnapshot) error,
) error {
	return nil
}

func assertPrivateContentRemotePrepareLeftNoRows(
	t *testing.T,
	fixture *privateContentServiceFixture,
) {
	t.Helper()
	models := []any{
		&dbmodel.SocialPrivateContentPlan{},
		&dbmodel.SocialPrivateContentPlanSlot{},
		&dbmodel.SocialPrivateAudienceSnapshot{},
		&dbmodel.SocialPrivateRecipientGrant{},
		&dbmodel.SocialPrivateContentPost{},
		&dbmodel.SocialPrivateContentEnvelope{},
		&dbmodel.SocialPrivateCommandReceipt{},
	}
	for _, model := range models {
		assertPrivateContentCount(t, fixture.database, model, 0)
	}
}

func assertRemoteRecipientAdmissionHasNoBusinessRows(
	t *testing.T,
	fixture *privateContentServiceFixture,
) {
	t.Helper()
	models := []any{
		&dbmodel.SocialPrivateAudienceSnapshot{},
		&dbmodel.SocialPrivateRecipientGrant{},
		&dbmodel.SocialPrivateContentPost{},
		&dbmodel.SocialPrivateContentEnvelope{},
		&dbmodel.SocialPrivateDeliveryIntent{},
		&dbmodel.SocialPrivateObjectAttachment{},
		&dbmodel.SocialPrivateObjectGrant{},
		&dbmodel.SocialPrivateCommandReceipt{},
	}
	for _, model := range models {
		assertPrivateContentCount(t, fixture.database, model, 0)
	}
}

var _ PrivateRecipientDirectory = (*privateContentRemoteRecipientDirectory)(nil)
var _ GroupRecipientSnapshotReader = (*privateContentRemoteGroupReader)(nil)

type privateContentFencedGroupReader struct {
	prepared     socialdomain.GroupRecipientSnapshot
	current      socialdomain.GroupRecipientSnapshot
	expected     socialdomain.GroupRecipientSnapshot
	prepareCalls int
	fenceCalls   int
	commitCalls  int
}

func (r *privateContentFencedGroupReader) PrepareSnapshot(
	context.Context,
	string,
	string,
) (socialdomain.GroupRecipientSnapshot, error) {
	r.prepareCalls++

	return clonePrivateContentGroupSnapshot(r.prepared), nil
}

func (r *privateContentFencedGroupReader) WithSubmitFence(
	_ context.Context,
	expected socialdomain.GroupRecipientSnapshot,
	commit func(socialdomain.GroupRecipientSnapshot) error,
) error {
	r.fenceCalls++
	r.expected = clonePrivateContentGroupSnapshot(expected)
	if !reflect.DeepEqual(expected, r.current) {
		return socialdomain.NewPrivateContentError(
			socialdomain.PrivateContentStalePlan,
			"test.group_snapshot.submit_fence",
			"expected_snapshot",
			"does not match current Group authority",
		)
	}

	r.commitCalls++
	return commit(clonePrivateContentGroupSnapshot(r.current))
}

func clonePrivateContentGroupSnapshot(
	snapshot socialdomain.GroupRecipientSnapshot,
) socialdomain.GroupRecipientSnapshot {
	snapshot.AuthorityHeadSHA256 = append(
		[]byte(nil),
		snapshot.AuthorityHeadSHA256...,
	)
	snapshot.Members = append(
		[]socialdomain.RecipientLocality(nil),
		snapshot.Members...,
	)

	return snapshot
}

var _ GroupRecipientSnapshotReader = (*privateContentFencedGroupReader)(nil)
