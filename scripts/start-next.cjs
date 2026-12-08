const { spawn } = require('node:child_process');

const [, , command, ...args] = process.argv;
if (command !== 'dev' && command !== 'start') {
  throw new Error('Expected Next.js dev or start');
}
if (args.some((arg) => /^--hostname(?:=|$)|^-H/.test(arg))) {
  console.error('Use EMBODIED_BIND_ADDRESS to configure the listening address.');
  process.exit(1);
}

const next = require.resolve('next/dist/bin/next');
const { loadEnvConfig } = require(require.resolve('@next/env', { paths: [next] }));

// Discover EMBODIED_BIND_ADDRESS from .env* without polluting child process.env in dev mode
// (preserving Next.js dev `.env.local` hot-reload).
const snapshotEnv = { ...process.env };
loadEnvConfig(process.cwd(), command === 'dev');
const address = (process.env.EMBODIED_BIND_ADDRESS || '').trim().replace(/^\[|\]$/g, '') || '127.0.0.1';
const childEnv =
  command === 'dev'
    ? { ...snapshotEnv, EMBODIED_BIND_ADDRESS: address }
    : { ...process.env, EMBODIED_BIND_ADDRESS: address };

const child = spawn(process.execPath, [next, command, '--hostname', address, ...args], {
  stdio: 'inherit',
  env: childEnv,
});

let childExited = false;
const FORWARDED_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
for (const sig of FORWARDED_SIGNALS) {
  process.on(sig, () => {
    if (!childExited) {
      try {
        child.kill(sig);
      } catch {
        // ignore if child already exited
      }
    }
  });
}

child.on('error', (err) => {
  childExited = true;
  console.error(err);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  childExited = true;
  if (signal) {
    // Remove wrapper listener before re-raising so the signal actually terminates this process
    process.removeAllListeners(signal);
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
