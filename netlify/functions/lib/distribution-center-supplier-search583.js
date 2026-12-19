'use strict';
// Pure, bounded supplier discovery planning; no web calls, stored plans or commerce writes.
const L=require('./distribution-center-supplier-leads582');
const groupTerms=Object.freeze({
 beauty:['뷰티','화장품','미용','스킨케어'],
 fashion:['패션','의류','신발','운동화','러닝화','로드 러닝화','풋웨어','구두','스니커즈','shoes','sneakers','footwear'],
 outdoor:['신발','운동화','러닝화','풋웨어','shoes','footwear','아웃도어','캠핑','스포츠','레저','등산'],
 digital:['디지털','가전','소형가전','전자','전자제품'],
 daily:['생활','생필품','생활용품','잡화','문구'],
 food:['식품','식자재','농수축산','농산물','축산','수산'],
 living:['리빙','주방','가구','인테리어','밀폐용기'],
 other:['기타']
});
const aliases=Object.freeze([
 ['나이키','nike'],['아디다스','adidas'],['뉴발란스','new balance','newbalance'],['컨버스','converse'],['푸마','puma'],['리복','reebok'],['우포스','oofos'],
 ['운동화','러닝화','로드 러닝화','신발','스니커즈','shoes','sneakers','footwear'],['소형가전','디지털','가전','전자제품','전자'],['생활용품','생필품','생활','잡화'],['뷰티','미용','화장품']
]);
const norm=s=>typeof s==='string'?s.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim():'';
const exactKey=s=>norm(s).replace(/[\s_.-]+/g,'');
const validText=(x,max)=>typeof x==='string'&&x.length<=max&&!/[\x00-\x1f\x7f<>]/.test(x);
const modeSet=new Set(['zero','prepay','all']);
const routeLabels={dropship_marketplace:'위탁도매',supplier_matching:'공급사 매칭',contract_quote:'기업 계약견적',clearance:'재고·이월 조달',brand_distribution:'브랜드 유통',open_marketplace:'오픈 도매'};
function termMatches(term,fields){
 const t=norm(term);if(!t)return true;
 if(fields.some(x=>norm(x).includes(t)))return true;
 // Expand only complete alias terms, not arbitrary substrings of a model code.
 const set=aliases.find(g=>g.some(x=>exactKey(x)===exactKey(t)));
 return !!set&&set.some(a=>fields.some(v=>norm(v).includes(norm(a))));
}
function directoryMatches(row,query){
 if(!validText(query,100))return false;
 const lead=row.research_lead;
 const fields=[row.name,row.type,row.categories,row.address,lead?.categories,lead?.contacts?.address,lead?.website,...(lead?.brands||[])].filter(x=>typeof x==='string');
 const q=norm(query);
 if(!q)return true;
 if(termMatches(q,fields))return true;
 // Preserve all-term matching; protect full multi-token brand names.
 const parts=q.split(' ');
 for(let i=0;i<parts.length-1;i++){const pair=parts[i]+' '+parts[i+1];if(aliases.some(g=>g.some(x=>norm(x)===pair))){parts.splice(i,2,pair);}}
 return parts.every(t=>termMatches(t,fields));
}
function brandMatches(brand,lead){const k=exactKey(brand);if(!k)return false;const set=aliases.find(g=>g.slice(0,1).some(x=>!['운동화','소형가전','생활용품','뷰티'].includes(x))&&g.some(x=>exactKey(x)===k));const ids=new Set([k,...(set||[]).map(exactKey)]);return (lead.brands||[]).some(b=>ids.has(exactKey(b)));}
function categoryMatches(group,lead){return (groupTerms[group]||[]).some(t=>termMatches(t,[lead.categories]));}
function routeState(lead,mode){
 if(lead.freshness!=='recheck_with_operator')return 'source_recheck';
 if((lead.cautions||[]).some(x=>['mixed_origin','domestic_dispatch_recheck'].includes(x)))return 'domestic_dispatch_recheck';
 if(mode==='zero'&&lead.funding_hint==='prepayment_indicated')return 'prepayment_likely';
 return 'trade_terms_recheck';
}
function plan({group,brand='',model='',mode='zero',limit=20}={}, {now=Date.now(),isHeld=()=>false}={}){
 const base={schema:'igdc.supplier-research-plan/1',revision:583,country:'KR',read_only:true,order_allowed:false,payment_allowed:false,publish_allowed:false,purchase_allowed:false,price_verified:false,live_search_performed:false,trade_verified:false};
 if(!Object.hasOwn(groupTerms,group)||!validText(brand,100)||!validText(model,100)||!modeSet.has(mode)||!Number.isSafeInteger(limit)||limit<1||limit>40)return {...base,state:'invalid_scope',rows:[]};
 const rows=[],excluded=[];
 for(const lead of L.catalog({now})){
  const exact=brandMatches(brand,lead),category=categoryMatches(group,lead);
  if(!exact&&!category)continue;
  if(isHeld(lead.name,lead.website)){excluded.push({id:lead.id,reason:'supplier_risk_hold'});continue;}
  const state=routeState(lead,mode);
  // Priority means review sequence, not seller rank, stock or price competitiveness.
  const review_priority=state==='source_recheck'?4:state==='prepayment_likely'?3:state==='domestic_dispatch_recheck'?2:1;
  rows.push({id:lead.id,name:lead.name,website:lead.website,lane:lead.lane,lane_label:routeLabels[lead.lane],match:exact?'brand_claim_reference':'category_reference',model_verified:false,requested_model:model||null,state,review_priority,checks:['business_identity','authorized_supply_rights','domestic_stock_and_dispatch','exact_product_variant','actual_net_purchase_cost','shipping_and_tax','settlement_timing','stock_and_moq','returns_and_refund','channel_resale_rights'],price_verified:false,funding_verified:false,eligible_for_sale:false,contract_verified:false,purchase_allowed:false,publish_allowed:false});
 }
 rows.sort((a,b)=>a.review_priority-b.review_priority||Number(b.match==='brand_claim_reference')-Number(a.match==='brand_claim_reference')||a.id.localeCompare(b.id));
 return {...base,state:rows.length?'manual_review_candidates':'no_matching_public_reference',group,brand,model,mode,total:rows.length,rows:rows.slice(0,limit),excluded,truncated:rows.length>limit,brand_match_count:rows.filter(r=>r.match==='brand_claim_reference').length,rank_policy:'review_order_not_supplier_price_rank'};
}
module.exports={plan,directoryMatches,brandMatches,categoryMatches,groupTerms,routeLabels};
