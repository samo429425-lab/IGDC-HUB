"use strict";
/* Offline, read-only release evidence. Never publishes to third parties. */
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const manifest=require('../maru-media-player-update.json').windows;
function releaseInfo(m=manifest){
 if(!m||!/^\d+(?:\.\d+){1,3}$/.test(m.latestVersion)||!Number.isSafeInteger(m.latestBuild)||m.latestBuild<=0||!/^([a-f0-9]{64})$/i.test(m.sha256)||m.fileName!=='maru-media-player-setup.exe'||m.downloadPage!=='https://igdcglobal.com/maru-windows-upgrade')throw Error('INVALID_RELEASE_MANIFEST');
 return {version:m.latestVersion,build:m.latestBuild,fileName:m.fileName,expectedSha256:m.sha256.toLowerCase(),officialDownload:m.downloadPage};
}
async function prepare(file,m=manifest){
 const release=releaseInfo(m);let local=null;
 if(file){const stat=fs.statSync(file);if(!stat.isFile()||stat.size<=0)throw Error('INSTALLER_FILE_REQUIRED');const hash=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))hash.update(chunk);const actual=hash.digest('hex');local={bytes:stat.size,sha256:actual,hashMatches:actual===release.expectedSha256};}
 return {schema:'maru-distribution-readiness-v1',release,localInstaller:local,state:local?.hashMatches?'hash-matched-review-required':local?'hash-mismatch-blocked':'installer-required',published:false,canSubmitAutomatically:false,remainingChecks:['Verify official download resolves to the identical installer bytes','Verify Authenticode publisher and certificate on Windows','Confirm supported payload architecture, installer technology, silent install/uninstall switches and upgrade behavior on Windows','Confirm redistribution rights and publisher identity','Generate and validate WinGet manifest with Microsoft tooling; submit for review only after approval'],channels:[{name:'WinGet',url:'https://learn.microsoft.com/en-us/windows/package-manager/package/',state:'not-submitted'},{name:'Google Play',url:'https://play.google.com/store/apps/details?id=com.maru.mediaplayer',state:'listing-reference-only'}],note:'Local hash equality is not a signature check, installation test or external approval. No secrets, downloads or network writes.'};
}
if(require.main===module)prepare(process.argv[2]).then(r=>{console.log(JSON.stringify(r,null,2));if(r.state!=='hash-matched-review-required')process.exitCode=2;}).catch(e=>{console.error('Release readiness failed:',e.code||e.message);process.exitCode=1;});
module.exports={releaseInfo,prepare};
