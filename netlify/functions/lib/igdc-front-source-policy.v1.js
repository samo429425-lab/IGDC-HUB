'use strict';
// Phase 7 draft-only policy. No publication, no scheduler changes.
const Source=require('../../../distribution-center/source725-core');
const registry=require('../../../data/country-region-registry.v1.json');
const sections=require('../../../distribution-center/sections.json');
const markets=new Set(registry.countries.map(x=>x.code));
const keys=Object.freeze(sections.map(x=>x.id));
const keySet=new Set(keys);
const fail=(message,statusCode=400)=>Object.assign(new Error(message),{statusCode});
function country(value){if(typeof value!=='string'||!markets.has(value)||value==='KP')throw fail('유효한 관리 대상 국가를 선택하세요.');return value;}
function policy(input){
 if(!input||!['hq','center','section'].includes(input.mode)||!Array.isArray(input.centerSections))throw fail('운영 범위 설정 오류');
 const arr=input.centerSections;
 if(arr.length>keys.length||new Set(arr).size!==arr.length||arr.some(k=>typeof k!=='string'||!keySet.has(k)))throw fail('섹션 설정 오류');
 if(input.mode!=='section'&&arr.length)throw fail('일괄 설정에 개별 섹션을 포함할 수 없습니다.');
 if(input.mode==='section'&&(arr.length===0||arr.length===keys.length))throw fail(`일부 섹션 설정은 1~${keys.length-1}개를 선택하세요.`);
 const mixed=input.mixedSections??[];if(!Array.isArray(mixed)||new Set(mixed).size!==mixed.length||mixed.some(k=>!keySet.has(k)||!(input.mode==='center'||arr.includes(k))))throw fail('통합 공급원 섹션 설정 오류');const layouts=input.layouts715??{};if(!layouts||typeof layouts!=='object'||Array.isArray(layouts)||Object.keys(layouts).some(k=>!keySet.has(k)))throw fail('섹션 배치 순서 오류');
 const normalized={};for(const k of keys){if(!Object.hasOwn(layouts,k))continue;const ids=layouts[k],mode=mixed.includes(k)?'mixed':input.mode==='center'||arr.includes(k)?'center':'hq';if(!Array.isArray(ids)||!ids.length||ids.length>200||ids.some(id=>typeof id!=='string'||!['center:','country_product_'].some(prefix=>id.startsWith(prefix))||!(/^(?:country_product_[a-z0-9_-]{1,100}|center:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(id))||(mode==='hq'&&id.startsWith('center:'))||(mode==='center'&&!id.startsWith('center:')))||new Set(ids.map(id=>id.toLowerCase())).size!==ids.length)throw fail('선택 상품 식별·출처·수량 오류');normalized[k]=ids.slice();}
 const sourceSets=input.sources725??{};if(!sourceSets||typeof sourceSets!=='object'||Array.isArray(sourceSets)||Object.keys(sourceSets).some(k=>!keySet.has(k)))throw fail('상품 출처 설정 오류');
 const chosen={};for(const k of keys){if(!Object.hasOwn(sourceSets,k))continue;let list;try{list=Source.normalize(sourceSets[k]);}catch{throw fail('상품 출처 선택 오류');}const mode=mixed.includes(k)?'mixed':input.mode==='center'||arr.includes(k)?'center':'hq';if(Source.mode(list)!==mode||!normalized[k])throw fail('상품 출처와 확정 예비 목록 불일치');chosen[k]=list;}
 return {mode:input.mode,centerSections:keys.filter(k=>arr.includes(k)),...(mixed.length?{mixedSections:keys.filter(k=>mixed.includes(k))}:{}),...(Object.keys(normalized).length?{layouts715:normalized}:{}),...(Object.keys(chosen).length?{sources725:chosen}:{}),publicationAllowed:false};
}
function plan(input){const p=policy(input);return keys.map(section=>({section,requestedSource:p.mixedSections?.includes(section)?'mixed':p.mode==='center'||p.centerSections.includes(section)?'center':'hq',effectiveSource:null,publicationAllowed:false}));}
function changes(before,after){const a=policy(before||{mode:'hq',centerSections:[]}),b=policy(after);const ap=plan(a),bp=plan(b);return keys.filter((k,i)=>ap[i].requestedSource!==bp[i].requestedSource||JSON.stringify(a.layouts715?.[k]??null)!==JSON.stringify(b.layouts715?.[k]??null)||JSON.stringify(a.sources725?.[k]??null)!==JSON.stringify(b.sources725?.[k]??null));}
module.exports={country,policy,plan,keys,changes};
