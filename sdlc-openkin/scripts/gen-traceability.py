#!/usr/bin/env python3
"""Generate the Epic-1 traceability tables for sdlc-openkin/07-traceability.md.

Reads only the SDLC documents and the test sources; nothing is typed by hand except the rules
documented in 07-traceability.md §1 (goal mapping by PRD section, test-kind by path).
Run from the repository root:  python3 -I sdlc-openkin/scripts/gen-traceability.py > /tmp/trace.md
v1.3: labels Batch 2b apart from Batch 2 and slice 2g, and writes §G, the coverage gaps.
"""
import re, sys, glob, os
from collections import defaultdict, OrderedDict

ROOT = os.getcwd()
D = os.path.join(ROOT, 'sdlc-openkin')
rd = lambda p: open(os.path.join(ROOT, p), encoding='utf-8').read()
ID = r'(?:FR-\d+[bc]?|NFR-\d+|OK-\d{3}[ab]?|ADR-\d{4}|G-\d)'

# ---------- PRD: FR/NFR rows, section, priority, E1 column ----------
prd = rd('sdlc-openkin/01-prd.md').split('\n')
section = None; prd_rows = OrderedDict()
for line in prd:
    m = re.match(r'^### (5\.\d+) ', line)
    if m: section = m.group(1)
    if re.match(r'^## 6\.', line): section = '6'
    m = re.match(r'^\| ((?:N?FR)-\d+[bc]?) \|', line)
    if m and m.group(1) not in prd_rows:
        cells = [c.strip() for c in re.split(r'(?<!\\)\|', line)[1:-1]]
        prd_rows[m.group(1)] = dict(section=section, cells=cells)
goal_rows = {}
for line in prd:
    m = re.match(r'^\| (G-\d) \| (.*) \|$', line)
    if m: goal_rows[m.group(1)] = m.group(2)
# FR/NFR named in a goal's text or in a §8 metric row
goal_refs = defaultdict(set)
for g, txt in goal_rows.items():
    for x in re.findall(r'N?FR-\d+[bc]?', txt): goal_refs[x].add(g)
in8 = False
for line in prd:
    if line.startswith('## 8.'): in8 = True
    elif line.startswith('## 9.'): in8 = False
    if in8 and line.startswith('|'):
        gs = set(re.findall(r'G-\d', line))
        for x in re.findall(r'N?FR-\d+[bc]?', line):
            goal_refs[x] |= gs

# Section rule (07 §1): PRD section -> PRD goal(s) -> brief goal
SECTION_GOALS = {'5.1': ['G-5'], '5.2': ['G-1', 'G-5'], '5.3': ['G-1'], '5.4': ['G-1'],
                 '5.5': ['G-2'], '5.6': ['G-2'], '5.7': ['G-2', 'G-4'], '5.8': ['G-4', 'G-5'],
                 '5.9': ['G-5'], '5.10': ['G-6'], '5.11': ['G-2', 'G-3'], '5.12': ['G-2', 'G-3'],
                 '5.13': ['G-5'], '5.14': ['G-2', 'G-3'], '5.15': ['G-4'], '5.16': ['G-1'], '6': ['G-5']}
G_TO_BRIEF = {'G-1': 'B1', 'G-2': 'B3', 'G-3': 'B3', 'G-4': 'B2', 'G-5': 'B4', 'G-6': 'B5'}

# ---------- Stories ----------
st = rd('sdlc-openkin/03-stories.md')
stories = {}
for m in re.finditer(r'^### (OK-\d{3}[ab]?): (.*?)\n(.*?)(?=^### |^## )', st, re.S | re.M):
    key, title, body = m.groups()
    tr = re.search(r'\*\*Traces to:\*\* (.*)', body)
    stories[key] = dict(title=title, traces=set(re.findall(ID, tr.group(1))) if tr else set())
# §7.1 generated FR -> primary/supporting
fr_map = OrderedDict()
sec71 = st[st.index('### 7.1'):st.index('### 7.2')]
for line in sec71.split('\n'):
    m = re.match(r'^\| (FR-\d+[bc]?) \| (.*?) \| (.*?) \| (.*?) \|', line)
    if m:
        fr_map[m.group(1)] = dict(scope=m.group(2), primary=re.findall(r'OK-\d{3}[ab]?', m.group(3)),
                                  supporting=re.findall(r'OK-\d{3}[ab]?', m.group(4)))
nfr_map = OrderedDict()
sec72 = st[st.index('### 7.2'):st.index('### 7.3')]
for line in sec72.split('\n'):
    m = re.match(r'^\| (NFR-\d+) \| (.*?) \| (.*?) \|', line)
    if m: nfr_map[m.group(1)] = dict(stories=re.findall(r'OK-\d{3}[ab]?', m.group(2)))
# stretch FRs (E1 Should) from §2 epic row
e1row = [l for l in st.split('\n') if l.startswith('| **E1**')][0]
stretch = re.findall(r'FR-\d+b?', e1row.split('**Stretch (Should):**')[1].split('|')[0])
# Batch membership
b1 = set(re.findall(r'^\| \d+ \| (OK-\d{3}[ab]?) ', st[st.index('### 10.2'):st.index('### 10.3')], re.M))
b2 = set(re.findall(r'OK-\d{3}[ab]?', st[st.index('### 10.5'):st.index('## Appendix A')]))
# Batch 2b (stories v1.2.1): the stories whose header line says "**Batch:** 2b"
b2b = {k for k in re.findall(r'^### (OK-\d{3}[ab]?):', st, re.M)
       if re.search(r'^### ' + k + r':.*?\n- \*\*Epic:\*\*[^\n]*\*\*Batch:\*\* 2b\b', st, re.M)}
# Built after Batch 1: a story with its own top-level section in 04-implementation-notes.md
# ("# OK-162 (Batch 2, v1.2): ...", "# OK-149 (Batch 2, sprint 4)", or a bare "# OK-114").
# Batch 1 stays the §10.2 list. v1.2: a bare heading counts too (OK-109b, OK-114, OK-117).
notes = rd('sdlc-openkin/04-implementation-notes.md')
built_later = set(re.findall(r'^# (OK-\d{3}[ab]?)(?=[ :(]|$)', notes, re.M)) - b1
built = b1 | built_later
# Slice 2g stories (their header line says "**Slice:** 2g"); the other stories built after Batch 1
# are Batch 2 (slice 1).
g2 = {k for k in re.findall(r'^### (OK-\d{3}[ab]?):', st, re.M)
      if re.search(r'^### ' + k + r':.*?\n- \*\*Epic:\*\*[^\n]*\*\*Slice:\*\* 2g\b', st, re.M)}
# v1.3: Batch 2b. A story built in Batch 2b has its notes section at or after the first top-level
# heading of its wave A ("# OK-133 (Batch 2b, wave A)"); the bare headings in between ("# OK-140",
# "# OK-144a") belong to it too. OK-163b is a slice 2g story built in Batch 2b, so the notes decide,
# not the story header; OK-164 ("# OK-164 (Batch 2b, v1.2.2)", before wave A) was built with slice 2g. The gate-fix sections ("# Batch 2b gate fixes, …") name no story.
_b2b_at = re.search(r'^# [^\n]*\(Batch 2b, wave A\)', notes, re.M)
built_2b = set(re.findall(r'^# (OK-\d{3}[ab]?)(?=[ :(]|$)', notes[_b2b_at.start():], re.M)) - b1 if _b2b_at else set()
def origin(k):
    if k in b1: return 'Batch 1'
    if k in built_2b: return 'Batch 2b'
    return 'slice 2g' if k in g2 else 'Batch 2'
def where_of(done):
    order = ['Batch 1', 'Batch 2', 'slice 2g', 'Batch 2b']
    found = {origin(k) for k in done}
    return ' and '.join(o for o in order if o in found) or '—'
def tag(k):
    if k in b1: return f'**{k}**'
    if k in built_later: return {'Batch 2b': f'**{k}** (B2b)', 'slice 2g': f'**{k}** (2g)'}.get(origin(k), f'**{k}** (B2)')
    if k in b2: return f'{k} (B2, planned)'
    if k in b2b: return f'{k} (B2b)'
    return k
# stretch story keys OK-17n: map FR -> stretch story from §5
sec5 = st[st.index('## 5. Epic 1 stretch'):st.index('## 6. Backlog')]
stretch_story = defaultdict(list)
for line in sec5.split('\n'):
    ks = re.findall(r'OK-1[78]\d', line)
    if ks:
        for f in re.findall(r'FR-\d+b?', line): stretch_story[f].append(ks[0])

# ---------- Architecture and ADRs ----------
arch = rd('sdlc-openkin/02-architecture.md').split('\n')
arch_hits = defaultdict(list); head = None
for line in arch:
    m = re.match(r'^#{2,3} (\d+(?:\.\d+)?) (.*)', line)
    if m: head = m.group(1)
    if line.startswith('## Appendix'): head = None
    if head:
        for x in set(re.findall(r'N?FR-\d+[bc]?(?![\d])', line)):
            if head not in arch_hits[x]: arch_hits[x].append(head)
adr_hits = defaultdict(set)
for p in sorted(glob.glob(os.path.join(D, '02-adrs', '*.md'))):
    n = 'ADR-' + os.path.basename(p)[:4]
    for x in set(re.findall(r'N?FR-\d+[bc]?(?![\d])', open(p, encoding='utf-8').read())):
        adr_hits[x].add(n)

# ---------- Tests ----------
def kind_of(path):
    if path.startswith('tests/e2e/'): return 'e2e'
    if path.startswith('packages/') or path.startswith('apps/web/'): return 'unit'
    if path.startswith('agent/') and '/src/' in path: return 'unit'
    if re.search(r'-types\.test\.ts$|/i18n\.test\.ts$', path): return 'unit'
    return 'int'

tests = []  # dict(path, kind, title, ids, fixme)
TEST_RE = re.compile(r"^(\s*)(?:test|it)(\.fixme|\.skip|\.only)?\(\s*(['\"`])(.*?)\3")
DESC_RE = re.compile(r"^(\s*)(?:test\.)?describe(?:\.\w+)?\(\s*(['\"`])(.*?)\2")
ts_files = (glob.glob('apps/api/test/**/*.test.ts', recursive=True) + glob.glob('packages/contracts/test/*.test.ts')
            + glob.glob('apps/web/src/**/*.test.ts', recursive=True) + glob.glob('apps/web/src/**/*.test.tsx', recursive=True)
            + glob.glob('tests/e2e/specs/*.spec.ts') + glob.glob('tests/e2e/slice1/*.spec.ts'))
for path in sorted(ts_files):
    lines = open(path, encoding='utf-8').read().split('\n')
    first = next((i for i, l in enumerate(lines) if TEST_RE.match(l) or DESC_RE.match(l)), len(lines))
    header_ids = set(re.findall(ID, '\n'.join(lines[:first])))
    stack = []; cur = None
    for l in lines[first:]:
        dm = DESC_RE.match(l); tm = TEST_RE.match(l)
        if dm:
            ind = len(dm.group(1)); stack = [s for s in stack if s[0] < ind] + [(ind, dm.group(3))]
            cur = None
        elif tm:
            ind = len(tm.group(1)); ctx = [s for s in stack if s[0] < ind]
            title = ' › '.join([s[1] for s in ctx] + [tm.group(4)])
            cur = dict(path=path, kind=kind_of(path), title=title, fixme=tm.group(2) == '.fixme',
                       ids=set(re.findall(ID, title)) | header_ids, own=set(re.findall(ID, title)))
            tests.append(cur)
        elif cur is not None and kind_of(path) == 'e2e':
            cur['own'] |= set(re.findall(ID, l))  # e2e: IDs in the test body's comments
    # v1.2: an e2e test whose title or body names stories carries those; the file header counts only
    # for a test that names none (a header such as batch2.fixme's lists the stories its fixmes once
    # stood for, which are now real tests elsewhere).
    if kind_of(path) == 'e2e':
        for t in tests:
            if t['path'] == path:
                t['ids'] = set(t['own']) or set(header_ids)
# Rust (v1.2): every #[test] in the agent's crates carries the story IDs its file names (header,
# doc and test comments), kept to the built stories, so a comment about a later story (OK-220, a
# deviation) credits nothing. Unit: `src/`; integration: `tests/`.
for path in sorted(glob.glob('agent/crates/*/src/**/*.rs', recursive=True) + glob.glob('agent/crates/*/tests/*.rs')):
    src = open(path, encoding='utf-8').read()
    fns = re.findall(r'#\[test\]\s*\n(?:\s*#\[[^\n]*\]\s*\n)*\s*(?:async )?fn (\w+)', src)
    if not fns: continue
    ids = set(re.findall(ID, src)) & built
    if path.endswith('family_rules.rs') or path.endswith('family_rules_fixture.rs'): ids |= {'OK-115a'}
    for fn in fns:
        tests.append(dict(path=path, kind='unit' if '/src/' in path else 'int', title=fn, fixme=False, ids=set(ids)))

# e2e results from 05-functional-tests.md §2 (desktop-chromium column)
ft = rd('sdlc-openkin/05-functional-tests.md')
e2e_res = []
# Only the §2 coverage matrix: the per-AC tables of §2.1 (v1.1) have other columns.
ft2 = ft[ft.index('## 2. Coverage matrix'):]
ft2 = ft2[:ft2.index('\n### ', 1) if '\n### ' in ft2 else ft2.index('\n## 3.')]
for line in ft2.split('\n'):
    m = re.match(r'^\| [^|]* \| [^|]* \| `([\w.-]+)`(?: › ([^|]*?))? \| (\S+)', line)
    if m: e2e_res.append((m.group(1), (m.group(2) or '').strip().rstrip('…').strip(), m.group(3)))
def e2e_result(t):
    spec = os.path.basename(t['path']).replace('.spec.ts', '')
    if t['fixme']: return 'fixme'
    for s, pref, r in e2e_res:
        key = pref.split('…')[0].split(' (')[0].strip()[:20].lower()
        # A title from a template literal (`at ${width}px…`): try it with each number the 05 row names.
        titles = [t['title'].lower()] + [re.sub(r'\$\{[^}]*\}', n, t['title'].lower()) for n in re.findall(r'\d+', pref) if '${' in t['title']]
        if s == spec and (not pref or any(key in x for x in titles)):
            return {'✅': 'pass', '❌': 'FAIL'}.get(r[0], r)
    return '?'
for t in tests:
    if t['kind'] == 'e2e': t['result'] = e2e_result(t)

def tests_for(ids):
    out = defaultdict(list)
    for t in tests:
        if t['ids'] & ids: out[t['kind']].append(t)
    return out

# ---------- UAT ----------
uat = rd('sdlc-openkin/06-uat-scripts.md')
uat_rows = {}
s3 = uat[uat.index('## 3. Traceability'):uat.index('## 4. Dry-run')]
for line in s3.split('\n'):
    c = [x.strip() for x in line.split('|')[1:-1]]
    if len(c) >= 5 and re.match(r'UAT-\d+$', c[0]):
        uat_rows[c[0]] = dict(batch=c[2], stories=set(re.findall(r'OK-\d{3}[ab]?', c[3])),
                              ids=set(re.findall(r'N?FR-\d+[bc]?', c[4])))
uat_res = {}
for line in uat[uat.index('## 4. Dry-run'):].split('\n'):
    m = re.match(r'^\| (UAT-\d+) \| ([^|]*?) \|', line)
    if m: uat_res[m.group(1)] = m.group(2)
def uat_status(u):
    res = uat_res.get(u, 'pending build' if uat_rows[u]['batch'] != '1' else '?')
    return 'pass' if res.startswith('Pass') and 'Fail' not in res else ('FAIL step' if 'Fail' in res else 'pending')
def uat_for(fr):
    return [f'{u} ({uat_status(u)})' for u, r in uat_rows.items() if fr in r['ids']]

# ---------- Build rows ----------
def short(t): return f"`{t['path'].split('/')[-1]}` › {t['title'][:90]}"
def summarize(ts, cap=2):
    if not ts: return '—'
    by = OrderedDict()
    for t in ts: by.setdefault(t['path'], []).append(t)
    parts = []
    for p, lst in list(by.items())[:cap]:
        parts.append(f"`{p.split('/')[-1]}` ({len(lst)}): {lst[0]['title'][:80]}")
    more = len(by) - cap
    return '<br>'.join(parts) + (f'<br>+{more} file(s)' if more > 0 else '')

def e2e_cell(ts):
    if not ts: return '—'
    return '<br>'.join(f"`{t['path'].split('/')[-1]}` › {t['title'][:70]} **[{t['result']}]**" for t in ts[:4]) + (f"<br>+{len(ts)-4} more" if len(ts) > 4 else '')

def status(fr, prim):
    done = [k for k in prim if k in built]
    if fr_map.get(fr, {}).get('scope', '').startswith('regression'): return 'regression (pre-SDLC build)', done
    if fr == 'FR-9': return 'carried, done in PRD v1.3.1 (docs)', done
    where = where_of(done)
    if prim and all(k in built for k in prim): return f'built and tested ({where})', done
    if done:
        rest = [k for k in prim if k not in built]
        nxt = ' and '.join(n for n, hit in (('Batch 2', any(k in b2 and k not in built for k in rest)), ('Batch 2b', any(k in b2b for k in rest)),
                                            ('later', any(k not in b2 and k not in b2b for k in rest))) if hit)
        return f'partly built ({where}); rest {nxt}', done
    if any(k in b2 for k in prim): return 'planned Batch 2', done
    if any(k in b2b for k in prim): return 'planned Batch 2b', done
    return 'later (slices 2a–X)', built

rows = []; flags = []
for fr, info in fr_map.items():
    prim, sup = info['primary'], info['supporting']
    sec = prd_rows.get(fr, {}).get('section')
    goals = set(goal_refs.get(fr, set()))
    for k in prim: goals |= {x for x in stories.get(k, {}).get('traces', set()) if x.startswith('G-')}
    if not goals: goals = set(SECTION_GOALS.get(sec, []))
    briefs = sorted({G_TO_BRIEF[g] for g in goals})
    adrs = set(adr_hits.get(fr, set()))
    for k in prim: adrs |= {x for x in stories.get(k, {}).get('traces', set()) if x.startswith('ADR-')}
    st_, done = status(fr, prim)
    ids_prim_built = set(done) | {fr}
    tb = tests_for(ids_prim_built)               # tests of built primaries + direct FR mentions
    ta = tests_for(set(prim) | {fr})             # incl. fixme e2e for unbuilt primaries
    tested = any(t for k in ('unit', 'int') for t in tb.get(k, [])) or any(t['result'] == 'pass' for t in tb.get('e2e', []))
    if ('built' in st_ or 'regression' in st_) and not tested:
        flags.append(fr)
        st_ = '⚠ ' + st_ + ' — NO TEST FOUND'
    rows.append(dict(fr=fr, sec=sec, pri=prd_rows.get(fr, {}).get('cells', ['', '', '?'])[2] if fr in prd_rows else '?',
                     scope=info['scope'], goals=sorted(goals), briefs=briefs,
                     arch=arch_hits.get(fr, [])[:4], adrs=sorted(adrs), prim=prim, sup=sup, built=done,
                     unit=tb.get('unit', []), int=tb.get('int', []), e2e=ta.get('e2e', []),
                     uat=uat_for(fr), status=st_))

# ---------- Output ----------
w = sys.stdout.write
w('<!-- generated by sdlc-openkin/scripts/gen-traceability.py; do not edit by hand -->\n\n')
w('### Summary (generated)\n\n')
cnt = defaultdict(int)
for r in rows: cnt[re.sub(r'^⚠ |; rest.*| — NO TEST FOUND', '', r['status'])] += 1
w('| Status | FRs |\n|---|---|\n')
ORDER = ['built and tested', 'partly built', 'planned', 'later', 'regression', 'carried']
for k, v in sorted(cnt.items(), key=lambda kv: (next((i for i, o in enumerate(ORDER) if kv[0].startswith(o)), 9), kv[0])): w(f'| {k} | {v} |\n')
w(f'| **Total Epic-1 FRs (stories §7.1)** | **{len(rows)}** |\n\n')
w(f"**Flagged — claimed built with no unit/integration test or passing e2e found:** {', '.join(flags) if flags else 'none'}.\n\n")
w(f'Tests scanned: {len(tests)} (unit {sum(t["kind"]=="unit" for t in tests)}, integration {sum(t["kind"]=="int" for t in tests)}, e2e {sum(t["kind"]=="e2e" for t in tests)}).\n\n')

w('### Goal roll-up (generated)\n\n| PRD goal | Brief goal | Epic-1 FRs | Built and tested / partly built / planned Batch 2 / later or other |\n|---|---|---|---|\n')
for g in sorted(goal_rows):
    fs = [r for r in rows if g in r['goals']]
    c = lambda pre: sum(1 for r in fs if re.sub(r'^⚠ ', '', r['status']).startswith(pre))
    other = len(fs) - c('built') - c('partly') - c('planned')
    w(f"| {g} | {G_TO_BRIEF[g]} | {', '.join(r['fr'] for r in fs) or '—'} | {c('built')} / {c('partly')} / {c('planned')} / {other} |\n")
w('\n')
w('### A. Epic-1 FR → goal → architecture → stories → status\n\n')
w('| FR | PRD § · pri | E1 scope | PRD goal → brief goal | Architecture § | ADRs | Primary stories (**built**: Batch 1; (B2) Batch 2; (2g) slice 2g; (B2b) Batch 2b) | Supporting | Status |\n|---|---|---|---|---|---|---|---|---|\n')
for r in rows:
    prim = ', '.join(tag(k) for k in r['prim'])
    w(f"| {r['fr']} | §{r['sec']} · {r['pri']} | {r['scope']} | {', '.join(r['goals'])} → {', '.join(r['briefs'])} | "
      f"{', '.join('§'+a for a in r['arch']) or '—'} | {', '.join(r['adrs']) or '—'} | {prim} | {', '.join(r['sup']) or '—'} | {r['status']} |\n")
w('\n### B. Epic-1 FR → tests → UAT\n\n')
w('Unit and integration columns list tests of the FR\'s **built** primary stories (and tests naming the FR). The e2e column also lists `test.fixme` journeys written ahead for unbuilt stories. Format: `file` (tests in file): first test name.\n\n')
w('| FR | Unit | Integration (real Postgres; Rust `tests/`) | E2E (Playwright) [result in 05 §2] | UAT script (dry-run result) |\n|---|---|---|---|---|\n')
for r in rows:
    w(f"| {r['fr']} | {summarize(r['unit'])} | {summarize(r['int'])} | {e2e_cell(r['e2e'])} | {', '.join(r['uat']) or '—'} |\n")

w('\n### C. Epic-1 stretch FRs (PRD Should; after the core is green)\n\n| FR | Stretch story | Status |\n|---|---|---|\n')
for f in stretch:
    w(f"| {f} | {', '.join(stretch_story.get(f, [])) or '—'} | later (stretch) |\n")

w('\n### D. Epic-1 NFR → stories → tests\n\n| NFR | Stories (**built**) | Tests found (unit / int / e2e) | Status |\n|---|---|---|---|\n')
for n, info in nfr_map.items():
    ks = info['stories']; done = [k for k in ks if k in built]
    tb = tests_for(set(done) | {n})
    c = f"{len(tb.get('unit', []))} / {len(tb.get('int', []))} / {len(tests_for(set(ks)|{n}).get('e2e', []))}"
    where = where_of(done)
    stt = f'built and tested ({where})' if done and all(k in built for k in ks) else (f'partly built ({where})' if done else ('planned Batch 2' if any(k in b2 for k in ks) else ('planned Batch 2b' if any(k in b2b for k in ks) else 'later')))
    if done and not (tb.get('unit') or tb.get('int')): stt = '⚠ ' + stt + ' — NO TEST FOUND'
    w(f"| {n} | {', '.join(f'**{k}**' if k in built else k for k in ks)} | {c} | {stt} |\n")

w('\n### E. Batch 1 story → tests\n\n| Story | Unit | Integration | E2E | UAT |\n|---|---|---|---|---|\n')
for k in sorted(b1, key=lambda x: (x[:6], x)):
    tb = tests_for({k})
    us = [u for u, r in uat_rows.items() if k in r['stories']]
    w(f"| {k} | {len(tb.get('unit', []))} | {len(tb.get('int', []))} | {len(tb.get('e2e', []))} | {', '.join(us) or '—'} |\n")
    if not (tb.get('unit') or tb.get('int')): flags.append(k)

w('\n### F. Stories built after Batch 1 (Batch 2, slice 2g and Batch 2b) → tests\n\nThe stories with their own section in `04-implementation-notes.md`. E2E: the tests that carry the story ID (the slice-1 exit spec included), with the desktop-chromium result from 05 §2. Rust tests count under unit (`src/`) or integration (`tests/`).\n\n| Story | Built in | Unit | Integration | E2E [result] | UAT (dry-run result) |\n|---|---|---|---|---|---|\n')
ORIGIN_ORDER = {'Batch 2': 0, 'slice 2g': 1, 'Batch 2b': 2}
for k in sorted(built_later, key=lambda x: (ORIGIN_ORDER.get(origin(x), 9), x)):
    tb = tests_for({k})
    us = [f'{u} ({uat_status(u)})' for u, r in uat_rows.items() if k in r['stories']]
    e2e = tb.get('e2e', [])
    res = ', '.join(sorted({t['result'] for t in e2e})) or '—'
    w(f"| {k} | {origin(k)} | {len(tb.get('unit', []))} | {len(tb.get('int', []))} | {len(e2e)} [{res}] | {', '.join(us) or '—'} |\n")
    # A test-only story (OK-126, the slice-1 exit) is proved by its passing e2e journey.
    if not (tb.get('unit') or tb.get('int') or any(t['result'] == 'pass' for t in e2e)): flags.append(k)

# ---------- G. Coverage gaps (v1.3) ----------
# (1) PRD FRs whose E1 column names work in Epic 1 but which no story's "Traces to" line reaches
#     (so stories §7.1 has no row for them); (2) §7.1 FRs with no primary story; (3) built stories
#     with no unit or integration test and no passing e2e; (4) built stories with no e2e test (by
#     design for server-only stories: listed for review); (5) built stories with no UAT script.
w('\n### G. Coverage gaps (generated)\n\n')
e1_prd = [f for f, r in prd_rows.items() if f.startswith('FR-') and len(r['cells']) > 4
          and not r['cells'][4].strip().startswith(('—', '-')) and r['cells'][4].strip() and f not in fr_map and f not in stretch]
e1_txt = ', '.join(f + ' (E1: ' + prd_rows[f]['cells'][4][:40] + ')' for f in e1_prd) or 'none'
w(f'1. **PRD FRs with E1 work but no Epic-1 story** (E1 column not "—", not in stories §7.1, not stretch): {e1_txt}.\n')
noprim = [f for f, i in fr_map.items() if not i['primary']]
w(f"2. **Epic-1 FRs with no primary story:** {', '.join(noprim) or 'none'}.\n")
def has_test(k):
    tb = tests_for({k})
    return bool(tb.get('unit') or tb.get('int') or any(t['result'] == 'pass' for t in tb.get('e2e', [])))
untested = [k for k in sorted(built) if not has_test(k)]
w(f"3. **Built stories with no unit or integration test and no passing e2e:** {', '.join(untested) or 'none'}.\n")
for n, (label, group) in enumerate((('Batch 2b', built_2b), ('Batch 2', {k for k in built_later if origin(k) == 'Batch 2'}),
                     ('slice 2g', {k for k in built_later if origin(k) == 'slice 2g'}))):
    noe2e = [k for k in sorted(group) if not tests_for({k}).get('e2e')]
    w(f"4{'abc'[n]}. **{label} stories with no e2e test carrying their ID** ({len(noe2e)} of {len(group)}): {', '.join(noe2e) or 'none'}.\n")
nouat = [k for k in sorted(built_later) if not any(k in r['stories'] for r in uat_rows.values())]
w(f"5. **Stories built after Batch 1 with no UAT script naming them:** {', '.join(nouat) or 'none'}.\n")
w(f"\nBatch 2b stories found in the notes: {len(built_2b)} ({', '.join(sorted(built_2b))}).\n")
sys.stderr.write(f'flags: {flags}\n')
