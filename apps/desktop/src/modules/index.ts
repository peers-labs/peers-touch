/**
 * Module registrations.
 * Import this file once (in main.tsx) to trigger all self-registrations.
 */
import { installWakeRecovery } from '../kernel/wakeRecovery';
import './model-service';
import './voice';
import './account';
import './skills';
import './mcp';
import './channels';
import './bots';
import './cron';
import './agentGrowth';
import './agent-hooks';
import './command-menu';
import './discover';
import './knowledge';
import './memory';
import './oss';
import './logs';

// Wake/lock self-healing (white-screen watchdog + idle PIN lock routing).
installWakeRecovery();
