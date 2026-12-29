// Check the local release inputs and exported JS before any signed build.
// Nothing is uploaded. Do not print matching bytes if a marker is found.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const app = path.join(root, 'mobile');
const { expo } = JSON.parse(fs.readFileSync(path.join(app, 'app.json'), 'utf8'));
assert.equal(expo.ios.infoPlist.NSAppTransportSecurity.NSAllowsArbitraryLoads, false);
assert.ok(expo.ios.infoPlist.NSCalendarsFullAccessUsageDescription);
assert.ok(expo.ios.infoPlist.NSContactsUsageDescription);
assert.ok(expo.ios.infoPlist.NSLocalNetworkUsageDescription);
assert.equal(expo.android.allowBackup, false);
const plugins = new Map(expo.plugins.filter(Array.isArray));
assert.equal(plugins.get('expo-calendar').remindersPermission, false);
assert.equal(plugins.get('expo-notifications').enableRemoteNotifications, false);
assert.equal(plugins.get('expo-secure-store').faceIDPermission, false);

const files = [
  'app.json',
  'eas.json',
  'package.json',
  'package-lock.json',
  'index.ts',
  'tsconfig.json',
  'App.tsx',
];
for (const folder of ['assets', 'src']) {
  for (const name of fs.readdirSync(path.join(app, folder))) {
    if (!name.startsWith('.')) files.push(folder + '/' + name);
  }
}
const fixtures = [
  '.env',
  'credentials.json',
  'personal.key',
  'vault/test.md',
  'src/.env',
  'src/test.key',
  'assets/secrets.json',
  'node_modules/example/index.js',
  'ios/file.p8',
  'dist/Synapse.html',
];
// Check the allowed input set with gitignore syntax.
// Test only synthetic file names, never read the desktop vault or credentials.
const gitignore = require(require.resolve('ignore', { paths: [app] }));
for (const [dir, prefix] of [
  [root, 'mobile/'],
  [app, ''],
]) {
  const matcher = gitignore().add(fs.readFileSync(path.join(dir, '.easignore'), 'utf8'));
  for (const file of files) assert.ok(!matcher.ignores(prefix + file), 'Missing build input ' + file);
  for (const f of fixtures) assert.ok(matcher.ignores(prefix + f), 'Unexpected mobile build input');
  if (dir === root)
    for (const f of [
      '.git/config',
      'src/server.js',
      '.env',
      'credentials.json',
      'my-vault/note.md',
      'ui/index.html',
    ]) {
      assert.ok(matcher.ignores(f), 'Unexpected desktop build input');
    }
}
const icon = fs.readFileSync(path.join(app, expo.icon));
assert.equal(icon.readUInt32BE(16), 1024);
assert.equal(icon.readUInt32BE(20), 1024);
assert.equal(icon[25], 2);
// Hermes concatenates strings. The literal token-rejection regex "^sk-"
// and the icon name "flask-outline" can run into subsequent string data.
const sensitive = [
  /sk-proj-[A-Za-z0-9_-]{30,}/,
  /(?<![A-Za-z0-9^])sk-[A-Za-z0-9_-]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /SYNAPSE_MOBILE_TOKEN|OPENAI_API_KEY|GOOGLE_CLIENT_SECRET|my-vault\//,
];
for (const platform of ['ios', 'android', 'web']) {
  const dir = path.join(app, 'dist', platform, '_expo/static/js', platform);
  const bundles = fs.readdirSync(dir).filter((name) => name.endsWith(platform === 'web' ? '.js' : '.hbc'));
  assert.ok(bundles.length);
  for (const name of bundles) {
    const text = fs.readFileSync(path.join(dir, name), 'latin1');
    assert.ok(
      !sensitive.some((re) => re.test(text)),
      'Review potentially sensitive markers in ' + platform + ' output',
    );
  }
}
console.log(
  'PASS configuration, icon, ' +
    files.length +
    ' build inputs, synthetic exclusions, bundle marker checks (iOS, Android, web)',
);
