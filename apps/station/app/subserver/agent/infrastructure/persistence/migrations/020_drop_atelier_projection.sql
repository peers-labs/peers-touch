-- +migrate Up

-- Deprecated legacy Atelier projection tables (2026-12-21). The Atelier
-- standalone applet and its projection/role/policy contract were removed
-- end-to-end; no production code reads or writes these tables anymore and
-- GORM AutoMigrate no longer registers their models. The original 013/014
-- migrations are retained as immutable history; this forward migration
-- removes the now-unused schema from deployed databases.

DROP TABLE IF EXISTS agent_atelier_defects;
DROP TABLE IF EXISTS agent_atelier_policy_rules;
DROP TABLE IF EXISTS agent_atelier_policies;
DROP TABLE IF EXISTS agent_atelier_task_graph_edges;
DROP TABLE IF EXISTS agent_atelier_task_graph_nodes;
DROP TABLE IF EXISTS agent_atelier_milestones;
