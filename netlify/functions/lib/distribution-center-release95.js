'use strict';
// Release separation: never use the production database for test confirmation.
const DB=require('./distribution-center-db-config');
const siteId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
// Netlify CONTEXT is build-only; use explicit Functions-scoped setting and runtime SITE_ID.
function isolatedSite(env){return env.DCENTER_RELEASE_CONTEXT==='isolated-test'&&siteId(env.SITE_ID)&&siteId(env.DCENTER_TEST_SITE_ID)&&siteId(env.DCENTER_PRODUCTION_SITE_ID)&&env.SITE_ID===env.DCENTER_TEST_SITE_ID&&env.SITE_ID!==env.DCENTER_PRODUCTION_SITE_ID;}
function testGate(env=process.env){
 if(env.DCENTER_TOSS_TEST_CONFIRM_ENABLED!=='true')return 'test_confirmation_disabled';
 if(!isolatedSite(env))return 'isolated_test_site_required';
 if(env.DCENTER_TOSS_READ_MODE!=='test'||!/^test_sk_[A-Za-z0-9_-]{10,200}$/.test(env.DCENTER_TOSS_READ_SECRET||'')||! /^[A-Za-z0-9_-]{1,100}$/.test(env.DCENTER_TOSS_READ_MID||''))return 'test_pg_configuration_required';
 try{
  const actual=DB.resolve(env);
  if(actual.source!=='dedicated')return 'dedicated_test_db_required';
  const expected=new URL(env.DCENTER_TEST_DB_EXPECTED_URL||'');
  if(expected.protocol!=='https:'||expected.username||expected.password||expected.search||expected.hash||expected.pathname!=='/'||expected.origin!==actual.url)return 'test_db_pin_mismatch';
  // Require explicit production DB identity, different from the test target.
  const production=new URL(env.DCENTER_PRODUCTION_DB_EXPECTED_URL||'');
  if(production.protocol!=='https:'||production.username||production.password||production.search||production.hash||production.pathname!=='/'||production.origin===actual.url)return 'production_db_separation_required';
  if(env.GSLOT_SUPABASE_URL){const gslot=new URL(env.GSLOT_SUPABASE_URL);if(gslot.protocol!=='https:'||gslot.username||gslot.password||gslot.search||gslot.hash||gslot.pathname!=='/')return 'existing_igdc_db_identity_unconfirmed';if(gslot.origin===production.origin)return 'existing_igdc_db_points_to_production';}
 }catch{return 'test_db_identity_unconfirmed';}
 return 'test_isolation_configured';
}
function widgetConfig(env=process.env){
 if(testGate(env)!=='test_isolation_configured')return null;
 const client=env.DCENTER_TOSS_TEST_WIDGET_CLIENT||'',key=env.DCENTER_TOSS_TEST_WIDGET_SECRET||'';
 if(!/^test_gck_[A-Za-z0-9_-]{10,200}$/.test(client)||!/^test_gsk_[A-Za-z0-9_-]{10,200}$/.test(key))return null;
 return {client,key,mid:env.DCENTER_TOSS_READ_MID,mode:'test'};
}
const flags=Object.freeze({live_execution:false,payment_allowed:false,payout_allowed:false,order_allowed:false,dispatch_allowed:false,platform_funding_allowed:false});
const present=(env,k)=>typeof env[k]==='string'&&env[k].trim().length>0;
const configured=(env,ks)=>ks.every(k=>present(env,k))?'configured_not_tested':ks.some(k=>present(env,k))?'partial_configuration':'not_configured';
function readiness(env=process.env){
 const db=DB.status(env), rows=[];
 const add=(id,status)=>rows.push({id,status});
 add('database_configuration',db.configured?'configured_not_tested':db.code||'not_configured');
 add('ownerclan',configured(env,['DCENTER_OWNERCLAN_TOKEN']));
 const domesin=configured(env,['DCENTER_DOMESIN_KEY','DCENTER_DOMESIN_MEMBER']);
 add('domesin',domesin==='configured_not_tested'&&env.DCENTER_DOMESIN_HTTPS_CONFIRMED!=='true'?'https_confirmation_required':domesin);
 add('specialoffer',configured(env,['DCENTER_SPECIALOFFER_API_KEY']));
 add('naver_demand',configured(env,['DCENTER_NAVER_AD_CUSTOMER','DCENTER_NAVER_AD_API_KEY','DCENTER_NAVER_AD_SECRET']));
 add('market_evidence',configured(env,['DCENTER_MARKET_EXPORTS_V87']));
 const pg=configured(env,['DCENTER_TOSS_READ_SECRET','DCENTER_TOSS_READ_MID']);
 const mode=env.DCENTER_TOSS_READ_MODE||'test';
 add('pg_read',pg==='configured_not_tested'&&(!['test','live'].includes(mode)||!new RegExp('^'+mode+'_sk_[A-Za-z0-9_-]{10,200}$').test(env.DCENTER_TOSS_READ_SECRET)||! /^[A-Za-z0-9_-]{1,100}$/.test(env.DCENTER_TOSS_READ_MID))?'invalid_configuration':pg);
 add('test_confirmation',testGate(env));
 add('test_widget',widgetConfig(env)?'configured_not_tested':'isolated_widget_configuration_required');
 for(const id of ['consumer_checkout','order_specific_funding','payout_execution','supplier_dispatch','shipment_sync','refund_execution','external_market_write'])add(id,'not_implemented_or_not_verified');
 return {schema:'igdc.release95/1',country:'KR',context:isolatedSite(env)?'isolated-test':'not_verified_as_isolated',rows,...flags};
}
module.exports={testGate,widgetConfig,readiness,flags};
