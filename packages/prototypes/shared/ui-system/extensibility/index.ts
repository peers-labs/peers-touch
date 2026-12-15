/**
 * UEA frontend Extension Point kernel (shared, framework-agnostic core).
 *
 * Desktop/Mobile own their React bindings and composition roots; this package
 * provides the registry, contribution model, B0 loader and B1 applet mapping.
 */

export * from './types';
export * from './generated-contract';
export * from './extension-registry';
export * from './b0-loader';
export * from './applet-capabilities';
export * from './applet-manifest';
export * from './applet-loader';
export * from './admin-scope';
export * from './dashboard-model';
export * from './dashboard-gateway';
export * from './dashboard-labels';
export * from './dashboard-controller';
export * from './DashboardAdminPage';
