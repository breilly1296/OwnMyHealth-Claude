/**
 * Wire contracts shared by the backend (validation + response typing) and
 * the frontend (`@contracts/*` alias, types via z.infer). See common.ts for
 * the rules. Three domains today — goals, biomarkers, insurance — the ones
 * whose hand-mirrored types had drifted (analysis F4).
 */

export * from './common.js';
export * from './healthGoals.js';
export * from './biomarkers.js';
export * from './insurance.js';
