import sys,glob,json
def scan(h):
    b=bytes.fromhex(h[2:]);i=0;s4=[];s32=[]
    while i<len(b):
        op=b[i]
        if 0x60<=op<=0x7f:
            n=op-0x5f;d=b[i+1:i+1+n]
            if n==4 and i+5<len(b): 
                # PUSH4 followed by EQ or used as selector
                s4.append(d.hex())
            if n==32: s32.append(d.hex())
            i+=1+n
        else: i+=1
    return s4,s32
out={}
for f in sorted(glob.glob('code_*.hex')):
    a=f[5:-4];s4,s32=scan(open(f).read().strip())
    out[a]={'s4':sorted(set(s4)),'s32':sorted(set(x for x in s32 if x.count('f')<50))}
json.dump(out,open('sels.json','w'),indent=1)
allsel=set();allt=set()
for v in out.values(): allsel|=set(v['s4']);allt|=set(v['s32'])
print(len(allsel),len(allt))
open('allsel.txt','w').write(','.join('0x'+s for s in allsel))
open('allt.txt','w').write(','.join('0x'+s for s in allt))
