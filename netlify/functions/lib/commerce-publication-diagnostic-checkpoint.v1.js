'use strict';
// A release-bound, bounded private checkpoint. Never writes candidates, slots,
// verification state or publication authority. A missing checkpoint is unknown,
// never evidence of zero issues. Uses the existing administrator policy table.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Store = require('./global-slot-console-supabase');
const HUB = 'commerce-publication-diagnostic-checkpoint';
const SCHEMA = 'igdc-publication-diagnostic-checkpoint-v1';
const FILE = 'commerce-publication-canonical-issues.v1.json';
const MAX_ROWS = 6000, MAX_BYTES = 2 * 1024 * 1024;
const str = v => String(v == null ? '' : v).trim();
const list = v => Array.isArray(v) ? v : [];
const release = v => /^[A-Za-z0-9._-]{1,128}$/.test(str(v));
const id = v => 'igdc_pub_diag_' + (parseInt(crypto.createHash('sha256').update(str(v)).digest('hex').slice(0, 8), 16) % 64);
function compactRows(rows, safety) {
  return list(rows).slice(0, MAX_ROWS).map(r => {
    r = r || {};
    const out = {};
    for (const k of ['candidateId','assignmentId','page','section','country','region']) out[k] = str(r[k]).slice(0, 160);
    out.reasons = list(r.reasons).map(str).filter(x => /^[A-Za-z0-9_:\-]{1,160}$/.test(x)).slice(0, 12);
    if (safety) { out.title = str(r.title).slice(0,250); out.checkedAt = str(r.checkedAt).slice(0,40) || null; }
    else out.exactAuditMatch = r.exactAuditMatch === true;
    return out;
  });
}
function make(canonical, bridge, generatedAt) {
  if (!canonical || canonical.schema !== 'igdc-canonical-admin-publication-issues-v1' || !release(canonical.releaseId) || !Array.isArray(canonical.rows)) return null;
  const rows = compactRows(canonical.rows, false);
  const doc = {schema:canonical.schema, releaseId:canonical.releaseId, generatedAt:str(canonical.generatedAt), rejectedTruncated:canonical.rejectedTruncated===true || rows.length!==canonical.rows.length, rows};
  if (bridge && bridge.recordedSafetyGateBeforeHandoff===true && Array.isArray(bridge.safetyHeld) && str(generatedAt)) {
    const safetyRows = compactRows(bridge.safetyHeld,true);
    doc.safetyCheckpoint = {generatedAt:str(generatedAt),truncated:safetyRows.length!==bridge.safetyHeld.length,rows:safetyRows};
  }
  return doc;
}
function valid(doc, releaseId) {
  return !!doc && doc.schema==='igdc-canonical-admin-publication-issues-v1' && release(releaseId) && doc.releaseId===releaseId && Array.isArray(doc.rows) && doc.rows.length<=MAX_ROWS && (!doc.safetyCheckpoint || (Array.isArray(doc.safetyCheckpoint.rows) && doc.safetyCheckpoint.rows.length<=MAX_ROWS && !!str(doc.safetyCheckpoint.generatedAt))) && Buffer.byteLength(JSON.stringify(doc))<=MAX_BYTES;
}
function materialize(root, doc) {
  const file=path.join(root,'netlify','functions','data',FILE), tmp=file+'.diagnostic.tmp';
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(tmp,JSON.stringify(doc)); fs.renameSync(tmp,file);
}
async function save(doc, store=Store) {
  if (!doc || !valid(doc,doc.releaseId)) return {ok:false,reason:'checkpoint_invalid_or_too_large'};
  try {
    const now=new Date().toISOString();
    await store.request(store.rest('gslot_policies'),{method:'POST',signal:AbortSignal.timeout(5000),headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify([{id:id(doc.releaseId),name:'IGDC publication diagnostic checkpoint',scope_hub:HUB,scope_country:null,scope_region:null,enabled:true,rule:{schema:SCHEMA,releaseId:doc.releaseId,doc},updated_at:now,updated_by:'publication-diagnostic-build'}])});
    return {ok:true};
  } catch (_) { return {ok:false,reason:'checkpoint_storage_unavailable'}; }
}
async function restore(root, releaseId, store=Store) {
  if (!release(releaseId)) return {ok:false,reason:'release_id_invalid'};
  try {
    const rows=await store.request(store.rest('gslot_policies','select=rule&id=eq.'+encodeURIComponent(id(releaseId))+'&scope_hub=eq.'+HUB+'&limit=1'),{method:'GET',signal:AbortSignal.timeout(5000)});
    const rule=Array.isArray(rows)&&rows.length===1&&rows[0].rule;
    if (!rule||rule.schema!==SCHEMA||rule.releaseId!==releaseId||!valid(rule.doc,releaseId)) return {ok:false,reason:'matching_checkpoint_unavailable'};
    materialize(root,rule.doc); return {ok:true};
  } catch (_) { return {ok:false,reason:'checkpoint_restore_unavailable'}; }
}
module.exports={make,valid,materialize,save,restore};
