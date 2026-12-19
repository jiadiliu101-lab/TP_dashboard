import json,urllib.request,time
import os
_PUBLIC=['https://bsc-rpc.publicnode.com','https://bsc-dataseed.bnbchain.org','https://1rpc.io/bnb']
def _rpcs():
    raw=[os.environ.get('BSC_RPC_PRIMARY')] if os.environ.get('TP_RPC_EFFECTIVE')=='paid' else [os.environ.get('BSC_RPC'), *_PUBLIC, os.environ.get('BSC_RPC_PRIMARY')]  # 免费优先，失败自动切付费兜底
    seen=set(); out=[]
    for part in raw:
        if not part: continue
        for u in str(part).split(','):
            u=u.strip()
            if not u: continue
            k=u.lower()
            if k in seen: continue
            seen.add(k); out.append(u)
    return out
RPCS=_rpcs()
def call(m,p,rpc=0):
    for t in range(6):
        try:
            r=urllib.request.Request(RPCS[(rpc+t)%len(RPCS)],data=json.dumps({"jsonrpc":"2.0","id":1,"method":m,"params":p}).encode(),headers={'content-type':'application/json','user-agent':'Mozilla/5.0'})
            j=json.load(urllib.request.urlopen(r,timeout=30))
            if 'error' in j: raise Exception(j['error'])
            return j['result']
        except Exception as e:
            err=e;time.sleep(1)
    raise err
