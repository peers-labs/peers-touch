/**
 * Agent ordering for the picker and the Agents tree.
 *
 * The canonical, framework-agnostic implementation lives in the shared
 * composite package (`@peers-touch/ui-composite`) so the prototype and the
 * production Desktop rail cannot drift. This module re-exports it under the
 * prototype path used across the agent feature.
 */
export { rankAgents, touchAgentUsage } from '@peers-touch/ui-composite';
