/**
 * TasksDock — AI-employee task ledger dock.
 *
 * Thin adapter over the self-contained tasks/ module so Workbench keeps the
 * same dock registration pattern as File/Browser/Schedule. All state is
 * local + deterministic in the prototype.
 */
import { TaskLedger } from '../../tasks/TaskLedger';
import type { TaskLedgerController } from '../../tasks/useTaskLedger';
import '../../tasks/tasks.css';

export function TasksDock({ ledger }: { ledger: TaskLedgerController }) {
  return <TaskLedger ledger={ledger} />;
}
