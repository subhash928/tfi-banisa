#!/usr/bin/env python3
"""Rebuild src/movies.js from Wikipedia, Wikidata and IMDb.

    python3 scripts/build_movies.py [cache folder]

Films: Telugu films released from 2001 on, taken from Wikidata and from Wikipedia's yearly
"List of Telugu films of YYYY" pages. A film is kept when its Wikipedia page has a Cast section
naming at least two people from src/cast.js. scripts/extra-films.json adds films without one, and
scripts/curated-titles.json sets titles and spellings by hand.
Cast: only the Cast section counts. A name is accepted when it links to the person's page. An
unlinked name is accepted when it is distinctive, or when the page links the person elsewhere, or
when IMDb or Wikidata lists the person for that film. Narrators, photos, archive footage and deleted
scenes are left out. scripts/extra-cast.json adds the few people that Cast sections miss.
Downloads are cached (about 1.1 GB, mostly IMDb), so delete the cache folder to refresh them.
"""
import collections, csv, difflib, gzip, io, json, os, re, sys, time
import urllib.error, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '.movie-cache')
os.makedirs(CACHE, exist_ok=True)
FIRST_YEAR, LAST_YEAR = 2001, time.gmtime().tm_year
AGENT = {'User-Agent': 'MovieCastBuilder/1.0'}

# People whose Wikipedia page title differs from the name on the card.
PAGES = {
    'siddharth': 'Siddharth (actor)', 'vishal': 'Vishal (actor)', 'vijay': 'Vijay (actor)',
    'vikram': 'Vikram (actor)', 'aish': 'Aishwarya Rai Bachchan',
    'balayya': 'Nandamuri Balakrishna', 'nag': 'Nagarjuna (actor)', 'venky': 'Venkatesh (actor)',
    'ntr': 'N. T. Rama Rao Jr.', 'nani': 'Nani (actor)', 'sam': 'Samantha Ruth Prabhu',
    'tam': 'Tamannaah Bhatia', 'trisha': 'Trisha (actress)', 'gopi': 'Gopichand (actor)',
    'genelia': "Genelia D'Souza", 'ali': 'Ali (actor)', 'sunil': 'Sunil (actor)',
    'nassar': 'Nassar (actor)', 'srikanth': 'Srikanth (actor, born 1968)', 'ajay': 'Ajay (actor)',
    'rajendra': 'Rajendra Prasad (actor)', 'naresh': 'Naresh (actor)', 'ramya': 'Ramya Krishnan',
    'pragathi': 'Pragathi (actress)', 'venumadhav': 'Venu Madhav (actor)',
    'priyadarshi': 'Priyadarshi Pulikonda', 'bellamkonda': 'Bellamkonda Sai Sreenivas', 'tarun': 'Tarun (Telugu actor)',
    'manoj': 'Manchu Manoj', 'satyadev': 'Satyadev (actor)', 'saitej': 'Sai Durgha Tej',
    'vaisshnav': 'Panja Vaisshnav Tej', 'suhas': 'Suhas (Telugu actor)', 'karthikeya': 'Kartikeya Gummakonda',
    'kalyanram': 'Nandamuri Kalyan Ram', 'sivaji': 'Sivaji (Telugu actor)', 'regina': 'Regena Cassandrra',
    'anjali': 'Anjali (actress)', 'samyuktha': 'Samyuktha (actress)', 'sneha': 'Sneha (actress)',
    'simran': 'Simran (actress)', 'laya': 'Laya (actress)', 'satya': 'Satya (Telugu actor)',
}
# Redirects to a person's page that are not the person's name.
NOT_NAMES = {'Srija', 'Kitna (film)', 'A.P.J. Abdul Kalam (film)', 'Bull Bulbul Bandook', 'Rowdy Pictures',
             'Dacoit (film)', 'Dacoit A Love Story', 'A Love Story (2026 film)', 'Love Story (2026 film)', 'Draft:Dacoit (film)',
             'Sarada (unreleased film)', 'Sarada (2016 film)', 'Veerudu', 'Choosinodiki Choosinanta', 'Chusinodiki Chusinantha'}
# Names that other actors share, so an unlinked mention needs a second source.
COMMON = set('ali sunil ajay srikanth naresh ravi nani ram rajendra pragathi venumadhav raghubabu srihari '
             'trisha gopi venky nag rana sreddy nassar balayya subbaraju jayasudha nagababu charan '
             'siddharth arjun vishal vijay vikram suriya karthi dhanush kamal ajith '
             'uday tarun vishnu manoj sumanth sivaji sushanth rohit akhil navdeep nikhil siddhu aadi aadhi suhas '
             'satya satyadev roshan santosh karthikeya kalyanram prudhvi brahmaji anjali samyuktha malvika sneha '
             'simran laya asin sadha hansika meera swathi'.split())
# Checked by hand: (Wikipedia page, cast id).
ALWAYS = {
    ('Hanu-Man', 'ravi'), ('Kalki 2898 AD', 'keerthy'),  # credited voice of a character
    ('Vedam (film)', 'anushka'),  # her voice was dubbed; the page words it unusually
    ('Nene Raju Nene Mantri', 'catherine'),  # "voice over" there means that her voice was dubbed
    ('Masala (2013 film)', 'anjali'),  # a lead; only one of her three characters is a portrait
    ('Jilla', 'brahmi'),  # deleted from the Tamil version only
    ('Magadheera', 'chiru'),  # appears in person; archive footage was used as well
}
NEVER = {
    ('Mahanati', 'charan'),  # a child actor with the same name
    ('Baadshah (2013 film)', 'mahesh'),  # narrator
    ('Ayalaan', 'siddharth'),  # voice only
    ('Grahanam', 'suriya'),  # other actors with the same name
    ('Kabzaa (2023 film)', 'chiru'),  # other actors with a similar name
    ('Jodhaa Akbar', 'sesh'),  # singer
    ('My Name Is Shruthi', 'saitej'), ('Genius (2012 film)', 'bhumika'),  # other actors with a similar name
    ('Indian 2', 'kajal'),  # seen only in a preview of the next film
}


def cached(name, make):
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        data = make()
        with open(path + '.part', 'w') as f:
            json.dump(data, f)
        os.replace(path + '.part', path)
    with open(path) as f:
        return json.load(f)


def request(url, data=None, headers=None):
    body = urllib.parse.urlencode(data).encode() if data else None
    for _ in range(20):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, body, {**AGENT, **(headers or {})}), timeout=90)
        except urllib.error.HTTPError as e:
            if e.code not in (429, 502, 503):
                raise
            time.sleep(int(e.headers.get('retry-after') or 20) + 1)
    raise RuntimeError(f'{url} keeps refusing requests')


def wiki(titles, **params):
    """Yield (asked-for title, page) for up to 50 titles at a time, following redirects."""
    for start in range(0, len(titles), 50):
        chunk, pages, moved, more = titles[start:start + 50], {}, {}, {}
        while True:
            r = json.load(request('https://en.wikipedia.org/w/api.php', dict(
                action='query', format='json', formatversion=2, redirects=1,
                titles='|'.join(chunk), **params, **more)))
            q = r.get('query', {})
            for kind in ('normalized', 'redirects'):
                moved.update({x['from']: x['to'] for x in q.get(kind, [])})
            for p in q.get('pages', []):
                old = pages.setdefault(p['title'], p)
                if old is not p:
                    old.setdefault('redirects', []).extend(p.get('redirects', []))
                    for k in ('revisions', 'pageprops'):
                        if k in p:
                            old[k] = p[k]
            if 'continue' not in r:
                break
            more = r['continue']
        for t in chunk:
            u = moved.get(t, t)
            yield t, pages.get(moved.get(u, u))


def wiki_text(titles):
    out = {}
    for t, p in wiki(titles, prop='revisions', rvprop='content', rvslots='main'):
        out[t] = {'page': p['title'], 'text': p['revisions'][0]['slots']['main']['content']} if p and 'revisions' in p else None
    return out


def sparql(query):
    r = request('https://query.wikidata.org/sparql', {'query': query}, {'Accept': 'text/csv'})
    return list(csv.DictReader(io.TextIOWrapper(r, 'utf-8')))


letters = lambda s: re.sub(r'[^a-z0-9]', '', re.sub(r'\(.*?\)', '', s).lower())
key = lambda s: re.sub(r'[^a-z0-9]', '', s.lower().replace('&', 'and'))
qid = lambda url: url.rsplit('/', 1)[-1]
plain_title = lambda t: re.sub(r'\s*\([^()]*(?:film|series|soundtrack)[^()]*\)$', '', t)

# ---- People ----
ALL_CARDS = re.findall(r"^  \['(\w+)', [\"'](.+?)[\"'], '", open(os.path.join(ROOT, 'src/cast.js')).read(), re.M)
ORDER = {i: n for n, (i, _) in enumerate(ALL_CARDS)}
# Tamil films with a Tamil star in the lead that were made in Telugu or released dubbed in it, chosen by
# hand in tamil-leads.json, by Wikipedia page. Dubbed films carry their Telugu title in
# curated-titles.json, with the original title as another spelling.
LEADS = json.load(open(os.path.join(ROOT, 'scripts/tamil-leads.json')))
LEAD_PAGES = {page for pages in LEADS.values() for page in pages}


def get_people():
    pages = {i: PAGES.get(i, name) for i, name in ALL_CARDS}
    found = dict(wiki(list(pages.values()), prop='redirects|pageprops', rdlimit='max', ppprop='disambiguation|wikibase_item'))
    people = {}
    for i, t in pages.items():
        p = found[t]
        assert p and 'pageprops' in p and 'disambiguation' not in p['pageprops'], f'{i}: no page for {t}'
        people[i] = {'names': [p['title']] + [r['title'] for r in p.get('redirects', [])], 'qid': p['pageprops']['wikibase_item']}
    ids = ' '.join('wd:' + p['qid'] for p in people.values())
    imdb = {qid(r['p']): r['imdb'] for r in sparql(f'SELECT ?p ?imdb WHERE {{ VALUES ?p {{ {ids} }} ?p wdt:P345 ?imdb }}')}
    for p in people.values():
        p['imdb'] = imdb.get(p['qid'])
    return people


PEOPLE = cached('people.json', get_people)
LINK, NAME = {}, {}
for i, card_name in ALL_CARDS:
    for t in PEOPLE[i]['names'] + [card_name]:
        if t in NOT_NAMES:
            continue
        if t != card_name or t in PEOPLE[i]['names']:
            LINK[t[0].upper() + t[1:]] = i
        if letters(t):
            NAME[letters(t)] = i


# ---- Films ----
WIKILINK = re.compile(r'\[\[([^\]|#]+)[^\]|]*(?:\|([^\]]*))?\]\]')


def is_telugu(text):
    """Whether the opening sentence calls this a Telugu film, up to the word "film"."""
    text = re.sub(r'<ref.*?</ref>', '', re.sub(r'<ref[^>]*/>', '', text), flags=re.S)
    m = re.search(r"^'''.*?\b(?:is|was) an? (.*)", text, re.M)
    return bool(m and 'Telugu' in re.split(r'\bfilm\b(?![^\[]*\]\])', WIKILINK.sub(lambda w: w[2] or w[1], m[1]))[0])


def lead_year(text, fallback):
    text = re.sub(r'<ref.*?</ref>', '', re.sub(r'<ref[^>]*/>', '', text), flags=re.S)
    lead = re.search(r"^'''.*", text, re.M)
    stated = lead and re.search(r'\b(?:is|was) an? (?:[A-Z][a-z]+ )?((?:19|20)\d\d)\b', lead[0])
    if stated:
        return int(stated[1])
    years = [int(y) for y in re.findall(r'(?:19|20)\d\d', lead[0][:600])] if lead else []
    return next((y for y in years if abs(y - fallback) < 3), fallback)


def get_films():
    rows = sparql('''SELECT ?title (MIN(YEAR(?d)) AS ?y) WHERE {
      ?film wdt:P364 wd:Q8097; wdt:P577 ?d. FILTER(YEAR(?d) >= 2000)
      ?a schema:about ?film; schema:isPartOf <https://en.wikipedia.org/>; schema:name ?title. } GROUP BY ?title''')
    films = {r['title']: int(r['y']) for r in rows}
    lists = wiki_text([f'List of Telugu films of {y}' for y in range(FIRST_YEAR, LAST_YEAR + 1)])
    for name, page in lists.items():
        if not page:
            print('No page:', name)
            continue
        for t in re.findall(r"''+\s*\[\[([^\]|#]+)", page['text']):
            films.setdefault(t.strip().replace('_', ' '), int(name[-4:]))
    for t, c in CURATED.items():
        films.setdefault(t, int(c['year']))
    for t in LEAD_PAGES:
        films.setdefault(t, 0)
    # Films in the actors' own filmographies, for those the two sources above miss.
    names = [n for p in PEOPLE.values() for n in p['names'][:1]]
    names += [re.sub(r' \(.*', '', n) + ' filmography' for n in names]
    names += ['List of Brahmanandam performances', 'Venkatesh filmography', 'Nagarjuna filmography']
    for page in wiki_text(names).values():
        for t in re.findall(r"''+\s*\[\[([^\]|#]+)", page['text'] if page else ''):
            films.setdefault(t.strip().replace('_', ' '), 0)
    return films


CURATED = json.load(open(os.path.join(ROOT, 'scripts/curated-titles.json')))
# Names the same film goes by elsewhere, such as Salute for Satyam (2008), chosen by hand, by Wikipedia page.
OTHER_NAMES = json.load(open(os.path.join(ROOT, 'scripts/other-names.json')))
FILMS = cached('films.json', get_films)
TEXT = cached('pages.json', lambda: wiki_text(list(FILMS)))
# People missing from a film's Cast section whom both IMDb or Wikidata and their own Wikipedia
# filmography name, checked by hand to be on screen. By Wikipedia page.
EXTRA_CAST = json.load(open(os.path.join(ROOT, 'scripts/extra-cast.json')))
# Re-cuts of films already in the list. Their names point to the originals in other-names.json.
RECUTS = {'Baahubali: The Epic'}
CHOSEN = LEAD_PAGES | set(CURATED)  # these may mention Telugu only further down
FILM = {}  # by page title, so two links to one page count once
for t, y in FILMS.items():
    p = TEXT[t]
    # The yearly lists sometimes link to an unrelated page, or to the original in another language.
    if p and p['page'] not in FILM and p['page'] not in RECUTS and ('Telugu' in p['text'][:6000] or p['page'] in CHOSEN) \
            and not re.search(r'TV series|film series|franchise', p['page']) \
            and not re.search(r"^'''.{0,400}\b(?:television|web|TV|streaming) series\b", p['text'], re.M):
        # A filmography (year 0) also lists films in other languages, including remakes of Telugu films.
        if y or p['page'] in LEAD_PAGES or (is_telugu(p['text']) and lead_year(p['text'], 0)):
            FILM[p['page']] = {'text': p['text'], 'year': y or lead_year(p['text'], 0)}


def get_items():
    out, pages = [], list(FILM)
    for start in range(0, len(pages), 400):
        names = ' '.join(json.dumps(t, ensure_ascii=False) + '@en' for t in pages[start:start + 400])
        out += sparql(f'''SELECT ?title ?imdb ?cast WHERE {{ VALUES ?title {{ {names} }}
          ?a schema:name ?title; schema:isPartOf <https://en.wikipedia.org/>; schema:about ?film.
          OPTIONAL {{ ?film wdt:P345 ?imdb }} OPTIONAL {{ ?film wdt:P161 ?cast }} }}''')
    return out


BY_QID = {p['qid']: i for i, p in PEOPLE.items()}
BY_NM = {p['imdb']: i for i, p in PEOPLE.items() if p['imdb']}
IMDB_ID, OTHER = {}, collections.defaultdict(set)  # OTHER: cast ids given by IMDb or Wikidata
for r in cached('items.json', get_items):
    if r['imdb']:
        IMDB_ID[r['title']] = r['imdb']
    if qid(r['cast']) in BY_QID:
        OTHER[r['title']].add(BY_QID[qid(r['cast'])])


def get_imdb():
    wanted, votes, cast = set(IMDB_ID.values()), {}, []
    with gzip.open(request('https://datasets.imdbws.com/title.ratings.tsv.gz'), 'rt', encoding='utf-8') as f:
        for line in f:
            tt, _, n = line.rstrip('\n').split('\t')
            if tt in wanted:
                votes[tt] = int(n)
    with gzip.open(request('https://datasets.imdbws.com/title.principals.tsv.gz'), 'rt', encoding='utf-8') as f:
        for line in f:
            tt, _, nm, job = line.split('\t', 4)[:4]
            if nm in BY_NM and tt in wanted and job in ('actor', 'actress', 'self'):
                cast.append([tt, nm])
    return {'votes': votes, 'cast': cast}


IMDB = cached('imdb.json', get_imdb)
page_of = collections.defaultdict(list)
for page, tt in IMDB_ID.items():
    page_of[tt].append(page)
for tt, nm in IMDB['cast']:
    for page in page_of[tt]:
        OTHER[page].add(BY_NM[nm])

# ---- Reading a Cast section ----
DUBBED = re.compile(r'\(?[^()]*(?:voice[ds]?\s*(?:-?over)?\s*(?:dubbed)?\s*by|dubbed by|\[\[dubbing\|voiced\]\] by)'
                    r'[^()]*(?:\([^()]*\)[^()]*)*\)?', re.I)
ABSENT = re.compile(r'archiv|narrat|voice\s*-?\s*over|\(voice(?: only)?\)|photo(?:graph(?:ic)?)?\s+(?:appearance|presence)|in a photo|'
                    r'photo shown|portrait|deleted|footage', re.I)


def linked(text):
    names = (a.strip().replace('_', ' ') for a, _ in WIKILINK.findall(text))
    return {LINK[a[0].upper() + a[1:]] for a in names if a and a[0].upper() + a[1:] in LINK}


def read_cast(page, text):
    text = re.sub(r'<!--.*?-->', '', text, flags=re.S)
    text = re.sub(r'<ref.*?</ref>', '', re.sub(r'<ref[^>]*/>', '', text), flags=re.S)
    head = re.search(r'^(==+)[ \t]*[^=\n]*\bcast\b[^=\n]*?[ \t]*==+[ \t]*$', text, re.M | re.I)
    if not head:
        return set()
    end = re.search(r'^={2,%d}[^=]' % len(head[1]), text[head.end():], re.M)
    section = text[head.end():head.end() + end.start() if end else None]
    cast = set()
    for line in re.split(r'\n|<br ?/?>|\|\|', section):
        line = line.strip(' *#:;|!')
        # Only the part before the role: "[[A]] as [[B]]'s son" is about A.
        actor = re.split(r'\s+as\s+|\s+[–—-]\s+|\.\.\.|…', line, maxsplit=1)[0]
        sure = linked(actor)
        names = re.split(r',|\band\b|&|\x00|/', WIKILINK.sub('\x00', actor).replace("'''", '').replace("''", ''))
        maybe = {NAME[letters(n)] for n in names if letters(n) in NAME} - sure
        sure |= {i for i in maybe if i not in COMMON or i in OTHER[page] or i in linked(text)}
        shown = WIKILINK.sub(lambda w: w[2] or w[1], line)
        if 'narration' in shown or ABSENT.search(DUBBED.sub('', shown)):
            sure = {i for i in sure if (page, i) in ALWAYS}
        cast |= sure
    return {i for i in cast if (page, i) not in NEVER}


rows = []
for page, f in FILM.items():
    cast, known = read_cast(page, f['text']), CURATED.get(page)
    cast |= {i for i, pages in LEADS.items() if page in pages} | set(EXTRA_CAST.get(page, []))
    year = int(known['year']) if known else lead_year(f['text'], f['year'])
    if len(cast) < 2 or not FIRST_YEAR <= year <= LAST_YEAR:
        continue
    rows.append({'page': page, 'title': known['title'] if known else plain_title(page), 'year': year, 'cast': cast,
                 'aliases': list(known['aliases']) if known else [], 'votes': IMDB['votes'].get(IMDB_ID.get(page), 0)})
# Films without a usable Cast section on Wikipedia. Each person in extra-films.json is named by two
# sources: IMDb, and either cast_source, the cast column of the Wikipedia yearly list in source, or the
# film's entry in that person's own filmography on Wikipedia (source then names one of those people).
for e in json.load(open(os.path.join(ROOT, 'scripts/extra-films.json'))):
    if any(IMDB_ID.get(r['page']) == e['imdb'] for r in rows):
        print('Now has its own page, remove from extra-films.json:', e['title'])
        continue
    rows.append({'page': e['source'], 'title': e['title'], 'year': e['year'], 'cast': set(e['cast']),
                 'aliases': list(e['aliases']), 'votes': 0, 'extra': True})
missing = LEAD_PAGES - {r['page'] for r in rows}
assert not missing, f'tamil-leads.json names pages that are not in the list: {missing}'
rows.sort(key=lambda r: (-r['votes'], r['page'], r['title']))

# ---- Other spellings, from Wikipedia redirects ----
WORDS = {'one': '1', 'two': '2', 'ii': '2', 'three': '3', 'iii': '3'}
numbers = lambda s: sorted(re.findall(r'\d+', ' '.join(WORDS.get(w, w) for w in re.findall(r'[a-z]+|\d+', s.lower()))))


def is_spelling(name, title):
    a, main = key(name), key(re.split(r'[:–-]', title)[0])
    if len(a) < 4 or numbers(name) != numbers(title) or re.search(r'[^\x20-\x7e]|[(/|;#]|^draft|^untitled|\b(?:film|cast|song|movie)\b', name, re.I):
        return False
    like = lambda b: difflib.SequenceMatcher(None, a, b).ratio()
    return like(key(title)) >= .78 or (len(main) > 3 and like(main) >= .85)


def get_redirects():
    return {t: [r['title'] for r in p.get('redirects', [])] for t, p in wiki([r['page'] for r in rows if not r.get('extra')], prop='redirects', rdlimit='max')}


REDIRECTS = cached('redirects.json', get_redirects)
for r in rows:
    # Names chosen by hand, and the name of the page, may be shared: the cards on the table settle which film is meant.
    r['chosen'] = [] if r.get('extra') else r['aliases'] + OTHER_NAMES.get(r['page'], []) + [plain_title(r['page'])]
    r['aliases'] = (r['chosen'] or r['aliases']) + [n for n in map(plain_title, [] if r.get('extra') else REDIRECTS.get(r['page'], [])) if is_spelling(n, r['title'])]
same = collections.defaultdict(list)
for r in rows:
    same[key(r['title'])].append(r)
uses = collections.Counter(k for r in rows for k in {key(a) for a in r['aliases']})
for r in rows:
    seen, keep = {key(r['title'])}, []
    for a in r['aliases']:
        if key(a) not in seen and (a in r.get('chosen', []) or key(a) not in same and uses[key(a)] == 1):
            seen.add(key(a))
            keep.append(a)
    r['aliases'] = keep
for films in same.values():
    if len(films) > 1:  # Kushi (2001) and Kushi (2023) both answer to "Kushi"
        for r in films:
            name = r['title']
            r['title'], r['aliases'] = f"{name} ({r['year']})", [name] + r['aliases']
names = collections.Counter(r['title'] for r in rows)
rows = [r for r in rows if names[r['title']] == 1 or print('Dropped, same title and year:', r['page'])]

# ---- Write ----
HEAD = '''// Built by scripts/build_movies.py. Each row: title | year | English Wikipedia page | cast ids | other spellings
// Films released from 2001 on, most popular first (by IMDb votes). Cast ids come from the Cast section of
// the named Wikipedia page and were compared with IMDb and Wikidata. Rows naming a yearly list or an actor instead come
// from scripts/extra-films.json (two sources agree on the cast). People who only narrate, or appear
// only in photos, archive footage or deleted scenes, are left out.
const text = `
'''
path = os.path.join(ROOT, 'src/movies.js')
tail = re.search(r'\n`;\n.*', open(path).read(), re.S)[0]
lines = ['|'.join([r['title'], str(r['year']), r['page'].replace(' ', '_'), ' '.join(sorted(r['cast'], key=ORDER.get)),
                   ';'.join(r['aliases'])]) for r in rows]
assert not any('`' in l or '\\' in l or l.count('|') != 4 for l in lines)
with open(path, 'w') as f:
    f.write(HEAD + '\n'.join(lines) + tail)

count = collections.Counter(i for r in rows for i in r['cast'])
total = sum(count.values())
backed = sum(len(r['cast'] & OTHER[r['page']]) for r in rows)
pairs = {(a, b) for r in rows for a in r['cast'] for b in r['cast'] if a < b}
print(f'{len(rows)} films, {total} credits ({backed} also in IMDb or Wikidata), '
      f'{len(pairs)} of {len(ALL_CARDS) * (len(ALL_CARDS) - 1) // 2} pairs share a film')
print('Fewest films:', sorted(((count[i], i) for i, _ in ALL_CARDS))[:12])
print('In IMDb or Wikidata only (left out):', sum(len(OTHER[r['page']] - r['cast']) for r in rows))
