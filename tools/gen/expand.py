"""Expands builtin groups into plain Blood. Usage: expand.py out.blood base < spec
Spec: '== Group' starts a group; 'name/arity:' starts an entry whose indented lines are the body;
lines before the first group are copied verbatim."""
import re,sys
out,base=sys.argv[1],int(sys.argv[2])
head,groups,cur,ent=[],[],None,None
for l in sys.stdin.read().split('\n'):
    m=re.match(r'^== (\w+)$',l)
    if m: cur=(m.group(1),[]); groups.append(cur); ent=None; continue
    if cur is None: head.append(l); continue
    m=re.match(r'^(\S+)/(\d+):(.*)$',l)
    if m:
        ent=[m.group(1),int(m.group(2)),[m.group(3)] if m.group(3).strip() else []]; cur[1].append(ent); continue
    if ent is not None: ent[2].append(l)
def const(g,n): 
    n=n.replace('@@','AT_').replace('get:','GET_')
    return 'N_%s_%s'%(g.upper(),re.sub(r'(?<=[a-z0-9])([A-Z])',r'_\1',n).upper())
o='\n'.join(head).rstrip()+'\n'
i=base
for gi,(g,es) in enumerate(groups):
    if gi: i=(i//100+1)*100
    o+='\n'
    for n,a,b in es:
        o+='const %s: u32 = %d\n'%(const(g,n),i); i+=1
    o+='const FNS_%s: [(str, u32, u32); %d] = [\n'%(g.upper(),len(es))
    for n,a,b in es: o+='    ("%s", %d, %s),\n'%(n,a,const(g,n))
    o+=']\n\n@inline(never)\npub fn Vm.%s_native(mut vm: Vm, id: u32, this_val: Val, args: Args) -> Val needs { Host } fails { Throw } {\n    match id {\n'%g.lower()
    for n,a,b in es:
        body=[x for x in b if x.strip()]
        o+='        %s => {\n'%const(g,n)
        for x in body: o+='            '+x.rstrip()[(4 if x.startswith('    ') else 0):].lstrip('\n')+'\n' if not x.startswith(' ' ) or x.startswith('    ') else '            '+x.strip()+'\n'
        o+='        },\n'
    o+='        _ => fail vm.abort("unknown builtin"),\n    }\n}\n'
open(out,'w').write(o)
print(out,'ids',base,'..',i-1)
