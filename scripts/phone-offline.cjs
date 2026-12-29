// Produce an offline HTML preview solely from the exported phone assets.
// No vault, environment variables, credentials or development server required.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../mobile/dist/web');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const script = index.match(/<script src="(\/_expo\/static\/js\/web\/index-[a-f0-9]+\.js)" defer><\/script>/);
assert.ok(script, 'Export the mobile web preview first.');
const js = fs.readFileSync(path.join(root, script[1]), 'utf8');
const assets = new Set();
const result = js.replace(/"(\/assets\/[a-zA-Z0-9@_./-]+\.(png|ttf))"/g, (_, name, ext) => {
  const file = path.resolve(root, '.' + name);
  assert.ok(file.startsWith(path.join(root, 'assets') + path.sep));
  assets.add(file);
  const mime = ext === 'png' ? 'image/png' : 'font/ttf';
  return '"data:' + mime + ';base64,' + fs.readFileSync(file).toString('base64') + '"';
});
assert.equal(assets.size, 5, 'Check the exported asset list.');
const single = index.replace(
  script[0],
  () => '<script>' + result.replace(/<\/script/gi, '<\\/script') + '</script>',
);
fs.writeFileSync(path.resolve(root, '../Synapse.html'), single);
console.log('Created mobile/dist/Synapse.html');
