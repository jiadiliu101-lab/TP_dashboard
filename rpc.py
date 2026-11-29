import json,urllib.request,time
RPCS=['https://bsc-rpc.publicnode.com','https://bsc-dataseed.bnbchain.org','https://1rpc.io/bnb']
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
