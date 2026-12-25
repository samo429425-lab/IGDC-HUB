"use strict";
const {test}=require("node:test"),a=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto"),{execFileSync}=require("node:child_process");
const B=require("./build-search-exposure-registry"),M=require("../netlify/functions/lib/market-sale-scope.v1"),Identity=require("../netlify/functions/lib/search-exposure/identity893"),Registry=require("../netlify/functions/lib/search-exposure/registry");
const ROOT=path.resolve(__dirname,".."),RELEASE="test893",POLICY="test-policy";
function record(country,region="NATIONWIDE"){
 const svc={verified:true,evidenceUrl:"https://merchant.example-shop.com/policy"};
 return {country,regions:region==="NATIONWIDE"?[]:[region],nationwide:region==="NATIONWIDE",active:true,verifiedAt:new Date().toISOString(),shipping:svc,returns:svc,support:svc,sellerResponsibility:{verified:true,legalEntity:"Proof Merchant",supportUrl:"https://merchant.example-shop.com/support"}};
}
function card(id,country,page="home",region="NATIONWIDE",section=page==="social"?"rightPanel":"home_3"){
 const c=M.materialize({id,title:"Verified running shoe size 270",externalProductUrl:"https://merchant.example-shop.com/products/"+id,canonicalPublication:{status:"published",releaseId:RELEASE,candidateId:id+"::"+country+"-"+region,mappingDigest:"proof"},commerceCandidatePublication:true,price:10000,currency:"KRW"},record(country,region),region);
 c.placement={page,section,country,region,slot:1};
 c.ipSlot={required:true,marketCountry:country,marketRegion:region,marketEvidenceDigest:c.marketScope.marketEvidenceDigest};
 return c;
}
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"igdc-893-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const manifest={schema:"canonical-ip-slot-release-manifest-v1",canonicalReleaseId:RELEASE,ipSlotPolicyDigest:POLICY,snapshots:[]};
 function put(rel,doc){const file=path.join(dir,rel),bytes=Buffer.from(JSON.stringify(doc));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes);return crypto.createHash("sha256").update(bytes).digest("hex");}
 function snap(page,country,region,cards,other=[]){
  const names={home:"front.snapshot.json",distribution:"distribution.snapshot.json",network:"networkhub-snapshot.json",tour:"tour-snapshot.json",social:"social.snapshot.json"};
  const file=names[page],rel="data/auto/"+country+"/"+(region?region+"/":"")+file;
  const meta={ipSlotSnapshot:true,geoMatched:true,targetCountry:country,targetRegion:region,canonicalReleaseId:RELEASE,ipSlotPolicyDigest:POLICY,regionalBrokerageSnapshot:true,targetMarket:country};
  const doc=page==="social"?{meta,pages:{social:{sections:{rightPanel:{slots:cards}, "social-youtube":{slots:other}}}}}:page==="home"||page==="distribution"?{meta,pages:{[page]:{sections:{section:{slots:cards}}}}}:{meta,items:cards,slots:cards};
  manifest.snapshots.push({page,country,region,file,path:"/"+rel,sha256:put(rel,doc)});
 }
 return {dir,manifest,put,snap};
}
test("893 one product in three independently approved markets/scopes is not deleted as an ID conflict",t=>{
 const f=fixture(t);f.snap("home","KR",null,[card("shoe","KR")]);f.snap("home","US",null,[card("shoe","US")]);f.snap("home","US","CA",[card("shoe","US","home","CA")]);
 const doc=B.projectManifest(f.manifest,f.dir);
 a.equal(doc.identityContract,Identity.CONTRACT);a.equal(doc.itemCount,1);a.equal(doc.conflictedProductCount,0);
 a.deepEqual(Object.keys(doc.items[0].searchMarketScopes).sort(),["KR|NATIONWIDE","US|CA","US|NATIONWIDE"]);
 const result=Registry.detailTargetsFromProjection(doc);a.equal(result.length,1);a.deepEqual(result[0].eligibleMarkets,["KR","US"]);
 a.deepEqual(result[0].markets.find(m=>m.country==="US").regions,["CA"]);
 // Runtime must revalidate the separately approved market identity.
 doc.items[0].searchMarketScopes["US|CA"].canonicalPublication.candidateId="other::US-CA";
 const changed=Registry.detailTargetsFromProjection(doc);a.equal(changed.length,1);a.deepEqual(changed[0].markets.find(m=>m.country==="US").regions,[]);
});
test("893 genuine mismatched identity, title or seller remains a hard conflict",t=>{
 const scenarios=[
  (x)=>{x.canonicalPublication.candidateId="different::US-NATIONWIDE";},
  (x)=>{x.title="Different product";},
  (x)=>{x.externalProductUrl="https://another-merchant.example-shop.com/item/123";}
 ];
 for(const mutate of scenarios){
  const f=fixture(t);f.snap("home","KR",null,[card("shoe","KR")]);const x=card("shoe","US");mutate(x);f.snap("home","US",null,[x]);
  const doc=B.projectManifest(f.manifest,f.dir);a.equal(doc.itemCount,0);a.equal(doc.conflictedProductCount,1);
 }
});
test("893 only the commerce-owned Social right panel becomes searchable, never SNS feed posts",t=>{
 const f=fixture(t);const post=card("post","KR","social","NATIONWIDE","social-youtube");const bad=card("wrong-panel","KR","social","NATIONWIDE","social-instagram");
 f.snap("social","KR",null,[card("right-product","KR","social"),bad],[post]);
 const doc=B.projectManifest(f.manifest,f.dir);a.equal(doc.itemCount,1);a.equal(doc.items[0].id,"right-product");a.equal(doc.projectionDiagnosis.rejectionCounts.PLACEMENT_OR_IP_SCOPE_MISMATCH,1);
 a.deepEqual(Registry.detailTargetsFromProjection(doc).map(x=>x.id),["right-product"]);
 // A legacy projection cannot claim right-panel eligibility without per-market proof.
 delete doc.identityContract;a.equal(Registry.detailTargetsFromProjection(doc).length,0);
});
test("893 approved market routes reach actual public status, detail and search sitemap; unknown products never appear",async t=>{
 const f=fixture(t);f.snap("home","KR",null,[card("shoe","KR")]);f.snap("home","US",null,[card("shoe","US")]);f.snap("social","KR",null,[card("right-product","KR","social")]);
 const doc=B.projectManifest(f.manifest,f.dir);f.put("netlify/functions/data/search-exposure.public.json",doc);f.put("data/auto/ip-slot-manifest.json",f.manifest);
 const invoke=(file,event={})=>JSON.parse(execFileSync(process.execPath,["-e","Promise.resolve(require("+JSON.stringify(path.join(ROOT,"netlify/functions",file))+").handler("+JSON.stringify(event)+")).then(r=>console.log(JSON.stringify(r)))"],{cwd:f.dir,encoding:"utf8",maxBuffer:10*1024*1024}));
 const status=JSON.parse(invoke("search-exposure-status.js").body);a.equal(status.commerce,2);a.equal(status.countryMarketPages,3);
 const detail=invoke("product-search-detail.js",{httpMethod:"GET",queryStringParameters:{product_path:"shoe/US"}});a.equal(detail.statusCode,200);a.match(detail.body,/Verified running shoe/);
 const map=invoke("global-search-sitemap.js",{httpMethod:"GET",queryStringParameters:{}});a.equal(map.statusCode,200);a.match(map.body,/\/product\/shoe/);a.match(map.body,/\/product\/right-product/);
 const absent=invoke("product-search-detail.js",{httpMethod:"GET",queryStringParameters:{product_path:"missing/US"}});a.equal(absent.statusCode,404);
});

test("893 actual Canonical Publisher and IP Slot Publisher preserve the same ID across verified countries through search",t=>{
 const f=fixture(t);
 const C=require("../netlify/functions/lib/canonical-snapshot-publisher.v1"),IP=require("../netlify/functions/lib/ip-slot-snapshot-publisher.v1");
 for(const name of ["data/psom.json","data/ip-slot-policy.v1.json","netlify/functions/data/psom.json","netlify/functions/data/ip-slot-policy.v1.json","data/front.snapshot.json","data/distribution.snapshot.json","data/networkhub-snapshot.json","data/tour-snapshot.json","data/social.snapshot.json"]){
  const dest=path.join(f.dir,name);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(ROOT,name),dest);
 }
 function approved(id,country,page,section,profile){
  const url="https://merchant.example-shop.co.kr/products/"+id;
  const raw={id,title:"Verified running shoe size 270",url,externalProductUrl:url,image:"https://merchant.example-shop.co.kr/images/"+id+".jpg",sourceName:"Merchant Catalog",sourceUrl:url,
   page,section,slot:1,productClass:"physical_product",slotProfile:profile,productIdentity:id,
   candidateSelection:{releaseEligible:true,sourceTier:"approved_commerce_member",selectionDigest:"approved-selection-"+id+"-"+country,review:{explicitPublicationRequested:true}},
   commerceCandidate:{releaseEligible:true,sourceTier:"approved_commerce_member",explicitPublicationRequested:true},
   administratorFrontMatchAuthority:{verified:true,publicationStatus:"publish_requested",assignmentId:"verified-"+id+"-"+country,page,section,country,region:"NATIONWIDE"}};
  const out=M.materialize(raw,record(country),"NATIONWIDE");return out;
 }
 const bank={schema:"search-bank.release-input.v1",source:"commerce-candidate-intake-release",items:[
  approved("canonical-shoe","KR","home","home_3","home-ranked-consumer-hot-product"),
  approved("canonical-shoe","US","home","home_3","home-ranked-consumer-hot-product"),
  approved("canonical-social","KR","social","rightPanel","social-right-hot-consumer")
 ]};
 const release=C.publish({root:f.dir,bank,requireMirrorConsensus:false,trigger:"isolated-regression"});
 a.equal(release.status,"published",JSON.stringify(release.errors));
 a.equal(release.counts.accepted,3,JSON.stringify(fs.readFileSync(path.join(f.dir,"data/canonical-snapshot/audit/latest.json"),"utf8")).slice(0,5000));
 a.equal(C.verifyPublished({root:f.dir}).ok,true);
 const slots=IP.publish({root:f.dir});
 a.equal(slots.status,"published",JSON.stringify(slots.errors));
 a.equal(IP.verifyPublished({root:f.dir}).ok,true,JSON.stringify(IP.verifyPublished({root:f.dir}).problems));
 const manifest=JSON.parse(fs.readFileSync(path.join(f.dir,"data/auto/ip-slot-manifest.json"),"utf8"));
 const doc=B.projectManifest(manifest,f.dir);
 a.equal(doc.itemCount,2,JSON.stringify(doc.projectionDiagnosis));
 const result=Registry.detailTargetsFromProjection(doc);
 a.equal(result.length,2);
 a.deepEqual(result.find(x=>x.id==="canonical-shoe").eligibleMarkets,["KR","US"]);
 a.equal(result.some(x=>x.id==="canonical-social"),true);
});
