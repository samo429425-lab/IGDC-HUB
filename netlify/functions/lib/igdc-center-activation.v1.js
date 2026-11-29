'use strict';
const Center=require('./distribution-center-core');
const Config=require('./distribution-center-db-config');
const TABLE='igdc_center_activation_v1';
const fail=Center.error;
const validCountry=x=>typeof x==='string'&&Center.countries.has(x);
function rowValid(row){return row&&validCountry(row.country)&&typeof row.enabled==='boolean'&&Number.isSafeInteger(row.revision)&&row.revision>=1&&row.revision<2147483647;}
async function store(params,method='GET',body){const {url,key}=Config.resolve();const r=await fetch(`${url}/rest/v1/${TABLE}?${new URLSearchParams(params)}`,{method,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(5000),redirect:'error'});if(!r.ok)throw fail(r.status===409?409:503,'유통센터 운영 설정 저장소 확인 필요');return r.json();}
async function read(countries,db=store){if(!Array.isArray(countries)||!countries.length||countries.length>249||countries.some(x=>!validCountry(x)))throw fail(400,'국가 범위 확인 필요');const unique=[...new Set(countries)];const rows=await db({country:'in.('+unique.join(',')+')',select:'country,enabled,revision',limit:String(unique.length+1)});if(!Array.isArray(rows)||rows.length>unique.length)throw fail(503,'운영 설정 응답 오류');const out=new Map();for(const row of rows){if(!rowValid(row)||!unique.includes(row.country)||out.has(row.country))throw fail(503,'운영 설정 불일치');out.set(row.country,row);}return out;}
// Existing approved grants remain usable until HQ explicitly disables their market.
// A draft front-source setting is never an activation or publication authorization.
async function filterScope(scope,requested,db=store){const rules=await read(scope.countries,db);const countries=scope.countries.filter(x=>rules.get(x)?.enabled!==false);const explicit=requested!==undefined&&requested!==null&&requested!=='';const country=explicit?scope.country:(countries.includes(scope.country)?scope.country:countries[0]);if(!country||!countries.includes(country))throw fail(403,'해당 국가 유통센터 운영이 중지되었습니다.');return {...scope,country,countries};}
function describe(country,row){return {country,enabled:row?.enabled??true,configured:!!row,revision:row?.revision??0,frontChanged:false,publicAccessControlled:true,releaseRevisionReapprovalRequired:true};}
module.exports={TABLE,store,read,filterScope,describe,validCountry,rowValid};
