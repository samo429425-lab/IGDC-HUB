'use strict';
const {publicOptions}=require('../../../distribution-center/wholesale80-core');
function publicOptionsWithQuantity(details){const result=publicOptions(details);if(result.state==='standard'||!result.rows.length)return result;const enabled=details.variants.filter(x=>x.enabled===true);if(enabled.length!==result.rows.length)return {state:'option_review_required',rows:[]};return {...result,rows:result.rows.map((row,i)=>({...row,recorded_stock:enabled[i].stock}))};}
module.exports={publicOptions:publicOptionsWithQuantity};
