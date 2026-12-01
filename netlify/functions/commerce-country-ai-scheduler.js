"use strict";
const Automation = require("./lib/commerce-country-automation.v1");
function json(statusCode,body){return{statusCode,headers:{"content-type":"application/json; charset=utf-8","cache-control":"private, no-store, max-age=0"},body:JSON.stringify(body)};}
const Guard=require('./lib/commerce-scheduler-db-guard.v1');
exports.config={schedule:"4,9,14,24,29,34,44,49,54 * * * *"};
exports.handler=async function(event){
  const deadline=Date.now()+22000;
  try{const result=await Guard.run('ai',()=>Automation.schedulerRun(event||{},{deadline}));return json(result&&result.ok===false?503:200,result);}
  catch(error){return json(500,{ok:false,version:Automation.VERSION,error:String(error&&error.message||error)});}
};
