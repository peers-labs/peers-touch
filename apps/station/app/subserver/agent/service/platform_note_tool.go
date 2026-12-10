package service

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	notepb "github.com/peers-labs/peers-touch/apps/applets/note/service/model"
	"github.com/peers-labs/peers-touch/station/app/subserver/agent/domain"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"
)

type NoteOwner interface {
	Get(context.Context, string, *notepb.GetNoteRequest) (*notepb.GetNoteResponse, error)
	List(context.Context, string, *notepb.ListNotesRequest) (*notepb.ListNotesResponse, error)
	Search(context.Context, string, *notepb.SearchNotesRequest) (*notepb.SearchNotesResponse, error)
	Create(context.Context, string, *notepb.CreateNoteRequest) (*notepb.CreateNoteResponse, error)
	Update(context.Context, string, *notepb.UpdateNoteRequest) (*notepb.UpdateNoteResponse, error)
	Delete(context.Context, string, *notepb.DeleteNoteRequest) (*notepb.DeleteNoteResponse, error)
	Restore(context.Context, string, *notepb.RestoreNoteRequest) (*notepb.RestoreNoteResponse, error)
}

func (r *ToolRegistryService) RegisterNoteTools(db *gorm.DB, resolve func() NoteOwner) {
	for _, name := range []string{"applet_note_get", "applet_note_list", "applet_note_search",
		"applet_note_create", "applet_note_update", "applet_note_delete", "applet_note_restore"} {
		r.Register(&domain.ToolDefinition{
			Name: name, Description: builtinDescription(name), JSONSchema: builtinSchema(name),
			Handler: func(ctx context.Context, meta *domain.ToolCallMeta, raw json.RawMessage) (*domain.ToolResult, error) {
				request, mutation, err := decodeNoteTool(meta, name, raw)
				if err != nil {
					return nil, err
				}
				if resolve == nil {
					return nil, invalidToolState("original Note applet service is unavailable")
				}
				owner := resolve()
				if owner == nil {
					return nil, invalidToolState("original Note applet service is unavailable")
				}
				effect := func(ctx context.Context, key string) (*domain.ToolResult, error) {
					response, err := callNoteOwner(ctx, owner, meta.ActorID, key, request)
					if err != nil {
						return nil, err
					}
					return originalNoteToolResult(meta.ActorID, request, response)
				}
				if mutation {
					return executeOriginalPlatformTool(ctx, db, meta, name, raw, effect)
				}
				ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
				defer cancel()
				return effect(ctx, "")
			},
		})
	}
}

func decodeNoteTool(meta *domain.ToolCallMeta, name string, raw json.RawMessage) (proto.Message, bool, error) {
	var fields map[string]json.RawMessage
	if len(raw) > 128<<10 {
		return nil, false, invalidAgentTool("Note arguments exceed the bound")
	}
	if err := decodeAgentTool(meta, raw, &fields); err != nil {
		return nil, false, err
	}
	var schema struct {
		Properties map[string]json.RawMessage `json:"properties"`
		Required   []string                   `json:"required"`
	}
	if err := json.Unmarshal(builtinSchema(name), &schema); err != nil || fields == nil {
		return nil, false, invalidAgentTool("Note arguments must be an object")
	}
	for field, value := range fields {
		if _, ok := schema.Properties[field]; !ok || strings.TrimSpace(string(value)) == "null" {
			return nil, false, invalidAgentTool("Note arguments contain an unsupported or null field")
		}
	}
	for _, field := range schema.Required {
		if _, ok := fields[field]; !ok {
			return nil, false, invalidAgentTool("Note arguments are missing " + field)
		}
	}
	var request proto.Message
	mutation := false
	switch name {
	case "applet_note_get":
		request = &notepb.GetNoteRequest{}
	case "applet_note_list":
		request = &notepb.ListNotesRequest{}
	case "applet_note_search":
		request = &notepb.SearchNotesRequest{}
	case "applet_note_create":
		request, mutation = &notepb.CreateNoteRequest{}, true
	case "applet_note_update":
		request, mutation = &notepb.UpdateNoteRequest{}, true
	case "applet_note_delete":
		request, mutation = &notepb.DeleteNoteRequest{}, true
	case "applet_note_restore":
		request, mutation = &notepb.RestoreNoteRequest{}, true
	default:
		return nil, false, invalidAgentTool("unknown Note operation")
	}
	if err := protojson.Unmarshal(raw, request); err != nil {
		return nil, false, invalidAgentTool("Note arguments do not match the original request")
	}
	for field, value := range fields {
		switch field {
		case "note_id", "page_token", "query", "title", "content":
			var text string
			if json.Unmarshal(value, &text) != nil || !validNoteText(field, text) {
				return nil, false, invalidAgentTool("invalid Note " + field)
			}
		case "observed_revision":
			var revision uint64
			if json.Unmarshal(value, &revision) != nil || revision == 0 || revision > 9007199254740991 {
				return nil, false, invalidAgentTool("exact positive Note revision is required")
			}
		case "page_size":
			var size int32
			if json.Unmarshal(value, &size) != nil || size < 1 || size > 3 {
				return nil, false, invalidAgentTool("Note page size must be between 1 and 3")
			}
		}
	}
	if request, ok := request.(*notepb.UpdateNoteRequest); ok && request.Title == nil && request.Content == nil {
		return nil, false, invalidAgentTool("Note update needs a title or content field")
	}
	return request, mutation, nil
}

func validNoteText(field, text string) bool {
	switch field {
	case "note_id":
		return len(text) > 0 && len(text) <= 64 && strings.TrimSpace(text) == text &&
			!strings.ContainsAny(text, "/\\\x00\r\n")
	case "page_token":
		return len(text) <= 20 && strings.Trim(text, "0123456789") == ""
	case "query":
		return strings.TrimSpace(text) != "" && len(text) <= 512
	case "title":
		return len(text) <= 512
	case "content":
		return len(text) <= 64<<10
	}
	return false
}

func callNoteOwner(ctx context.Context, owner NoteOwner, actorPTID, key string, request proto.Message) (proto.Message, error) {
	switch request := request.(type) {
	case *notepb.GetNoteRequest:
		return owner.Get(ctx, actorPTID, request)
	case *notepb.ListNotesRequest:
		if request.PageSize == 0 {
			request.PageSize = 3
		}
		return owner.List(ctx, actorPTID, request)
	case *notepb.SearchNotesRequest:
		if request.PageSize == 0 {
			request.PageSize = 3
		}
		return owner.Search(ctx, actorPTID, request)
	case *notepb.CreateNoteRequest:
		request.IdempotencyKey = key
		return owner.Create(ctx, actorPTID, request)
	case *notepb.UpdateNoteRequest:
		request.IdempotencyKey = key
		return owner.Update(ctx, actorPTID, request)
	case *notepb.DeleteNoteRequest:
		request.IdempotencyKey = key
		return owner.Delete(ctx, actorPTID, request)
	case *notepb.RestoreNoteRequest:
		request.IdempotencyKey = key
		return owner.Restore(ctx, actorPTID, request)
	}
	return nil, invalidAgentTool("unknown original Note request")
}

func originalNoteToolResult(actorPTID string, request, response proto.Message) (*domain.ToolResult, error) {
	if response == nil || !response.ProtoReflect().IsValid() {
		return nil, invalidToolState("original Note readback is missing")
	}
	var notes []*notepb.Note
	var expectedID string
	switch request := request.(type) {
	case *notepb.GetNoteRequest:
		expectedID = request.NoteId
	case *notepb.UpdateNoteRequest:
		expectedID = request.NoteId
	case *notepb.DeleteNoteRequest:
		expectedID = request.NoteId
	case *notepb.RestoreNoteRequest:
		expectedID = request.NoteId
	}
	switch response := response.(type) {
	case *notepb.GetNoteResponse:
		notes = []*notepb.Note{response.GetItem()}
	case *notepb.ListNotesResponse:
		notes = response.GetItems()
	case *notepb.SearchNotesResponse:
		notes = response.GetItems()
	case *notepb.CreateNoteResponse:
		notes = []*notepb.Note{response.GetItem()}
	case *notepb.UpdateNoteResponse:
		notes = []*notepb.Note{response.GetItem()}
	case *notepb.DeleteNoteResponse:
		if !response.GetDeleted() {
			return nil, invalidToolState("original Note deletion is unconfirmed")
		}
		notes = []*notepb.Note{response.GetItem()}
	case *notepb.RestoreNoteResponse:
		notes = []*notepb.Note{response.GetItem()}
	default:
		return nil, invalidToolState("original Note readback is invalid")
	}
	if len(notes) > 3 {
		return nil, invalidToolState("original Note page exceeds the bound")
	}
	switch response := response.(type) {
	case *notepb.ListNotesResponse:
		if !validNoteText("page_token", response.NextPageToken) {
			return nil, invalidToolState("original Note cursor is invalid")
		}
	case *notepb.SearchNotesResponse:
		if !validNoteText("page_token", response.NextPageToken) {
			return nil, invalidToolState("original Note cursor is invalid")
		}
	}
	for _, note := range notes {
		if note == nil || note.OwnerPtid != actorPTID || note.Revision == 0 || !validNoteText("note_id", note.NoteId) ||
			(expectedID != "" && note.NoteId != expectedID) {
			return nil, invalidToolState("original Note identity or version is invalid")
		}
		switch request := request.(type) {
		case *notepb.GetNoteRequest:
			if !request.IncludeDeleted && note.DeletedAt != nil {
				return nil, invalidToolState("original Note read returned a deleted object")
			}
		case *notepb.ListNotesRequest:
			if !request.IncludeDeleted && note.DeletedAt != nil {
				return nil, invalidToolState("original Note list returned a deleted object")
			}
		case *notepb.SearchNotesRequest:
			if note.DeletedAt != nil {
				return nil, invalidToolState("original Note search returned a deleted object")
			}
		case *notepb.CreateNoteRequest:
			if note.Revision != 1 || note.DeletedAt != nil {
				return nil, invalidToolState("original Note create result is invalid")
			}
		case *notepb.UpdateNoteRequest:
			if note.Revision != request.GetObservedRevision()+1 || note.DeletedAt != nil {
				return nil, invalidToolState("original Note update version is invalid")
			}
		case *notepb.DeleteNoteRequest:
			if note.Revision != request.GetObservedRevision()+1 || note.DeletedAt == nil {
				return nil, invalidToolState("original Note delete version is invalid")
			}
		case *notepb.RestoreNoteRequest:
			if (note.Revision != request.GetObservedRevision()+1 && note.Revision != request.GetObservedRevision()) ||
				note.DeletedAt != nil {
				return nil, invalidToolState("original Note restore version is invalid")
			}
		}
	}
	result, err := agentToolResult(response)
	if err != nil || len(result.Content) > maxManagementToolResultBytes {
		return nil, invalidToolState("original Note result exceeds the bound")
	}
	return result, nil
}
