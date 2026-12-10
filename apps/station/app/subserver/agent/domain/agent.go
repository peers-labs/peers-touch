package domain

import "time"

type AgentVisibility string

const (
	AgentVisibilityPrivate   AgentVisibility = "private"
	AgentVisibilityWorkspace AgentVisibility = "workspace"
)

type ThinkingMode string

const (
	ThinkingModeAuto     ThinkingMode = "auto"
	ThinkingModeEnabled  ThinkingMode = "enabled"
	ThinkingModeDisabled ThinkingMode = "disabled"
)

type Agent struct {
	AgentID           string
	Name              string
	Title             string
	Description       string
	ProviderID        string
	ModelName         string
	Effort            string
	ThinkingMode      ThinkingMode
	Visibility        AgentVisibility
	OwnerActorPTID    string
	IdentityPrompt    string
	AgentConfigPrompt string
	BuiltinKey        string
	CoreRevision      uint64
	ConfigJSON        string
	Version           int64
	CreatedAt         time.Time
	UpdatedAt         time.Time
}

type AgentListOptions struct {
	ActorPTID  string
	Visibility AgentVisibility
	Page       int
	PageSize   int
}

type AgentUpsertOptions struct {
	ActorPTID         string
	AgentID           string
	Name              string
	Title             string
	Description       string
	ProviderID        string
	ModelName         string
	Effort            string
	ThinkingMode      ThinkingMode
	Visibility        AgentVisibility
	IdentityPrompt    string
	AgentConfigPrompt string
	ConfigJSON        string
	Version           int64
}
