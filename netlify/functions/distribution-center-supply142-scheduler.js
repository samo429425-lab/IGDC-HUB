 'use strict';
const W=require('./lib/distribution-center-supply142-watch');
exports.config={schedule:'47 */3 * * *'};
exports.handler=async e=>{try{const cfg=W.config();const d=cfg.enabled?await W.run({store:W.storeFor(e)}):{state:'disabled'};return {statusCode:200,body:JSON.stringify(d)};}catch{return {statusCode:503,body:JSON.stringify({state:'watch_failed'})};}};
