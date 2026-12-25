'use strict';
// Tests inspect the actual extension distributed by the current admin page,
// not an external development directory which is absent in a fresh checkout.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
function read(name){
 const root=path.resolve(__dirname,'..'),html=fs.readFileSync(path.join(root,'distribution-center/index.html'),'utf8');
 const candidates=[...html.matchAll(/downloads\/(IGDC_Browser_\d+\.zip)/g)].map(m=>m[1]);
 if(!candidates.length)throw Error('Browser download not referenced');
 const zip=fs.readFileSync(path.join(root,'distribution-center/downloads',candidates.sort((a,b)=>Number(b.match(/\d+/)[0])-Number(a.match(/\d+/)[0]))[0]));
 let end=zip.length-22;while(end>=Math.max(0,zip.length-65557)&&zip.readUInt32LE(end)!==0x06054b50)end--;
 if(end<Math.max(0,zip.length-65557))throw Error('ZIP directory missing');
 let off=zip.readUInt32LE(end+16);
 for(let i=0;i<zip.readUInt16LE(end+10);i++){
  if(zip.readUInt32LE(off)!==0x02014b50)throw Error('Invalid ZIP directory');
  const method=zip.readUInt16LE(off+10),size=zip.readUInt32LE(off+20),length=zip.readUInt16LE(off+28),extra=zip.readUInt16LE(off+30),comment=zip.readUInt16LE(off+32),start=zip.readUInt32LE(off+42),entry=zip.subarray(off+46,off+46+length).toString();
  if(entry===name){if(zip.readUInt32LE(start)!==0x04034b50)throw Error('Invalid ZIP member');const pos=start+30+zip.readUInt16LE(start+26)+zip.readUInt16LE(start+28),bytes=zip.subarray(pos,pos+size);if(method===0)return bytes.toString('utf8');if(method===8)return zlib.inflateRawSync(bytes).toString('utf8');throw Error('Unsupported ZIP compression');}
  off+=46+length+extra+comment;
 }
 throw Error('ZIP member missing: '+name);
}
module.exports={read};
