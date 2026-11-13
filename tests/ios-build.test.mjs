import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('Expo Constants build wrapper preserves paths with spaces and writes the expected resource bundle', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'yopido build with spaces '));
  try {
    const project = join(temporary, 'project with spaces');
    const pods = join(project, 'ios', 'Pods');
    const constants = join(project, 'node_modules', 'expo-constants');
    const output = join(temporary, 'build with spaces');
    mkdirSync(pods, { recursive: true });
    mkdirSync(join(constants, 'scripts'), { recursive: true });
    writeFileSync(join(constants, 'package.json'), JSON.stringify({ name: 'expo-constants', version: '0.0.0' }));
    writeFileSync(join(constants, 'scripts', 'getAppConfig.js'), `const fs=require('node:fs');const path=require('node:path');fs.writeFileSync(path.join(process.argv[3],'manifest.json'),JSON.stringify({root:process.argv[2],resource:process.argv[3]}));`);
    const script = fileURLToPath(new URL('../scripts/ios-app-config.sh', import.meta.url));
    const result = spawnSync('bash', [script], { encoding: 'utf8', env: { ...process.env, PROJECT_ROOT: project, PODS_ROOT: pods, CONFIGURATION_BUILD_DIR: output, BUNDLE_FORMAT: 'shallow' } });
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(readFileSync(join(output, 'EXConstants.bundle', 'manifest.json'), 'utf8'));
    assert.equal(manifest.root, project);
    assert.equal(dirname(manifest.resource), output);
  } finally { rmSync(temporary, { recursive: true, force: true }); }
});
