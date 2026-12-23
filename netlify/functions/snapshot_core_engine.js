/**
 * Snapshot Core compatibility endpoint.
 * Canonical publishing remains in snapshot-engine.js, invoked by the
 * authorized build pipeline. This endpoint is deliberately read-only:
 * a public GET must never generate, reorder or publish product slots.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { inspect } = require('./lib/platform-pipeline-contract.v1');

function inspectBundled() {
  const root = path.join(__dirname, 'data');
  return inspect(name => {
    const bytes = fs.readFileSync(path.join(root, name));
    return { doc: JSON.parse(bytes.toString('utf8')), sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
  });
}
exports.inspectBundled = inspectBundled;
exports.handler = async event => {
  const headers = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
  const method = event?.httpMethod || 'GET';
  if (!['GET','HEAD'].includes(method)) return {statusCode:405,headers:{...headers,Allow:'GET, HEAD'},body:JSON.stringify({status:'method_not_allowed'})};
  try {
    const result = inspectBundled();
    return {statusCode:result.ok?200:503,headers,body:method==='HEAD'?'':JSON.stringify(result)};
  } catch {
    return {statusCode:503,headers,body:method==='HEAD'?'':JSON.stringify({status:'unavailable',readOnly:true})};
  }
};
if (require.main === module) {
  const result = inspectBundled();
  console.log(JSON.stringify(result,null,2));
  if (!result.ok) process.exitCode=1;
}
