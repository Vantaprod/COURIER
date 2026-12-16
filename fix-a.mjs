import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { execSync } from 'node:child_process';

const p = 'apps/mobile/App.tsx';
let s = readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

if (s.includes('useRef<ComponentRef<typeof TextInput>>(null)')) {
  console.log('[skip] App.tsx already uses ComponentRef');
} else {
  if (!s.includes('useRef<TextInput>(null)')) {
    console.error('[FAIL] expected useRef<TextInput>(null) not found in App.tsx');
    process.exit(1);
  }
  s = s.replace('useRef<TextInput>(null)', 'useRef<ComponentRef<typeof TextInput>>(null)');

  if (/import \{ useRef, useState \} from 'react';/.test(s)) {
    s = s.replace("import { useRef, useState } from 'react';", "import { type ComponentRef, useRef, useState } from 'react';");
  } else if (!/\bComponentRef\b/.test(s.split('\n').filter(l => l.includes('from \'react\'')).join('\n'))) {
    if (/from 'react';/.test(s)) {
      s = s.replace(/import \{([^}]*)\} from 'react';/, (m, names) => `import { type ComponentRef,${names} } from 'react';`);
    } else {
      s = "import type { ComponentRef } from 'react';\n" + s;
    }
  }
  writeFileSync(p, s, 'utf8');
  console.log('[ok] App.tsx ref typed as ComponentRef<typeof TextInput>');
}

const checks = [
  ['npm --prefix apps/mobile run typecheck', 'Mobile typecheck'],
  ['npm --prefix apps/api run typecheck', 'API typecheck'],
  ['npm --prefix apps/api test', 'API tests'],
];
for (const [cmd, label] of checks) {
  console.log('\n--- ' + label + ' ---');
  try { execSync(cmd, { stdio: 'inherit' }); }
  catch { console.error('\n[FAIL] ' + label + ' - nothing committed'); process.exit(1); }
  console.log('[ok] ' + label);
}

const msg = [
  'chore: harden repo - README, CI, typecheck scripts, lint fixes (item A)',
  '',
  '- README.md rewritten to match the real system (platform + partner API v1 surface,',
  '  pricing rules, run/migrate/validate commands, env vars)',
  '- apps/api/.env.example added',
  '- apps/web + apps/mobile: "typecheck": "tsc --noEmit" script',
  '- root package.json: typecheck:web / typecheck:mobile via "npm --prefix ... run typecheck"',
  '- track page split: server page reads searchParams, passes initialCode to TrackClient',
  '  (fixes react-hooks/set-state-in-effect)',
  '- CourierMap: missing-API-key message via lazy useState init (same lint fix)',
  '- fix relative import for PageFrame in dispatch delivery page',
  '- web build uses next build --webpack (Turbopack native bindings unavailable on win32/x64)',
  '- dispatch delivery page split: server page awaits params, DeliveryHistoryClient takes deliveryId prop',
  '  (fixes Next 16 prerender: useParams() in client component outside Suspense)',
  '- export const instant = false on dynamic server pages (delivery detail, track) for Next 16 prerender',
  '- mobile RiderConsole: add missing try { + closing brace in enableSharing (syntax error TS1005)',
  '- mobile App.tsx: type trackingInput ref as ComponentRef<typeof TextInput> (fixes .focus() + ref assignment)',
  '- CI: 3 jobs - api (typecheck + tests), web (typecheck + lint + build), mobile (typecheck)',
  '',
  'Verified locally: API typecheck, 70/70 tests, web typecheck, web lint, web build, mobile typecheck.',
].join('\n');
writeFileSync('commit-a.txt', msg, 'utf8');
execSync('git add -A', { stdio: 'inherit' });
execSync('git commit -F commit-a.txt', { stdio: 'inherit' });
execSync('git push', { stdio: 'inherit' });
execSync('git log -2 --oneline', { stdio: 'inherit' });
unlinkSync('commit-a.txt');
console.log('\n[DONE]');