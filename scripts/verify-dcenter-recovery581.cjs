'use strict';
// Repository-only preflight. No network, credentials, database calls or writes.
const fs = require('node:fs');
const path = require('node:path');

const required = Object.freeze([
  'supabase/dcenter_product_lifecycle_v574.sql',
  'supabase/dcenter_lifecycle_readiness_v581.sql',
  'distribution-center/index.html',
  'distribution-center/auth-loader.js',
  'distribution-center/scope-ui.js',
  'assets/js/admin-commerce-country-control.js',
  'distribution-center/archive60-ui.js',
  'distribution-center/archive63-core.js',
  'distribution-center/candidate205-ui.js',
  'distribution-center/front178-ui.js',
  'distribution-center/workflow218.js',
  'distribution-center/price340-diagnostic.js',
  'distribution-center/procurement-review398-core.js',
  'netlify/functions/distribution-center-api.js',
  'netlify/functions/distribution-center-archive.js',
  'netlify/functions/lib/distribution-center-lifecycle574.js',
  'netlify/functions/lib/distribution-center-domestic371.js',
  'netlify/functions/lib/distribution-center-supplier406.js',
  'netlify/functions/lib/distribution-center-intelligence413.js',
  'scripts/test-dcenter566-568-latest-handoff.js',
  'scripts/test-dcenter569-575-lifecycle.js',
  'scripts/test-dcenter576-reverse-sourcing.js',
  'scripts/test-dcenter577-supplier-safety.js',
  'scripts/test-dcenter578-procurement-queue.js',
  'scripts/test-dcenter579-risk-continuity.js',
  'scripts/test-dcenter580-hq-safety-handoff.js',
  'scripts/test-dcenter581-hq-bridge.js'
]);

function check(root = path.resolve(__dirname, '..')) {
  const errors = [];
  const files = new Map();
  for (const rel of required) {
    try {
      const file = path.join(root, rel);
      if (!fs.statSync(file).isFile()) throw Error('not a regular file');
      const text = fs.readFileSync(file, 'utf8');
      if (!text.trim() || text.includes('\0')) throw Error('empty or invalid');
      files.set(rel, text);
    } catch {
      errors.push('missing/invalid: ' + rel);
    }
  }
  const match = (rel, pattern, label) => {
    if (files.has(rel) && !pattern.test(files.get(rel))) errors.push(rel + ': ' + label);
  };
  const migration = 'supabase/dcenter_product_lifecycle_v574.sql';
  match(migration, /\bbegin\s*;[\s\S]*\bcommit\s*;/i, 'transaction boundary missing');
  match(migration, /create\s+or\s+replace\s+function\s+public\.dcenter_product_lifecycle_v574\s*\(/i, 'lifecycle RPC missing');
  match(migration, /create\s+trigger\s+dcenter_archive_binding_guard_v574\b/i, 'archive binding guard missing');
  match(migration, /revoke\s+all\s+on\s+function\s+public\.dcenter_product_lifecycle_v574[^;]*from\s+public\s*,\s*anon\s*,\s*authenticated\s*;/i, 'RPC privilege protection missing');
  match(migration, /grant\s+execute\s+on\s+function\s+public\.dcenter_product_lifecycle_v574[^;]*to\s+service_role\s*;/i, 'RPC service role grant missing');
  const html = 'distribution-center/index.html';
  const uiFiles = required.filter(p => /^distribution-center\/.*\.js$/.test(p));
  for (const rel of uiFiles) {
    const name = path.basename(rel).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    match(html, new RegExp('(?:src|href)\\s*=\\s*["\\\'](?:\\./)?'+name+'(?:\\?[^"\\\']*)?["\\\']','i'), 'asset reference missing: ' + rel);
  }
  match('netlify/functions/distribution-center-api.js', /require\(['"]\.\/lib\/distribution-center-lifecycle574['"]\)/, 'lifecycle API handoff missing');
  match('netlify/functions/distribution-center-archive.js', /require\(['"]\.\/lib\/distribution-center-lifecycle574['"]\)/, 'archive lifecycle handoff missing');
  match('netlify/functions/distribution-center-archive.js', /require\(['"]\.\/lib\/distribution-center-domestic371['"]\)/, 'domestic sourcing handoff missing');
  match('netlify/functions/distribution-center-archive.js', /require\(['"]\.\/lib\/distribution-center-intelligence413['"]\)/, 'HQ sourcing handoff missing');
  match('netlify/functions/lib/distribution-center-intelligence413.js', /configuredRisk\s*\(/, 'HQ adverse-risk gate missing');
  match('assets/js/admin-commerce-country-control.js', /window\.IGDCHqLedgerToken245=function/, 'HQ embedded token bridge missing');
  match('distribution-center/auth-loader.js', /typeof bridge==='function'\?bridge\(window\)\|\|null:null/, 'HQ token fail-closed guard missing');
  match('distribution-center/scope-ui.js', /embeddedHQ&&\(d\.country!==requested\|\|d\.headquarters!==true\)/, 'embedded country validation missing');
  match('netlify/functions/lib/distribution-center-supplier406.js', /function\s+configuredRisk\s*\(/, 'supplier adverse-risk check missing');
  return {
    phase: 581,
    ok: errors.length === 0,
    checked_files: required.length,
    repository_only: true,
    database_installation_verified: false,
    live_supplier_verified: false,
    errors
  };
}

if (require.main === module) {
  const report = check();
  if (report.ok) console.log('[IGDC 581] repository preflight OK (' + report.checked_files + ' files); database/live supplier verification still required.');
  else {
    console.error('[IGDC 581] incomplete recovery package:\n' + report.errors.join('\n'));
    process.exitCode = 1;
  }
}
module.exports = { required, check };
