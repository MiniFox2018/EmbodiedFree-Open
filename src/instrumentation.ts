import { PHASE_PRODUCTION_BUILD } from 'next/constants';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    if (process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD) return;

    const { assertNetworkWriteAuthConfigured } = await import('./lib/api-request');
    try {
      assertNetworkWriteAuthConfigured();
    } catch (err) {
      // Next can keep its listener open after an instrumentation error.
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }

    const [digest, twitter] = await Promise.all([
      import('./lib/digest/hub'),
      import('./lib/twitter/scheduler'),
    ]);
    digest.ensureSchedulerStarted();
    await twitter.ensureTwitterSchedulerStarted();
  }
}
