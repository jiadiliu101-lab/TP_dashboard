import {ethers} from 'ethers';
const p=new ethers.JsonRpcProvider('https://bsc-rpc.publicnode.com',56,{staticNetwork:true});
const C={TP:'0x4ce320F72EEb64949aA6D94BF5c677cE652D5E00',TPES:'0xcB88737F68120C16B820c8fD948c3cB720E51F41',BIND:'0xaA9DAb319B719F660FD0564c56DD316c00005408',SUB:'0x35FD482B1A2d73eF0ae494fC2E54973Fa3956B15',STAKE:'0xe36fbAa9302B1526d34f3e9fBcC39eFbac821956',WD:'0x9f3434f8A9B07c4d0c4112A60A0fa2E273321F8a',BUY:'0xcaa330Ec0Af392E0Db1A08ed2B2D5Da2086ABcEc'};
const fns=['name()','symbol()','totalSupply()','decimals()','owner()','totals()','subscriberCount()','subscriptionCount()','globalStats()','totalUsdt()','refTotal()','getConfig()','releaseInfo()','claimStats()','totalWeight()','tp()','usdt()','binding()','foundation()','orderCount()','totalU()','pair()','router()','qualifiedCount()','tier1Count()','tier2Count()','claimCount()','opCount()','userCount()','totalUsers()','root()'];
for(const [n,a] of Object.entries(C)){
  console.log('=====',n,a, 'TPbal', ethers.formatUnits(await p.call({to:C.TP,data:'0x70a08231'+a.slice(2).toLowerCase().padStart(64,'0')}),18), 'USDTbal', ethers.formatUnits(await p.call({to:'0x55d398326f99059fF775485246999027B3197955',data:'0x70a08231'+a.slice(2).toLowerCase().padStart(64,'0')}),18));
  for(const f of fns){
    const sel=ethers.id(f).slice(0,10);
    try{const r=await p.call({to:a,data:sel}); if(r&&r!='0x') console.log(' ',f, r.length>200? r.slice(2).match(/.{64}/g).join(' ') : r.slice(2).match(/.{64}/g)?.join(' '));}catch(e){}
  }
}
