'use strict';
(function(root){
 function parseSources(raw,kind='supplier'){
  const kinds=new Set(['supplier','brand','manufacturer']);
  if(!kinds.has(kind)||typeof raw!=='string'||raw.length>24000)throw Error('목록 형식 또는 크기 확인');
  const input=raw.replace(/^\uFEFF/,'').trim();if(!input)throw Error('업체 목록 입력 필요');
  let items;if(input.startsWith('[')||input.startsWith('{')){const data=JSON.parse(input);items=Array.isArray(data)?data:data&&Array.isArray(data.suppliers)?data.suppliers:null;}else items=input.split(/\r?\n/).filter(x=>x.trim());
  if(!Array.isArray(items)||!items.length||items.length>20)throw Error('업체 1~20개 목록을 입력하세요.');
  const result=[],seen=new Set();
  for(const item of items){const k=typeof item==='string'?kind:item?.type||kind;let v=typeof item==='string'?item:item?.url||item?.name;if(!kinds.has(k)||typeof v!=='string'||!(v=v.trim())||v.length>2048||/[\x00-\x1f\x7f]/.test(v))throw Error('업체명·주소·유형 확인');
   if(/^[a-z][a-z0-9+.-]*:/i.test(v)){const u=new URL(v);if(u.protocol!=='https:'||u.username||u.password||u.port||!u.hostname.includes('.')||/^(?:\d+(?:\.\d+){3}|\[)/.test(u.hostname)||/\.(?:local|internal|localhost|test|invalid|lan|home)$/i.test(u.hostname))throw Error('공식 공개 HTTPS 주소만 허용');u.hash='';v=u.href;}
   const key=JSON.stringify([k,v.startsWith('https://')?v:v.normalize('NFKC').toLowerCase()]);if(!seen.has(key)){seen.add(key);result.push({kind:k,value:v});}
  }return result;
 }
 function checkpointKey(identity,country,hq){return /^[a-f0-9]{64}$/.test(identity||'')&&/^[A-Z]{2}$/.test(country||'')?'igdc888:research:'+identity+':'+country+':'+(hq?'hq':'center'):null;}
 function checkpoint(entries,saved,group,now=Date.now()){
  const list=[];for(const e of entries){if(!e?.row?.key||!e.origin||!e.display||!e.product||!e.condition)continue;const {token,epoch,...origin}=e.origin;list.push({...e,origin});if(list.length>=500)break;}
  const data={version:1,time:now,group,entries:list,saved:[...saved].slice(0,1000)};
  // Bounds protect the shared sessionStorage quota. No auth credentials or order details are serialized.
  while(list.length&&JSON.stringify(data).length>1000000)list.pop();
  return data;
 }
 function restore(data,scope,now=Date.now()){
  if(data?.version!==1||!Number.isFinite(data.time)||data.time>now||now-data.time>12*3600*1000||!Array.isArray(data.entries)||data.entries.length>500||!Array.isArray(data.saved)||data.saved.length>1000)return null;
  const entries=data.entries.filter(e=>e?.row?.key&&e?.display?.key&&e?.product&&e?.condition&&e.origin?.country===scope.country&&e.origin?.search===scope.search).map(e=>({...e,origin:{...e.origin,token:scope.token,epoch:scope.epoch}}));
  return {group:data.group,entries,saved:data.saved.filter(x=>typeof x==='string')};
 }
 const api={parseSources,checkpointKey,checkpoint,restore};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DCenter885=api;
})(typeof globalThis!=='undefined'?globalThis:this);
