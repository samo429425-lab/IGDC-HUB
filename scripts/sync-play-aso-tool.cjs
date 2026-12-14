"use strict";
// Run after an approved change to playASO.futureApps or the ASO module.
// Rebuilds only the local offline tool's embedded code and safe configuration.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),file=path.join(root,'admin/play-aso.html');
const config=require(path.join(root,'netlify/functions/data/igdc-maru-organic-search.config.json'));
const aso=require(path.join(root,'netlify/functions/lib/igdc-play-aso.v1.js'));
aso.overview(config); // fail closed on incomplete app registration
const source=fs.readFileSync(path.join(root,'netlify/functions/lib/igdc-play-aso.v1.js'),'utf8');
if(/<\/script/i.test(source))throw Error('Invalid embedded source');
const safe=JSON.stringify({locales:config.locales,playerTerms:config.playerTerms,playASO:config.playASO}).replace(/</g,'\\u003c');
const old=fs.readFileSync(file,'utf8'),start=old.indexOf('<script>'),tail=old.indexOf('\nconst ASO=globalThis.IGDCPlayASO,');
if(start<0||tail<start||old.indexOf('<script>',start+8)!==-1)throw Error('Local tool markers missing');
const result=old.slice(0,start+8)+source+'\nconst CONFIG='+safe+';'+old.slice(tail);
if(result!==old){const tmp=file+'.tmp';fs.writeFileSync(tmp,result);fs.renameSync(tmp,file);}
console.log('ASO local tool synchronized: '+aso.VERSION);
