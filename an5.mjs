import fs from 'fs';import {C} from './config.mjs';import {rpc} from './indexer.mjs';
const raw=JSON.parse(fs.readFileSync('data/raw_logs.json'));
const nm=Object.fromEntries(Object.entries(C).map(([k,v])=>[v.toLowerCase(),k]));
const T='0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const out=raw.filter(l=>l.topics[0]==T&&nm['0x'+l.topics[1].slice(26)]&&['SUB','BIND','WD','STAKE','BUY'].includes(nm['0x'+l.topics[1].slice(26)])&&l.topics[2].slice(26)!='3a2bbf36955b0ef759dc3118d52958e62fe8115b');
const m={};
for(const l of out){const tx=await rpc('eth_getTransactionByHash',[l.transactionHash]);const k=nm[l.address]+' from '+nm['0x'+l.topics[1].slice(26)]+' sel '+tx.input.slice(0,10)+' to '+tx.to;(m[k]??=[]).push(Number(BigInt(l.data))/1e18);}
for(const [k,v] of Object.entries(m))console.log(k,v.length,v.reduce((a,b)=>a+b,0));
// node purchase tx sample input
