'use strict';
// The published release is independent of the editable draft and both product ledgers.
// No canonical identifiers, revenue evidence, or checkout authorization are fabricated.
const Policy=require('./igdc-front-source-policy.v1');
const Selection=require('./igdc-front-source-selection.v1');
const Activation=require('./igdc-center-activation.v1');
const Product=require('../../../distribution-center/product-policy-core');
const Evidence=require('./igdc-center-market-evidence.v1');
const fail=(message,statusCode=503)=>Object.assign(Error(message),{statusCode});
const PAGES=['home','distribution','network','social','tour'];
const TABLE='igdc_front_source_releases_v1';
const MARKET='KR'; // Existing product price/tax engine is verified for KRW only.
const SCAN_LIMIT=200, DISPLAY_LIMIT=200;
const capacity=section=>section==='tour|tour'?{scan:400,display:200}:{scan:SCAN_LIMIT,display:DISPLAY_LIMIT};
const keys=Policy.keys;
const byPage=page=>keys.filter(k=>k.startsWith(page+'|'));
const int=x=>Number.isSafeInteger(x)&&x>=0&&x<2147483647;
function sameActivation(a,b){return (!a&&!b)||!!(a&&b&&Activation.rowValid(a)&&Activation.rowValid(b)&&a.country===b.country&&a.enabled===b.enabled&&a.revision===b.revision);}
function requireCountry(country){return Policy.country(country);}
function rows(value,n){if(!Array.isArray(value)||value.length>n||value.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw fail('저장소 응답 범위 불일치');return value;}
function normalizePolicy(value){const p=Policy.policy(value);return p;}
function centerSections(p){return Policy.plan(p).filter(r=>r.requestedSource!=='hq').map(r=>r.section);}
function validRelease(row,country){if(!row||row.country!==country||!int(row.revision)||row.revision<1||!int(row.draft_revision)||!int(row.activation_revision)||row.policy?.publicationAllowed!==true||!['publish','rollback'].includes(row.action))throw fail('공개 승인 상태 불일치');const p=normalizePolicy(row.policy);if(row.action==='rollback'&&(p.mode!=='hq'||p.layouts715)||(centerSections(p).length&&(country!==MARKET||row.draft_revision<1||row.activation_revision<1)||p.layouts715&&(country!==MARKET||row.draft_revision<1)))throw fail('공개 승인 정책 불일치');return {...row,policy:{...p,publicationAllowed:true}};}
async function current(db,country){requireCountry(country);const a=rows(await db(TABLE,{country:'eq.'+country,select:'country,revision,draft_revision,activation_revision,policy,action,updated_at',order:'revision.desc',limit:'1'}),1);return a.length?validRelease(a[0],country):null;}
async function configuration(db,country){requireCountry(country);const [d,a]=await Promise.all([db('igdc_front_source_drafts_v1',{country:'eq.'+country,select:'country,revision,policy',limit:'2'}),db('igdc_center_activation_v1',{country:'eq.'+country,select:'country,enabled,revision',limit:'2'})]);const draft=rows(d,1)[0],activation=rows(a,1)[0];if(draft&&(draft.country!==country||!int(draft.revision)||draft.revision<1||draft.policy?.publicationAllowed!==false))throw fail('검토본 불일치');if(activation&&(!Activation.rowValid(activation)||activation.country!==country))throw fail('국가 가동 설정 불일치');return {draft:draft?{...draft,policy:normalizePolicy(draft.policy)}:null,activation:activation||null};}
function publicCard(row,grant,country,section,evidence){if(row?.details?.front_board178!==undefined&&row.details.front_board178!=='shown')return null;const card=Selection.centerCard(row,grant,country,section);if(!card||!Evidence.check(row,evidence)||typeof row.verification_note!=='string'||row.verification_note.trim().length<10)return null;const quote=Product.businessQuote(row,'IGDC');if(!quote?.ready||!Number.isFinite(quote.profit)||quote.profit<=0)return null;return {id:card.id,title:card.title,image:card.image,path:card.path,section,country,price:card.price,shipping:card.shipping,currency:'KRW',priority:row.details?.sourcing?.mode==='direct'?1:0,profit:quote.profit};}
async function sectionCards(db,country,section,{simulateMatch=false}={}){
 requireCountry(country);if(country!==MARKET||!keys.includes(section))throw fail('공개 상품 범위 오류',400);
 const limit=capacity(section);
 const result=rows(await db('rpc/igdc_front_source_section_v1',{},'POST',{p_country:country,p_section:section}),limit.scan+1);
 let previous='';for(const item of result){const row=item.product;if(!row||row.country!==country||row.section!==section||row.status!=='approved'||row.verification_status!=='verified'||typeof row.id!=='string'||!Evidence.uuid.test(row.id)||row.id.toLowerCase()<=previous)throw fail('상품 범위·정렬 불일치');previous=row.id.toLowerCase();if(item.grant&&item.grant.member_id!==row.seller_id||item.evidence&&item.evidence.product_id!==row.id)throw fail('판매자 또는 상품 증빙 불일치');}
 const sampled=result.slice(0,limit.scan);
 // Simulation is read-only and uses the same publication checks. It must never be
 // used by prepare/delivery, which call this function without simulateMatch.
 const eligible=[];let currentlyEligible=0;for(const item of sampled){const marker=item.product.details?.front_board178;const card=publicCard(simulateMatch&&marker==='hidden'?{...item.product,details:{...(item.product.details||{}),front_board178:'shown'}}:item.product,item.grant,country,section,item.evidence);if(card){eligible.push(card);if(marker===undefined||marker==='shown')currentlyEligible++;}}
 // Direct supply first; rank remaining verified offers by conservative profit.
 eligible.sort((a,b)=>b.priority-a.priority||b.profit-a.profit||a.id.localeCompare(b.id));
 return {complete:result.length<=limit.scan,observed:sampled.length,eligible:eligible.length,...(simulateMatch?{simulateMatch:true,currentlyEligible}:{}),cards:eligible.slice(0,limit.display).map(({profit,priority,...card})=>card)};
}
async function collect(db,country,sections){const result={};for(let i=0;i<sections.length;i+=4){await Promise.all(sections.slice(i,i+4).map(async section=>{result[section]=await sectionCards(db,country,section);}));}return result;}
async function prepare(db,country,expected){const conf=await configuration(db,country);if(!conf.draft||conf.draft.revision!==expected.draftRevision)throw fail('저장 검토본이 변경되었습니다.',409);if(conf.draft.policy.layouts715&&country!==MARKET)throw fail('현지 공개 정책 미승인',409);const changed=Policy.changes(expected.livePolicy,conf.draft.policy);if(expected.section!==undefined&&(!keys.includes(expected.section)||changed.some(k=>k!==expected.section)))throw fail('다른 섹션의 미승인 설정이 있습니다.',409);if(expected.section===undefined&&(conf.draft.policy.layouts715||conf.draft.policy.mixedSections)&&expected.requireSection===true)throw fail('섹션별 공개 승인이 필요합니다.',409);const targets=centerSections(conf.draft.policy);if(targets.length){if(country!==MARKET)throw fail('한국 외 판매 가격 정책이 승인되지 않았습니다.',409);if(!conf.activation?.enabled||conf.activation.revision!==expected.activationRevision)throw fail('국가 가동 설정을 저장한 후 다시 확인하세요.',409);const checkTargets=expected.section&&expected.livePolicy&&expected.liveActivationRevision===conf.activation.revision?targets.filter(k=>k===expected.section):targets;const result=await collect(db,country,checkTargets);if(checkTargets.some(k=>!result[k].complete||!result[k].eligible))throw fail('선택 섹션 전체 검사 및 실제 적격 상품이 필요합니다. 부분 조회·빈 섹션은 공개할 수 없습니다.',409);for(const k of checkTargets){const ids=conf.draft.policy.layouts715?.[k]?.filter(id=>id.startsWith('center:'))||[];if(ids.some(id=>!result[k].cards.some(c=>c.id===id)))throw fail('선택 국가센터 상품의 실제 공개 적격·매칭 여부를 확인하세요.',409);}return {conf,sections:result};}return {conf,sections:{}};}
async function delivery(db,country,page){
 if(country!==MARKET||!PAGES.includes(page))throw fail('지원하지 않는 공개 범위',400);
 const release=await current(db,country);if(!release)return {country,page,revision:0,sections:{},source:'hq'};
 const selected=centerSections(release.policy).filter(k=>byPage(page).includes(k));const layouts715=Object.fromEntries(Object.entries(release.policy.layouts715||{}).filter(([k])=>byPage(page).includes(k)));const hqSections=Object.keys(layouts715).filter(k=>!selected.includes(k));if(!selected.length&&!hqSections.length)return {country,page,revision:release.revision,sections:{},source:'hq'};
 const activation=rows(await db('igdc_center_activation_v1',{country:'eq.'+country,select:'country,revision,enabled',limit:'2'}),1)[0];
 if(activation&&(!Activation.rowValid(activation)||activation.country!==country))throw fail('국가 가동 설정 불일치');
 const active=activation?.enabled===true&&activation.revision===release.activation_revision;
 const collected=active?await collect(db,country,selected):{};
 const [latest,checkedRows]=await Promise.all([current(db,country),db('igdc_center_activation_v1',{country:'eq.'+country,select:'country,revision,enabled',limit:'2'})]);const checked=rows(checkedRows,1)[0];
 if(!latest||latest.revision!==release.revision||latest.activation_revision!==release.activation_revision||latest.draft_revision!==release.draft_revision||JSON.stringify(latest.policy)!==JSON.stringify(release.policy)||!sameActivation(checked,activation))throw fail('공개 설정 변경 · 새로고침 필요',409);
 const sections={};for(const key of selected){const value=collected[key];sections[key]=active&&value?.complete?value.cards:[];}for(const key of hqSections)sections[key]=[];
 const mixedSections=(release.policy.mixedSections||[]).filter(k=>selected.includes(k));return {country,page,revision:release.revision,source:'center',sections,...(mixedSections.length?{mixedSections}:{}),...(Object.keys(layouts715).length?{layouts715}:{}),...(hqSections.length?{hqSections}:{})};
}
module.exports={TABLE,MARKET,PAGES,keys,byPage,centerSections,validRelease,current,configuration,prepare,delivery,sectionCards,publicCard,sameActivation,capacity};
