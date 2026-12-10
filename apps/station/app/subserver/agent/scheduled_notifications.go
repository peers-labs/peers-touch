package agent

import (
	"context"
	"time"

	"github.com/peers-labs/peers-touch/station/app/subserver/agent/infrastructure/persistence"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/application/ports"
	"github.com/peers-labs/peers-touch/station/app/subserver/conversation/domain/valueobject"
	"github.com/peers-labs/peers-touch/station/app/subserver/notification"
	notificationdomain "github.com/peers-labs/peers-touch/station/app/subserver/notification/domain"
)

func notifyScheduledResult(ctx context.Context, job *persistence.ScheduledJob, run *persistence.ScheduledJobRun) error {
	body := "Scheduled work completed. Open the conversation to read its result."
	if run.Status == "failed" {
		body = run.ErrorMessage
	}
	at := run.CreatedAt
	if run.FinishedAt != nil {
		at = *run.FinishedAt
	}
	return publishScheduledNotification(ctx, job, run, "result", body, at)
}

func notifyScheduledWake(ctx context.Context, job *persistence.ScheduledJob, run *persistence.ScheduledJobRun) error {
	body := "Scheduled work is due. Open the conversation to follow its progress."
	if run.PendingReason == "waiting_for_device" {
		body = "Scheduled work is waiting for its original device."
	}
	return publishScheduledNotification(ctx, job, run, "due", body, run.CreatedAt)
}

func publishScheduledNotification(ctx context.Context, job *persistence.ScheduledJob,
	run *persistence.ScheduledJobRun, phase, body string, at time.Time) error {
	n, err := notification.NewBridge().ProduceSystemOnce(ctx, notificationdomain.Notification{
		RecipientPTID: job.ActorPTID, Category: notificationdomain.CategoryTask, Type: 401,
		TargetType: "agent-conversation", TargetID: run.ConversationID,
		Title: job.Name, Body: body, GroupKey: "agent:" + job.AgentID,
		IdempotencyKey: "scheduled-run:" + run.ID + ":" + phase, CreatedAt: at,
		Metadata: map[string]string{"agent_id": job.AgentID, "turn_id": run.TurnID, "run_id": run.ID,
			"scheduled_phase": phase},
	})
	if err != nil || n == nil {
		return err
	}
	return conversation.NewProductionRealtimeAdapter().PublishServiceNotification(ctx, ports.ServiceNotificationWake{
		RecipientActor: valueobject.PTID(job.ActorPTID), NotificationID: n.ID,
		NotificationType: n.Type, Category: n.Category, GroupKey: n.GroupKey,
		CreatedAtUnixMs: n.CreatedAt.UnixMilli(),
	})
}
