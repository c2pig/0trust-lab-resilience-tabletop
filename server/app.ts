import {
  createBaseLabApp,
  verifyRouterSecret,
  type BaseCloudRunEnv,
  type StateStore
} from '@c2pig/lab-runtime';
import {
  onRequestPost as probeDeletePost,
  type ResilienceProbeEnv
} from './routes/probe-delete';

export { verifyRouterSecret };

export interface CloudRunEnv extends ResilienceProbeEnv, BaseCloudRunEnv {}

export function createCloudRunApp(options?: {
  env?: CloudRunEnv;
  kv?: StateStore;
}) {
  return createBaseLabApp<CloudRunEnv>({
    labSlug: 'resilience-tabletop',
    env: options?.env,
    kv: options?.kv,
    registerRoutes: (app, wrap) => {
      app.post('/api/resilience-tabletop/probe-delete', wrap(probeDeletePost));
    }
  });
}
