import fs from 'fs';import {C} from './config.mjs';import {rpc} from './indexer.mjs';
const raw=JSON.parse(fs.readFileSync('data/raw_logs.json'));
const nm=Object.fromEntries(Object.entries(C).map(([k,v])=>[v.toLowerCase(),k]));
const seen={};
for(const l of raw){const k=nm[l.address]+l.topics[0].slice(0,10);if(seen[k])continue;seen[k]=l.transactionHash;}
const sels=new Set();const out=[];
for(const [k,h] of Object.entries(seen)){const tx=await rpc('eth_getTransactionByHash',[h]);out.push([k,tx.to,tx.input.slice(0,10),tx.input.length]);sels.add(tx.input.slice(0,10));}
const r=await (await fetch('https://api.openchain.xyz/signature-database/v1/lookup?function='+[...sels].join(',')+'&filter=true')).json().catch(e=>({}));
for(const o of out)console.log(o.join(' '),r?.result?.function?.[o[2]]?.[0]?.name);
// bound event data dist
const B=raw.filter(l=>l.topics[0].startsWith('0xffd67fa4'));const d={};for(const l of B){const w=BigInt('0x'+l.data.slice(2,66)).toString();d[w]=(d[w]||0)+1}console.log('bound w0',d);
const ref=new Set(B.map(l=>l.topics[1]));console.log('unique users',ref.size,'of',B.length);
for(const t of ['0xd9cb1e27','0xa60da633','0x179fdf7e','0xa17a1be1','0x5cfc8714','0x966c160e']) for(const l of raw.filter(l=>l.topics[0].startsWith(t))) console.log(t,l.topics.slice(1).map(x=>x.slice(26)).join(' '),'|',(l.data.slice(2).match(/.{64}/g)||[]).map(w=>BigInt('0x'+w).toString()).join(' '));
