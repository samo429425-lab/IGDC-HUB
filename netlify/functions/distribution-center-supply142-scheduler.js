 'use strict';
const W=require('./lib/distribution-center-supply142-watch');
const T=require('./lib/distribution-center-price253');
exports.config={schedule:'47 * * * *'};
exports.handler=async e=>{try{const cfg=W.config();const jobs=await Promise.allSettled([cfg.enabled?W.run({store:W.storeFor(e)}):{state:'disabled'},process.env.DCENTER_SUPPLY253_WATCH_ENABLED==='true'?T.run({store:T.storeFor(e)}):{state:'disabled'}]);const d={...(jobs[0].status==='fulfilled'?jobs[0].value:{state:'watch_failed'}),targeted253:jobs[1].status==='fulfilled'?jobs[1].value:{state:'watch_failed'}};return {statusCode:200,body:JSON.stringify(d)};}catch{return {statusCode:503,body:JSON.stringify({state:'watch_failed'})};}};
