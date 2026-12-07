package persistence

import (
	"fmt"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/model"
	"google.golang.org/protobuf/proto"
)

func MarshalExecutionSelection(selection *model.ExecutionSelection) ([]byte, error) {
	if selection == nil {
		return nil, nil
	}
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(selection)
	if err != nil {
		return nil, fmt.Errorf("marshal execution selection: %w", err)
	}
	return encoded, nil
}

func UnmarshalExecutionSelection(encoded []byte) (*model.ExecutionSelection, error) {
	if len(encoded) == 0 {
		return nil, nil
	}
	selection := &model.ExecutionSelection{}
	if err := proto.Unmarshal(encoded, selection); err != nil {
		return nil, fmt.Errorf("unmarshal execution selection: %w", err)
	}
	return selection, nil
}

func MarshalConversationRuntimeBinding(binding *model.ConversationRuntimeBinding) ([]byte, error) {
	if binding == nil {
		return nil, fmt.Errorf("conversation runtime binding is required")
	}
	if err := validateConversationNativeBindings(binding); err != nil {
		return nil, err
	}
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(binding)
	if err != nil {
		return nil, fmt.Errorf("marshal conversation runtime binding: %w", err)
	}
	return encoded, nil
}

func UnmarshalConversationRuntimeBinding(encoded []byte) (*model.ConversationRuntimeBinding, error) {
	if len(encoded) == 0 {
		return nil, nil
	}
	binding := &model.ConversationRuntimeBinding{}
	if err := proto.Unmarshal(encoded, binding); err != nil {
		return nil, fmt.Errorf("unmarshal conversation runtime binding: %w", err)
	}
	if err := validateConversationNativeBindings(binding); err != nil {
		return nil, err
	}
	return binding, nil
}

func validateConversationNativeBindings(binding *model.ConversationRuntimeBinding) error {
	keys := make(map[string]bool, len(binding.GetNativeBindings()))
	for _, slot := range binding.GetNativeBindings() {
		key := slot.GetBindingKey()
		snapshot := slot.GetRuntimeSnapshot()
		if len(key) != 64 || keys[key] || snapshot == nil ||
			snapshot.GetRuntimeKind() != model.RuntimeKind_RUNTIME_KIND_EXTERNAL_AGENT ||
			snapshot.GetExecutionSelection().GetKind() != model.ExecutionSelectionKind_EXECUTION_SELECTION_KIND_CLI ||
			snapshot.GetProviderRecordId() != snapshot.GetExecutionSelection().GetRecordId() ||
			snapshot.GetProviderConfigVersion() == "" || slot.GetSourceAttemptId() == "" ||
			slot.GetRuntimeHomeRef() == "" || snapshot.GetExternalSessionEpoch() == 0 {
			return fmt.Errorf("conversation native binding slot is incomplete or duplicated")
		}
		keys[key] = true
	}
	if key := binding.GetActiveNativeBindingKey(); key != "" && !keys[key] {
		return fmt.Errorf("conversation current native projection has no binding slot")
	}
	return nil
}

func MarshalRuntimeSnapshot(snapshot *model.RuntimeSnapshot) ([]byte, error) {
	if snapshot == nil {
		return nil, fmt.Errorf("runtime snapshot is required")
	}
	encoded, err := proto.MarshalOptions{Deterministic: true}.Marshal(snapshot)
	if err != nil {
		return nil, fmt.Errorf("marshal runtime snapshot: %w", err)
	}
	return encoded, nil
}

func UnmarshalRuntimeSnapshot(encoded []byte) (*model.RuntimeSnapshot, error) {
	if len(encoded) == 0 {
		return nil, nil
	}
	snapshot := &model.RuntimeSnapshot{}
	if err := proto.Unmarshal(encoded, snapshot); err != nil {
		return nil, fmt.Errorf("unmarshal runtime snapshot: %w", err)
	}
	return snapshot, nil
}
