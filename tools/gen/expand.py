"""Expands builtin groups into plain Blood. Usage: expand.py out.blood base < spec
Spec: '== Group' starts a group; 'name/arity:' (or 'name/arity=ID:') starts an entry whose
indented lines are the body; lines before the first group are copied verbatim; an optional
'== Tail' section at the end is copied verbatim after the generated native function."""
import re, sys

out, base = sys.argv[1], int(sys.argv[2])
head, groups, tail, cur, ent, in_tail = [], [], [], None, None, False
for l in sys.stdin.read().split('\n'):
    if l == '== Tail':
        in_tail = True
        cur = None
        ent = None
        continue
    if in_tail:
        tail.append(l)
        continue
    m = re.match(r'^== (\w+)$', l)
    if m:
        cur = (m.group(1), [])
        groups.append(cur)
        ent = None
        continue
    if cur is None:
        head.append(l)
        continue
    m = re.match(r'^(\S+)/(\d+)(?:=(\d+))?:(.*)$', l)
    if m:
        fixed_id = int(m.group(3)) if m.group(3) is not None else None
        ent = [m.group(1), int(m.group(2)), [m.group(4)] if m.group(4).strip() else [], fixed_id]
        cur[1].append(ent)
        continue
    if ent is not None:
        ent[2].append(l)

def const(g, n):
    n = n.replace('@@', 'AT_').replace('get:', 'GET_')
    return 'N_%s_%s' % (g.upper(), re.sub(r'(?<=[a-z0-9])([A-Z])', r'_\1', n).upper())

o = '\n'.join(head).rstrip() + '\n'
i = base
for gi, (g, es) in enumerate(groups):
    if gi:
        i = (i // 100 + 1) * 100
    o += '\n'
    for n, a, b, fid in es:
        cid = fid if fid is not None else i
        o += 'const %s: u32 = %d\n' % (const(g, n), cid)
        if fid is None:
            i += 1
    o += 'const FNS_%s: [(str, u32, u32); %d] = [\n' % (g.upper(), len(es))
    for n, a, b, _fid in es:
        o += '    ("%s", %d, %s),\n' % (n, a, const(g, n))
    o += ']\n\n@inline(never)\npub fn Vm.%s_native(mut vm: Vm, id: u32, this_val: Val, args: Args) -> Val needs { Host } fails { Throw } {\n    match id {\n' % g.lower()
    for n, a, b, _fid in es:
        body = [x for x in b if x.strip()]
        o += '        %s => {\n' % const(g, n)
        for x in body:
            o += '            ' + x.rstrip()[(4 if x.startswith('    ') else 0):].lstrip('\n') + '\n' if not x.startswith(' ') or x.startswith('    ') else '            ' + x.strip() + '\n'
        o += '        },\n'
    o += '        _ => fail vm.abort("unknown builtin"),\n    }\n}\n'
if tail:
    o += '\n' + '\n'.join(tail).rstrip() + '\n'
open(out, 'w').write(o)
print(out, 'ids', base, '..', i - 1)
