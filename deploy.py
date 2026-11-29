from rpc import call
import json
C=json.load(open('sels.json')).keys()
head=int(call('eth_blockNumber',[]),16)
res={}
for a in C:
    lo,hi=0,head
    while lo<hi:
        mid=(lo+hi)//2
        c=call('eth_getCode',[a,hex(mid)])
        if len(c)>2: hi=mid
        else: lo=mid+1
    res[a]=lo;print(a,lo,flush=True)
json.dump(res,open('deploy.json','w'))
