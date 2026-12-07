#!/usr/bin/env node
/**
 * Optional: uploads apps-script/ to Google Apps Script with clasp, then points the
 * existing web app deployment at the new code (the /exec link stays the same).
 *
 * Usage (from the repo root):
 *   npm run push:test      upload to the test script only (no new version)
 *   npm run deploy:test    upload + update the test web app
 *   npm run deploy:prod    upload + update the real web app (asks to confirm)
 *
 * Needs: Node, clasp (npm install -g @google/clasp), `clasp login`, and apps-script/env.js
 * (copy apps-script/example.env.js). See docs/development.md.
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawnSync } = require('child_process');

const SCRIPT_DIR = path.join(__dirname, '..', 'apps-script');
const ENV_FILE = path.join(SCRIPT_DIR, 'env.js');
const CLASP_FILE = path.join(SCRIPT_DIR, '.clasp.json');

function fail(message) {
  console.error('\n✖ ' + message + '\n');
  process.exit(1);
}

function clasp(args, { capture = false } = {}) {
  const res = spawnSync('clasp', args, {
    cwd: SCRIPT_DIR,
    stdio: capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
    shell: process.platform === 'win32', // clasp is a .cmd file on Windows
  });
  if (res.error && res.error.code === 'ENOENT') {
    fail(
      'clasp is not installed. Install it with: npm install -g @google/clasp\n  (Or deploy by hand: see docs/development.md.)',
    );
  }
  return res;
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(question, (a) => {
      rl.close();
      resolve(a.trim());
    }),
  );
}

async function main() {
  const target = process.argv[2];
  const pushOnly = process.argv.includes('--push-only');
  const yes = process.argv.includes('--yes');

  if (!['test', 'prod'].includes(target)) fail('Say which script: test or prod.');
  if (!fs.existsSync(ENV_FILE)) {
    fail(
      'apps-script/env.js not found.\n  Copy apps-script/example.env.js to apps-script/env.js and fill in your IDs.',
    );
  }

  const env = require(ENV_FILE);
  const cfg = env[target] || {};
  if (!cfg.scriptId) fail(`No scriptId for "${target}" in apps-script/env.js.`);
  if (!pushOnly && !cfg.deploymentId)
    fail(`No deploymentId for "${target}" in apps-script/env.js.`);

  if (target === 'prod' && !yes) {
    const answer = await ask('This updates the REAL inventory script. Type "prod" to continue: ');
    if (answer !== 'prod') fail('Cancelled. Nothing was changed.');
  }

  // clasp reads the target script from .clasp.json; written fresh each run, never committed.
  fs.writeFileSync(
    CLASP_FILE,
    JSON.stringify({ scriptId: cfg.scriptId, rootDir: '.' }, null, 2) + '\n',
  );

  console.log(`\n→ Uploading apps-script/ to the ${target} script…`);
  console.log(
    '  (This replaces ALL files in that script: anything only in the online editor is removed.)',
  );
  if (clasp(['push', '--force']).status !== 0)
    fail('clasp push failed. Try `clasp login` if you are not logged in.');

  if (pushOnly) {
    console.log(
      '\n✔ Uploaded. The web app still runs its deployed version; use deploy:' +
        target +
        ' to update it.\n',
    );
    return;
  }

  // The deploy command was renamed in clasp 3 (deploy → create-deployment).
  const version = (clasp(['--version'], { capture: true }).stdout || '').trim();
  const major = parseInt(version, 10) || 0;
  const description = 'lego-scanner ' + new Date().toISOString().slice(0, 16).replace('T', ' ');
  const args =
    major >= 3
      ? ['create-deployment', '--deploymentId', cfg.deploymentId, '--description', description]
      : ['deploy', '--deploymentId', cfg.deploymentId, '--description', description];

  console.log(`\n→ Updating the ${target} web app (clasp ${version || 'unknown version'})…`);
  if (clasp(args).status !== 0) {
    fail(
      'Updating the deployment failed. The code IS uploaded; you can still update it by hand:\n' +
        '  Apps Script editor → Deploy → Manage deployments → pencil → New version → Deploy.',
    );
  }
  console.log('\n✔ Done. The app uses the new code; the /exec link is unchanged.\n');
}

main().catch((e) => fail(e.message || String(e)));
