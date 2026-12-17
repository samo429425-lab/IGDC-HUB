'use strict';
// Operator evidence interchange and cash-cost scenarios. Never changes product, plan, stock or payment.
(function(root){
 const C=typeof module==='object'&&module.exports?require('./competition451-core'):root.DCenterCompetition451;
 const E=typeof module==='object'&&module.exports?require('./competition454-evidence'):root.DCenterCompetition454Evidence;
 const norm=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
 const money=(v,min=0)=>Number.isSafeInteger(v)&&v>=min&&v<=1e9;
 const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
 const allowed=['kind','channel','seller','source','at','expires_at','brand','model','gtin','supply_type','option','currency','region','quantity','condition','in_stock','tax_included','unconditional','identity_confirmed','shipping_confirmed','operator_confirmed','payment','domestic_stock','supplier_review_confirmed','resale_permission','direct_shipping','no_advance_confirmed','price','shipping','extra'];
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
 // With percentage fees, find the first feasible integer amount; fee rounding cannot be ignored.
 function minimumPrice(fixed,rate,margin,contribution=0){const den=10000-rate-margin;if(den<=0)return null;const need=Math.max(1,Math.ceil(fixed*10000/den),Math.ceil((fixed+contribution)*10000/(10000-rate)));if(!Number.isSafeInteger(need)||need>1e9)return null;for(let n=need;n<=Math.min(1e9,need+10000);n++){const profit=n-fixed-Math.ceil(n*rate/10000);if(profit>=contribution&&profit*10000>=n*margin)return n;}return null;}
 function economics(q,x){if(!q||!money(q.total,1)||!x||!money(x.sale_total,1)||!money(x.transaction_cost)||!money(x.other_cost)||!money(x.tax_reserve)||!money(x.minimum_allowed_sale)||x.floor_checked!==true||!integer(x.target_margin_bps,0,9999))return {state:'missing_conditions',scenario_only:true};
  const fixed=allocate(x),rate=x.transaction_fee_bps??0;if(!fixed||!integer(rate,0,9999)||rate+x.target_margin_bps>=10000)return {state:'missing_conditions',scenario_only:true};
  const staticCost=q.total+x.transaction_cost+x.other_cost+x.tax_reserve+fixed.allocated_per_order,fee=Math.ceil(x.sale_total*rate/10000),total=staticCost+fee;
  const profit=x.sale_total-total,required=minimumPrice(staticCost,rate,x.target_margin_bps);if(required===null)return {state:'missing_conditions',scenario_only:true};
  return {state:x.sale_total<x.minimum_allowed_sale?'supplier_price_policy_hold':profit<0?'negative_contribution':profit*10000<x.sale_total*x.target_margin_bps?'target_margin_not_met':'scenario_meets_target',scenario_only:true,net_profit_verified:false,price_write_allowed:false,allocated_per_order:fixed.allocated_per_order,total_cash_cost:total,static_cash_cost:staticCost,variable_fee:fee,transaction_fee_bps:rate,contribution:profit,contribution_margin_pct:Math.round(profit/x.sale_total*10000)/100,minimum_sale_for_target:Math.max(required,x.minimum_allowed_sale)};
 }
 // Calculate the feasible sale interval from explicitly recorded per-order costs.
 // Fixed cash fee assumptions must be rechecked against the chosen selling price.
 function recommendSale(q,market,x,minimumContribution=1){
  const hold=state=>({state,scenario_only:true,price_write_allowed:false,publish_allowed:false});
  if(!market||!money(market.total,1)||!money(minimumContribution,1))return hold('missing_conditions');
  const upper=market.total-1;if(upper<1)return hold('no_competitive_price');
  const e=economics(q,{...x,sale_total:upper});if(e.state==='missing_conditions')return hold(e.state);
  const lower=minimumPrice(e.static_cash_cost,e.transaction_fee_bps,x.target_margin_bps,minimumContribution);if(lower===null)return hold('no_competitive_price');let bounded=Math.max(lower,x.minimum_allowed_sale);while(bounded<=upper&&bounded<Math.max(lower,x.minimum_allowed_sale)+10000){const profit=bounded-e.static_cash_cost-Math.ceil(bounded*e.transaction_fee_bps/10000);if(profit>=minimumContribution&&profit*10000>=bounded*x.target_margin_bps)break;bounded++;}
  if(!money(bounded,1)||bounded>upper)return hold('no_competitive_price');
  const quote=economics(q,{...x,sale_total:bounded});
  if(quote.state!=='scenario_meets_target'||quote.contribution<minimumContribution)return hold('no_competitive_price');
  return {...hold('competitive_range_review'),minimum_sale:bounded,maximum_sale:upper,recommended_sale:bounded,contribution:quote.contribution,margin_pct:quote.contribution_margin_pct,market_total:market.total,fixed_fee_assumption:e.transaction_fee_bps===0,transaction_fee_bps:e.transaction_fee_bps};
 }
 // Compare cash contribution under equal sale amount, quantity and period; different software costs are not product prices.
 function operatingComparison(lane,igdc,external){if(!lane?.comparison||!lane.igdc||!lane.compared_against||!igdc||!external||igdc.sale_total!==external.sale_total||igdc.months!==external.months||igdc.units_per_month!==external.units_per_month||igdc.target_margin_bps!==external.target_margin_bps)return {state:'noncomparable_scenario',scenario_only:true};const a=economics(lane.igdc,igdc),b=economics(lane.compared_against,external);if(a.state==='missing_conditions'||b.state==='missing_conditions'||a.state==='supplier_price_policy_hold'||b.state==='supplier_price_policy_hold')return {state:'conditions_hold',scenario_only:true};return {state:'recorded_scenario_comparison',scenario_only:true,independently_verified:false,igdc:a,external:b,difference:b.total_cash_cost-a.total_cash_cost};}
 function report(row,option,quotes,now=Date.now()){const r=C.review(row,{option,quotes},now),e=E.evidence(row);return {...r,public_platform_evidence:e,quote_input:pack(row,option,quotes,now),limitations:[...r.limitations,'public_documentation_not_live_account','public_display_leads_not_usable_quotes','software_subscription_cost_separate']};}
 const api={pack,unpack,allocate,economics,recommendSale,operatingComparison,report};if(typeof module==='object'&&module.exports)module.exports=api;else root.DCenterCompetition455=api;
})(typeof window==='undefined'?globalThis:window);
