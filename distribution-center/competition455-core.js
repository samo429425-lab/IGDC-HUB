'use strict';
// Operator evidence interchange and cash-cost scenarios. Never changes product, plan, stock or payment.
(function(root){
 const C=typeof module==='object'&&module.exports?require('./competition451-core'):root.DCenterCompetition451;
 const E=typeof module==='object'&&module.exports?require('./competition454-evidence'):root.DCenterCompetition454Evidence;
 const norm=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
 const money=(v,min=0)=>Number.isSafeInteger(v)&&v>=min&&v<=1e9;
 const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
 const allowed=['kind','channel','seller','source','at','brand','model','gtin','supply_type','option','currency','region','quantity','condition','in_stock','tax_included','unconditional','identity_confirmed','shipping_confirmed','operator_confirmed','payment','domestic_stock','supplier_review_confirmed','resale_permission','direct_shipping','no_advance_confirmed','price','shipping','extra'];
 function binding(row){return {id:row.id,country:row.country,revision:row.revision,brand:row.record.brand??'',model:row.record.model??'',title:row.record.title,identity:C.identity(row.record)};}
 function pack(row,option,quotes,now=Date.now()){
  if(!C.scope(row)||!norm(option)||option.length>100||!Array.isArray(quotes)||quotes.length>50)return null;
  const clean=[];for(const raw of quotes){if(!C.quote(raw,now)||norm(raw.option)!==norm(option)||!C.matches(row.record,raw))return null;const q={};for(const k of allowed)if(Object.hasOwn(raw,k)&&(typeof raw[k]==='string'||typeof raw[k]==='boolean'||typeof raw[k]==='number'||raw[k]===null))q[k]=k==='source'?C.source(raw[k]):raw[k];if(raw.kind==='retail')for(const k of ['domestic_stock','supplier_review_confirmed','resale_permission','direct_shipping','no_advance_confirmed','supply_type'])delete q[k];clean.push(q);}
  return {schema:'igdc.competitive-quote-input/1',product:binding(row),option:option.trim(),quotes:clean,operator_recorded:true,independently_verified:false};
 }
 function unpack(row,input,now=Date.now()){
  if(!C.scope(row)||input?.schema!=='igdc.competitive-quote-input/1'||!input.product||input.operator_recorded!==true||input.independently_verified!==false)return {ok:false,state:'input_or_scope_invalid'};
  const b=binding(row);if(Object.keys(b).some(k=>JSON.stringify(input.product[k])!==JSON.stringify(b[k])))return {ok:false,state:'product_revision_or_identity_mismatch'};
  const p=pack(row,input.option,input.quotes,now);return p?{ok:true,state:'operator_evidence_imported',option:p.option,quotes:p.quotes}:{ok:false,state:'invalid_or_expired_quotes'};
 }
 // Actual subscription cost is entered separately. No inference from advertised prices, no free plan assumption.
 function allocate(x){if(!x||!money(x.monthly)||!money(x.setup)||!integer(x.months,1,60)||!integer(x.units_per_month,1,1000000))return null;
  const total=x.monthly*x.months+x.setup;return {period_cost:total,period_units:x.units_per_month*x.months,allocated_per_order:Math.ceil(total/(x.units_per_month*x.months)),scenario_only:true};}
 function economics(q,x){if(!q||!money(q.total,1)||!x||!money(x.sale_total,1)||!money(x.transaction_cost)||!money(x.other_cost)||!money(x.tax_reserve)||!money(x.minimum_allowed_sale)||x.floor_checked!==true||!integer(x.target_margin_bps,0,9999))return {state:'missing_conditions',scenario_only:true};
  const fixed=allocate(x);if(!fixed)return {state:'missing_conditions',scenario_only:true};
  const total=q.total+x.transaction_cost+x.other_cost+x.tax_reserve+fixed.allocated_per_order;
  const profit=x.sale_total-total,required=Math.ceil(total*10000/(10000-x.target_margin_bps));
  return {state:x.sale_total<x.minimum_allowed_sale?'supplier_price_policy_hold':profit<0?'negative_contribution':x.sale_total<required?'target_margin_not_met':'scenario_meets_target',scenario_only:true,net_profit_verified:false,price_write_allowed:false,allocated_per_order:fixed.allocated_per_order,total_cash_cost:total,contribution:profit,contribution_margin_pct:Math.round(profit/x.sale_total*10000)/100,minimum_sale_for_target:Math.max(required,x.minimum_allowed_sale)};
 }
 // Compare cash contribution under equal sale amount, quantity and period; different software costs are not product prices.
 function operatingComparison(lane,igdc,external){if(!lane?.comparison||!lane.igdc||!lane.compared_against||!igdc||!external||igdc.sale_total!==external.sale_total||igdc.months!==external.months||igdc.units_per_month!==external.units_per_month||igdc.target_margin_bps!==external.target_margin_bps)return {state:'noncomparable_scenario',scenario_only:true};const a=economics(lane.igdc,igdc),b=economics(lane.compared_against,external);if(a.state==='missing_conditions'||b.state==='missing_conditions'||a.state==='supplier_price_policy_hold'||b.state==='supplier_price_policy_hold')return {state:'conditions_hold',scenario_only:true};return {state:'recorded_scenario_comparison',scenario_only:true,independently_verified:false,igdc:a,external:b,difference:b.total_cash_cost-a.total_cash_cost};}
 function report(row,option,quotes,now=Date.now()){const r=C.review(row,{option,quotes},now),e=E.evidence(row);return {...r,public_platform_evidence:e,quote_input:pack(row,option,quotes,now),limitations:[...r.limitations,'public_documentation_not_live_account','public_display_leads_not_usable_quotes','software_subscription_cost_separate']};}
 const api={pack,unpack,allocate,economics,operatingComparison,report};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterCompetition455=api;
})(typeof window==='undefined'?globalThis:window);
