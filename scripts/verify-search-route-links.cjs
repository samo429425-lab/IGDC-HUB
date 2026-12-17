"use strict";
// Read-only build guard. Do not rewrite or add any front HTML.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url");
const R=require("../netlify/functions/lib/search-route-links.v1");
const {sitemapXml}=require("../netlify/functions/lib/igdc-search-deep-audit.v1");
const root=path.resolve(__dirname,"..");
async function verify(){
 const s=sitemapXml(fs.readFileSync(path.join(root,"sitemap.xml"),"utf8"));
 assert.equal(s.kind,"urlset");assert.equal(new Set(s.locs).size,s.locs.length);
 const urls=new Set(s.locs);let front=0,guides=0;
 for(const f of R.FRONT)for(const row of R.familyRows(f)){
  const pathname=new URL(row.url).pathname;
  assert.ok(fs.statSync(path.join(root,pathname.slice(1))).isFile(),pathname);
  assert.ok(urls.has(row.url),`Missing sitemap URL: ${row.url}`);
  assert.ok(R.verifyAlternates(s.alternateRows.get(row.url),f),`Invalid alternates: ${row.url}`);front++;
 }
 const i18n=await import(pathToFileURL(path.join(root,"netlify/functions/igdc-amplify-i18n.mjs")));
 const localeData=await import(pathToFileURL(path.join(root,"netlify/functions/lib/igdc-amplify/i18n-pages.mjs")));
 assert.deepEqual([...localeData.LANGUAGES], [...R.LANGS]);
 const routeSet=new Set(i18n.config.path);
 for(const f of R.GUIDES)for(const row of R.familyRows(f)){
  assert.ok(routeSet.has(new URL(row.url).pathname),`Missing guide route: ${row.url}`);
  assert.ok(localeData.PAGES[f][row.lang],`Missing guide content: ${row.url}`);guides++;
 }
 assert.equal(front,210);assert.equal(guides,60);
 console.log(`Central search route guard: ${front} existing front pages, ${guides} guide routes; no HTML writes.`);
}
if(require.main===module)verify().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={verify};
