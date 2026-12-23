'use strict';
// Inspect canonical bundled templates, not the live regional publication.
// No writes, no network, no product/credential details in the public result.
const FILES = Object.freeze({
  home:'front.snapshot.json', distribution:'distribution.snapshot.json',
  social:'social.snapshot.json', media:'media.snapshot.json',
  network:'networkhub-snapshot.json', tour:'tour-snapshot.json',
  donation:'donation.snapshot.json'
});
const slots = value => Array.isArray(value) ? value : Array.isArray(value?.slots) ? value.slots : null;
function inspect(read) {
  const issues=[], outputs={};
  const load = name => { try { return read(name); } catch { issues.push('missing_or_invalid:'+name); return null; } };
  const psom=load('psom.json'), bank=load('search-bank.snapshot.json');
  const pages=psom?.doc?.pages, order=psom?.doc?.sectionOrder;
  const commerce=psom?.doc?.commercePlacementPolicy?.sections;
  if (!pages || !order || !Array.isArray(bank?.doc?.items)) issues.push('canonical_inputs_invalid');
  const pageKeys=Object.keys(pages||{});
  if (pageKeys.length!==9 || !Array.isArray(psom?.doc?.pageOrder) || JSON.stringify(psom.doc.pageOrder)!==JSON.stringify(pageKeys)) issues.push('page_order_invalid');
  for (const page of pageKeys) {
    const keys=pages[page]?.sections;
    if (!Array.isArray(keys)||!keys.length||new Set(keys).size!==keys.length||JSON.stringify(keys)!==JSON.stringify(order?.[page])) issues.push('section_order_invalid:'+page);
  }
  if (Object.keys(commerce||{}).length!==23) issues.push('commerce_section_count_invalid');
  for (const key of Object.keys(commerce||{})) {
    const [page,section]=key.split('|');
    if (!pages?.[page]?.sections?.includes(section)) issues.push('commerce_section_unknown:'+key);
  }
  for (const [page,file] of Object.entries(FILES)) {
    const value=load(file);
    if (!value) continue;
    const doc=value.doc, counts={};
    for (const section of pages?.[page]?.sections||[]) {
      const key=page+'|'+section, commercial=Object.hasOwn(commerce||{},key);
      const rows=(page==='network'||page==='tour')?slots(doc.items)||slots(doc.slots):page==='donation'&&doc.sections?.[section]?.psom_key===section&&Array.isArray(doc.items)?doc.items.filter(x=>x.psom_key===section):slots(doc.pages?.[page]?.sections?.[section])||slots(doc.sections?.[section]);
      if (!rows) { issues.push('snapshot_section_missing:'+key); continue; }
      counts[section]=rows.length;
      if (commercial && rows.length!==200) issues.push('commerce_slot_count_invalid:'+key);
      // For non-commerce channels, do not impose the commerce count or
      // convert empty media placeholders to actual publications.
    }
    outputs[page]={file,sha256:value.sha256,sections:counts};
  }
  return {ok:issues.length===0,status:issues.length?'contract_mismatch':'ok',readOnly:true,scope:'bundled_template_not_live_publication',engine:'snapshot-engine.js',bankItems:bank?.doc?.items?.length??null,commerceSections:Object.keys(commerce||{}).length,outputs,issues};
}
module.exports={inspect,FILES};
