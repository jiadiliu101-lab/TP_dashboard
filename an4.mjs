import fs from 'fs';import {ethers} from 'ethers';
const raw=JSON.parse(fs.readFileSync('data/raw_logs.json'));
const p=new ethers.JsonRpcProvider('https://bsc-rpc.publicnode.com',56,{staticNetwork:true});
const w=l=>(l.data.slice(2).match(/.{64}/g)||[]).map(x=>BigInt('0x'+x));
const S=raw.filter(l=>l.topics[0].startsWith('0x15c9204a'));const d={};for(const l of S){const v=w(l);const k=v.slice(0,4).map(x=>x>10n**15n?Number(x)/1e18:Number(x)).join(',');d[k]=(d[k]||0)+1}console.log('sub fields',d);
const R=raw.filter(l=>l.topics[0].startsWith('0x9e049ed6'));const r={};for(const l of R){const v=w(l);const k=v[0]+':'+Number(v[1])/1e18;r[k]=(r[k]||0)+1}console.log('refreward level:amt',r);
const F=raw.filter(l=>l.topics[0].startsWith('0x9695c0b6'));const f={};for(const l of F){const k=Number(w(l)[0])/1e18;f[k]=(f[k]||0)+1}console.log('9695',f);
const G=raw.filter(l=>l.topics[0].startsWith('0x4b113284'));console.log('4b11 first/last',w(G[0]).map(String),w(G.at(-1)).map(String));
const u='0xd0a4fc08bc84b8e129b1a443ca87efab78177681';const pad=u.slice(2).padStart(64,'0');
for(const f of ['userStats(address)','teamCount(address)','teamVolume(address)','validDirects(address)','referrerOf(address)','claimedOf(address)','pendingUSDT(address)','hasSubscribed(address)','inPool(address)','isShareholder(address)','userClaimCount(address)']){
 for(const [n,a] of [['SUB','0x35FD482B1A2d73eF0ae494fC2E54973Fa3956B15'],['BIND','0xaA9DAb319B719F660FD0564c56DD316c00005408']]){
 try{const r=await p.call({to:a,data:ethers.id(f).slice(0,10)+pad});console.log(n,f,r.slice(2).match(/.{64}/g).map(x=>BigInt('0x'+x).toString()).join(' '))}catch(e){}}}
