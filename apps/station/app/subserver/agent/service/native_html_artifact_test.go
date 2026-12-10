package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/cli"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/service/externalruntime"
	ossservice "github.com/peers-labs/peers-touch/station/app/subserver/oss/service"
)

func capturedNativeHTML(t *testing.T, itemID, css string) *externalruntime.Activity {
	t.Helper()
	project := t.TempDir()
	for name, body := range map[string]string{"index.html": `<h1>Original</h1><link rel="stylesheet" href="theme.css">`, "theme.css": css} {
		if err := os.WriteFile(filepath.Join(project, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	params, _ := json.Marshal(map[string]any{"threadId": "original-session", "turnId": "native-turn",
		"item": map[string]any{"id": itemID, "type": "fileChange", "status": "completed",
			"changes": []any{map[string]any{"path": "index.html", "kind": map[string]string{"type": "add"}, "diff": "+actual HTML"}}}})
	event := &cli.NativeItemEvent{Method: "item/completed", Params: params}
	if err := cli.CaptureNativeItemOutputs(context.Background(), project, event); err != nil ||
		cli.ValidateNativeOutputSnapshots(context.Background(), event) != nil {
		t.Fatal("HTML fixture did not capture actual original dependencies", err)
	}
	return &externalruntime.Activity{ID: itemID, Kind: "file_change", Status: "completed",
		Title: "File change", NativeItem: event}
}

func TestNativeHTMLArtifactVersionsFreezeDependenciesEvenWhenEntryBytesAreUnchanged(t *testing.T) {
	f, turns, config, storage := nativeArtifactFixture(t)
	ctx := context.Background()
	versions := newLogicalArtifactSvc(f.db)
	versions.SetAttachmentReaderResolver(func() ossservice.AttachmentReader { return storage })
	var artifact *persistence.LogicalArtifact
	var previous *persistence.ArtifactVersion
	for index, css := range []string{"h1{color:red}", "h1{color:blue}", "h1{color:blue}"} {
		activity := capturedNativeHTML(t, fmt.Sprintf("html-%d", index), css)
		if err := turns.persistNativeArtifacts(ctx, config, activity); err != nil {
			t.Fatal(err)
		}
		id := nativeTurnArtifactID(config.AttemptID, activity.NativeItem.Outputs[0].Reference)
		source, err := turns.GetTurnArtifact(ctx, config.ActorID, id)
		if err != nil || source.GetResourceBundle().GetSha256() == "" {
			t.Fatal("native HTML lost its original resource bundle", err)
		}
		request := &model.ClaimArtifactVersionRequest{ConversationId: config.ConversationID,
			Origin:               model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT,
			SourceTurnArtifactId: id, ClientIdempotencyKey: fmt.Sprintf("html-claim-%d", index)}
		if artifact != nil {
			request.ArtifactId, request.ExpectedBaseVersionId = artifact.ID, previous.ID
		}
		claimed, version, err := versions.ClaimVersion(ctx, config.ActorID, request)
		if err != nil || version.ContentType != "text/html" {
			t.Fatal("HTML did not use the original immutable version owner", err)
		}
		if index == 1 && (version.ID == previous.ID || version.SHA256 != previous.SHA256 || version.Seq != 2) {
			t.Fatal("dependency-only edit did not create a new immutable version")
		}
		if index == 2 && version.ID != previous.ID {
			t.Fatal("identical entry and dependency bytes manufactured a new version")
		}
		artifact, previous = claimed, version
	}
	_, original, err := versions.GetVersionBody(ctx, config.ActorID, func() string {
		var row persistence.ArtifactVersion
		f.db.Where("artifact_id = ? AND seq = 1", artifact.ID).First(&row)
		return row.ID
	}())
	if err != nil || len(original.ResourceBodies) != 1 || !bytes.Equal(original.ResourceBodies[0].Body, []byte("h1{color:red}")) {
		t.Fatal("v2 dependency replaced the historical v1", err)
	}
	base, body, err := versions.GetVersionBody(ctx, config.ActorID, previous.ID)
	if err != nil || len(body.ResourceBodies) != 1 || string(body.ResourceBodies[0].Body) != "h1{color:blue}" {
		t.Fatal("current bundle did not retain actual dependency bytes", err)
	}
	_, edited, err := versions.ClaimVersion(ctx, config.ActorID, &model.ClaimArtifactVersionRequest{
		ConversationId: config.ConversationID, ArtifactId: artifact.ID, ExpectedBaseVersionId: base.ID,
		Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_HUMAN_EDIT,
		Body:   `<h1>Edited</h1><link rel="stylesheet" href="theme.css">`, ClientIdempotencyKey: "html-human-edit"})
	if err != nil || edited.ContentType != "text/html" {
		t.Fatal("human HTML edit lost its original dependency base", err)
	}
	for repeat := 0; repeat < 2; repeat++ {
		_, _, err = versions.ClaimVersion(ctx, config.ActorID, &model.ClaimArtifactVersionRequest{
			ConversationId: config.ConversationID, ArtifactId: artifact.ID, ExpectedBaseVersionId: base.ID,
			Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_HUMAN_EDIT,
			Body:   `<h1>Edited</h1><link rel="stylesheet" href="theme.css">`, ClientIdempotencyKey: "html-human-edit"})
		if err != nil {
			t.Fatal("exact HTML edit replay failed on the later current tip", err)
		}
	}
	_, _, err = versions.ClaimVersion(ctx, config.ActorID, &model.ClaimArtifactVersionRequest{
		ConversationId: config.ConversationID, ArtifactId: artifact.ID, ExpectedBaseVersionId: edited.ID,
		Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_HUMAN_EDIT, Body: `<img src="new.png">`})
	if err == nil {
		t.Fatal("human HTML edit silently read a mutable workspace dependency")
	}
	resource := body.ResourceBodies[0].Resource
	storage.files[resource.StationObjectRef] = []byte("changed bytes")
	if _, _, err := versions.GetVersionBody(ctx, config.ActorID, previous.ID); err == nil {
		t.Fatal("corrupted dependency remained readable with unchanged digest metadata")
	}
	if _, _, err := versions.GetVersionBody(ctx, "foreign-actor", previous.ID); err == nil {
		t.Fatal("foreign actor read an immutable HTML bundle")
	}
}

func TestNativeHTMLArtifactMissingDependencyRetainsOriginalPendingEvent(t *testing.T) {
	f, turns, config, storage := nativeArtifactFixture(t)
	activity := capturedNativeHTML(t, "html-pending", "h1{color:red}")
	activity.NativeItem.Outputs[0].Resources[0].Error = "native_output_dependency_unreadable"
	activity.NativeItem.Outputs[0].Resources[0].Body = nil
	activity.NativeItem.Outputs[0].Resources[0].Size = 0
	activity.NativeItem.Outputs[0].Resources[0].SHA256 = ""
	activity.NativeItem.Outputs[0].BundleError = "native_output_dependency_unavailable"
	if err := turns.persistNativeArtifacts(context.Background(), config, activity); err != nil {
		t.Fatal(err)
	}
	var count int64
	f.db.Model(&persistence.TurnArtifact{}).Count(&count)
	var row persistence.TurnEvent
	f.db.Where("turn_id = ? AND event_type = ?", config.TurnID, "external_activity").First(&row)
	var event TurnEvent
	var retained externalruntime.Activity
	if count != 0 || storage.saves != 0 || json.Unmarshal([]byte(row.Payload), &event) != nil ||
		event.Error != "native_output_capture_pending" || json.Unmarshal([]byte(event.Result), &retained) != nil ||
		retained.NativeItem.Outputs[0].BundleError == "" || len(retained.NativeItem.Outputs[0].Body) != 0 {
		t.Fatal("missing HTML dependency produced a complete empty artifact or lost original retry metadata")
	}
}

func TestNativeHTMLArtifactDependencyUploadFailureAndOriginalRetry(t *testing.T) {
	f, turns, config, storage := nativeArtifactFixture(t)
	activity := capturedNativeHTML(t, "html-storage-pending", "h1{color:red}")
	storage.failAt = 2 // Entry succeeds, its original dependency does not.
	ctx := context.Background()
	if err := turns.persistNativeArtifacts(ctx, config, activity); err != nil {
		t.Fatal(err)
	}
	var count int64
	f.db.Model(&persistence.TurnArtifact{}).Count(&count)
	var original persistence.TurnEvent
	f.db.Where("turn_id = ? AND event_type = ?", config.TurnID, "external_activity").First(&original)
	var pending TurnEvent
	if count != 0 || json.Unmarshal([]byte(original.Payload), &pending) != nil || pending.Error != "native_output_store_pending" {
		t.Fatal("partial dependency upload became a completed HTML artifact")
	}
	storage.failAt = 0
	if err := turns.persistNativeArtifacts(ctx, config, activity); err != nil {
		t.Fatal("original captured bytes could not retry through their existing owner", err)
	}
	id := nativeTurnArtifactID(config.AttemptID, activity.NativeItem.Outputs[0].Reference)
	artifact, err := turns.GetTurnArtifact(ctx, config.ActorID, id)
	if err != nil || len(artifact.GetResourceBundle().GetResources()) != 1 {
		t.Fatal("dependency retry lost the original complete bundle", err)
	}
	var retained persistence.TurnEvent
	f.db.Where("id = ?", original.ID).First(&retained)
	if retained.Payload != original.Payload {
		t.Fatal("retry overwrote the original pending observation")
	}
	resource := activity.NativeItem.Outputs[0].Resources[0]
	resource.Body = []byte("h1{color:blue}")
	resource.Size, resource.SHA256 = uint64(len(resource.Body)), hashBytes(resource.Body)
	if err := turns.persistNativeArtifacts(ctx, config, activity); err == nil {
		t.Fatal("native replay changed already-captured dependency bytes")
	}
}

func TestNativeHTMLArtifactHistoricalReadRefusesDeletedTopicAndChangedAgent(t *testing.T) {
	for _, change := range []map[string]any{{"status": "deleted"}, {"agent_id": "different-agent"}} {
		t.Run(fmt.Sprint(change), func(t *testing.T) {
			f, turns, config, storage := nativeArtifactFixture(t)
			ctx := context.Background()
			activity := capturedNativeHTML(t, "html-custody", "h1{color:red}")
			if err := turns.persistNativeArtifacts(ctx, config, activity); err != nil {
				t.Fatal(err)
			}
			versions := newLogicalArtifactSvc(f.db)
			versions.SetAttachmentReaderResolver(func() ossservice.AttachmentReader { return storage })
			_, version, err := versions.ClaimVersion(ctx, config.ActorID, &model.ClaimArtifactVersionRequest{
				ConversationId: config.ConversationID, SourceTurnArtifactId: nativeTurnArtifactID(config.AttemptID, activity.NativeItem.Outputs[0].Reference),
				Origin: model.ArtifactVersionOrigin_ARTIFACT_VERSION_ORIGIN_AGENT_OUTPUT, ClientIdempotencyKey: "html-custody"})
			if err != nil {
				t.Fatal(err)
			}
			f.db.Model(&persistence.Conversation{}).Where("id = ?", config.ConversationID).Updates(change)
			if _, _, err := versions.GetVersionBody(ctx, config.ActorID, version.ID); err == nil {
				t.Fatal("historical HTML read ignored current Topic or Agent custody")
			}
		})
	}
}

func TestNativeHTMLArtifactRefusesMissingOriginalDependencyMetadata(t *testing.T) {
	f, turns, config, _ := nativeArtifactFixture(t)
	ctx := context.Background()
	activity := capturedNativeHTML(t, "html-source-corruption", "h1{color:red}")
	if err := turns.persistNativeArtifacts(ctx, config, activity); err != nil {
		t.Fatal(err)
	}
	id := nativeTurnArtifactID(config.AttemptID, activity.NativeItem.Outputs[0].Reference)
	artifact, err := turns.GetTurnArtifact(ctx, config.ActorID, id)
	if err != nil {
		t.Fatal(err)
	}
	var row persistence.TurnEvent
	if err := f.db.Where("turn_id = ? AND event_seq = ?", config.TurnID,
		artifact.NativeSource.OriginalEventSeq).First(&row).Error; err != nil {
		t.Fatal(err)
	}
	var event TurnEvent
	var retained externalruntime.Activity
	if json.Unmarshal([]byte(row.Payload), &event) != nil || json.Unmarshal([]byte(event.Result), &retained) != nil {
		t.Fatal("original capture fixture is invalid")
	}
	retained.NativeItem.Outputs[0].Resources[0] = nil
	body, _ := json.Marshal(retained)
	event.Result = string(body)
	payload, _ := json.Marshal(event)
	if err := f.db.Model(&row).Update("payload", string(payload)).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := turns.GetTurnArtifact(ctx, config.ActorID, id); err == nil {
		t.Fatal("missing original dependency metadata supplied a valid native source")
	}
}
