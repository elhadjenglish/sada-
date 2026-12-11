// Pronunciation lexicon for Speaking Rush (General American, ARPAbet without stress marks).
// Every word the game asks for has a hand-checked entry; so do the words a recogniser typically returns instead
// (minimal-pair rivals, homophones, names). Anything else falls back to letter-to-sound rules (g2p), which are
// approximate: the evaluator treats such words as weaker evidence.
// Several pronunciations are separated by "|".

const RAW = `
a AH|EY
am AE M
an AE N
and AE N D
angry AE NG G R IY
apple AE P AH L
appropriate AH P R OW P R IY AH T
are AA R
asked AE S K T|AE S T
at AE T
available AH V EY L AH B AH L
baby B EY B IY
back B AE K
bad B AE D
bag B AE G
banana B AH N AE N AH
bare B EH R
bath B AE TH
bear B EH R
bed B EH D
best B EH S T
between B IH T W IY N
bin B IH N
birthday B ER TH D EY
book B UH K
bottle B AA T AH L
brave B R EY V
bread B R EH D
breakfast B R EH K F AH S T
breathe B R IY DH
brother B R AH DH ER
brush B R AH SH
bull B UH L
bus B AH S
busy B IH Z IY
cake K EY K
calm K AA M|K AA L M
carat K EH R AH T
carrot K EH R AH T
chair CH EH R
child CH AY L D
clean K L IY N
close K L OW S|K L OW Z
clothes K L OW DH Z|K L OW Z
coffee K AA F IY|K AO F IY
comfortable K AH M F ER T AH B AH L|K AH M F T ER B AH L
cook K UH K
cup K AH P
day D EY
delicious D IH L IH SH AH S
develop D IH V EH L AH P
development D IH V EH L AH P M AH N T
dinner D IH N ER
dishes D IH SH AH Z
do D UW
don't D OW N T
door D AO R
early ER L IY
egg EH G
enthusiastic IH N TH UW Z IY AE S T IH K
environment IH N V AY R AH N M AH N T|IH N V AY ER N M AH N T
every EH V R IY|EH V ER IY
excited IH K S AY T AH D
extraordinary IH K S T R AO R D AH N EH R IY
family F AE M AH L IY|F AE M L IY
fan F AE N
fast F AE S T
father F AA DH ER
favorite F EY V R AH T|F EY V ER AH T
february F EH B Y UW EH R IY|F EH B R UW EH R IY
feel F IY L
few F Y UW
fine F AY N
first F ER S T
fish F IH SH
five F AY V
fork F AO R K
fresh F R EH SH
fridge F R IH JH
fried F R AY D
friend F R EH N D
fruit F R UW T
funny F AH N IY
glass G L AE S
go G OW
good G UH D
happy HH AE P IY
healthy HH EH L TH IY
help HH EH L P
helpful HH EH L P F AH L
honest AA N AH S T
how HH AW
hungry HH AH NG G R IY
i AY
i'm AY M
important IH M P AO R T AH N T
is IH Z
it IH T
juice JH UW S
karat K EH R AH T
kind K AY N D
late L EY T
later L EY T ER
leaf L IY F
leave L IY V
lemon L EH M AH N
library L AY B R EH R IY
love L AH V
lunch L AH N CH
map M AE P
meet M IY T
milk M IH L K
minute M IH N AH T
month M AH N TH
months M AH N TH S|M AH N S
morning M AO R N IH NG
mother M AH DH ER
my M AY
neighbor N EY B ER
neighbour N EY B ER
nice N AY S
no N OW
not N AA T
of AH V
onion AH N Y AH N
open OW P AH N
opinion AH P IH N Y AH N
opportunity AA P ER T UW N AH T IY
orange AO R AH N JH|AO R IH N JH
oven AH V AH N
over OW V ER
pack P AE K
pair P EH R
paper P EY P ER
pare P EH R
park P AA R K
particularly P ER T IH K Y AH L ER L IY
path P AE TH
pear P EH R
pen P EH N
people P IY P AH L
pepper P EH P ER
perfect P ER F IH K T
phone F OW N
piece P IY S
pillow P IH L OW
pin P IH N
please P L IY Z
pleasure P L EH ZH ER
pocket P AA K AH T
polite P AH L AY T
pop P AA P
potato P AH T EY T OW
prepare P R IH P EH R
probably P R AA B AH B L IY|P R AA B L IY
problem P R AA B L AH M
pronunciation P R AH N AH N S IY EY SH AH N
proud P R AW D
psychology S AY K AA L AH JH IY
pull P UH L
quiet K W AY AH T
read R IY D|R EH D
ready R EH D IY
responsibility R IY S P AA N S AH B IH L AH T IY
rice R AY S
river R IH V ER
rural R UH R AH L
sad S AE D
salty S AO L T IY
scared S K EH R D
seat S IY T
see S IY
seven S EH V AH N
sheep SH IY P
ship SH IH P
shower SH AW ER
shy SH AY
sick S IH K
sister S IH S T ER
sit S IH T
sixth S IH K S TH
sleep S L IY P
smart S M AA R T
sophisticated S AH F IH S T AH K EY T AH D
specifically S P AH S IH F IH K L IY
splash S P L AE SH
spring S P R IH NG
squirrel S K W ER AH L
stop S T AA P
street S T R IY T
strengths S T R EH NG K TH S|S T R EH NG TH S
sugar SH UH G ER
suite S W IY T
sweet S W IY T
t T IY
table T EY B AH L
take T EY K
tank T AE NG K
tea T IY
tee T IY
teeth T IY TH
temperature T EH M P ER AH CH ER|T EH M P R AH CH ER
thank TH AE NG K
the DH AH|DH IY
thick TH IH K
thin TH IH N
think TH IH NG K
thirst TH ER S T
thirsty TH ER S T IY
thoroughly TH ER OW L IY
thoughtful TH AO T F AH L
thousand TH AW Z AH N D
three TH R IY
tin T IH N
tired T AY ER D|T AY R D
to T UW
together T AH G EH DH ER
tomato T AH M EY T OW
tomorrow T AH M AA R OW
travel T R AE V AH L
tree T R IY
van V AE N
vanilla V AH N IH L AH
vast V AE S T
vegetable V EH JH T AH B AH L
very V EH R IY
view V Y UW
village V IH L AH JH
vine V AY N
vinegar V IH N AH G ER
vocabulary V OW K AE B Y AH L EH R IY
vulnerable V AH L N ER AH B AH L
walk W AO K
wash W AA SH
water W AO T ER
weak W IY K
weather W EH DH ER
wednesday W EH N Z D EY
week W IY K
whether W EH DH ER
window W IH N D OW
without W IH DH AW T|W IH TH AW T
women W IH M AH N
worked W ER K T
world W ER L D
worry W ER IY
you Y UW
your Y AO R

ban B AE N
bark B AA R K
bass B AE S
bat B AE T
bay B EY
be B IY
beach B IY CH
bean B IY N
bee B IY
been B IH N
ben B EH N
benn B EH N
berry B EH R IY
bet B EH T
bid B IH D
big B IH G
bill B IH L
bird B ER D
bob B AA B
bowl B OW L
breed B R IY D
bun B AH N
buy B AY
by B AY
cheap CH IY P
chip CH IH P
cub K AH B
fairy F EH R IY
fat F AE T
fee F IY
feather F EH DH ER
ferry F EH R IY
fin F IH N
for F AO R
four F AO R
free F R IY
fun F AH N
life L AY F
live L IH V|L AY V
mob M AA B
mouse M AW S
mouth M AW TH
offer AO F ER
pan P AE N
pass P AE S
pat P AE T
paul P AO L
pay P EY
pea P IY
peach P IY CH
penn P EH N
pick P IH K
pie P AY
pig P IH G
pill P IH L
pole P OW L
poll P OW L
pool P UW L
pub P AH B
sank S AE NG K
sat S AE T
set S EH T
sin S IH N
sing S IH NG
sink S IH NG K
tease T IY Z
thing TH IH NG
third TH ER D
tick T IH K
vary V EH R IY
vat V AE T
wetter W EH T ER
`;

// Homophones and letter names a recogniser may write for a correctly said word ("T" for tea, "too" for two, "write"
// for right). Hand-checked like the rest; added only where the main list has no entry, so they never change one.
const HOMOPHONES = `
to T UW|T AH
too T UW
two T UW
sea S IY
c S IY
bye B AY
right R AY T
write R AY T
rite R AY T
tee T IY
pea P IY
pee P IY
p P IY
bee B IY
be B IY
b B IY
u Y UW
ewe Y UW
why W AY
y W AY
eye AY
aye AY
r AA R
oh OW
o OW
owe OW
cue K Y UW
queue K Y UW
q K Y UW
know N OW
no N OW
hear HH IH R
here HH IH R
there DH EH R
their DH EH R
they're DH EH R
for F AO R|F ER
four F AO R
fore F AO R
one W AH N
won W AH N
eight EY T
ate EY T
son S AH N
sun S AH N
flower F L AW ER
flour F L AW ER
wait W EY T
weight W EY T
meet M IY T
meat M IY T
week W IY K
weak W IY K
road R OW D
rode R OW D
male M EY L
mail M EY L
sail S EY L
sale S EY L
tail T EY L
tale T EY L
pair P EH R
pear P EH R
pare P EH R
dear D IH R
deer D IH R
hole HH OW L
whole HH OW L
hour AW ER|AW R
our AW ER|AW R
night N AY T
knight N AY T
new N UW
knew N UW
not N AA T
knot N AA T
plain P L EY N
plane P L EY N
rain R EY N
reign R EY N
read R IY D|R EH D
reed R IY D
red R EH D
so S OW
sew S OW
some S AH M
sum S AH M
steal S T IY L
steel S T IY L
which W IH CH
witch W IH CH
wood W UH D
would W UH D
blue B L UW
blew B L UW
peace P IY S
piece P IY S
berry B EH R IY
bury B EH R IY
high HH AY
hi HH AY
allowed AH L AW D
aloud AH L AW D
fair F EH R
fare F EH R
feet F IY T
feat F IY T
hair HH EH R
hare HH EH R
heal HH IY L
heel HH IY L
made M EY D
maid M EY D
seen S IY N
scene S IY N
ant AE N T
aunt AE N T|AO N T
cell S EH L
sell S EH L
cent S EH N T
sent S EH N T
scent S EH N T
die D AY
dye D AY
due D UW
dew D UW
great G R EY T
grate G R EY T
in IH N
inn IH N
knows N OW Z
nose N OW Z
pause P AO Z
paws P AO Z
pour P AO R
poor P UH R|P AO R
role R OW L
roll R OW L
root R UW T
route R UW T|R AW T
sight S AY T
site S AY T
cite S AY T
stair S T EH R
stare S T EH R
tied T AY D
tide T AY D
toe T OW
tow T OW
way W EY
weigh W EY
wear W EH R
where W EH R
we W IY
wee W IY
`;

export const LEXICON = (() => {
  const m = new Map();
  const load = (text, keep) => {
    for (const line of text.split('\n')) {
      const s = line.trim();
      if (!s) continue;
      const i = s.indexOf(' ');
      const w = s.slice(0, i);
      if (keep && m.has(w)) continue; // homophones never replace a main entry
      m.set(w, s.slice(i + 1).split('|').map((p) => p.trim().split(/\s+/)));
    }
  };
  load(RAW, false);
  load(HOMOPHONES, true);
  return m;
})();

export const VOWELS = new Set(['AA', 'AE', 'AH', 'AO', 'AW', 'AY', 'EH', 'ER', 'EY', 'IH', 'IY', 'OW', 'OY', 'UH', 'UW']);

// Recognisers write numbers as digits ("3" for "three"). Spoken form of the numbers a learner may say.
const NUM = { 0: 'zero', 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine',
  10: 'ten', 11: 'eleven', 12: 'twelve', 13: 'thirteen', 20: 'twenty', 30: 'thirty', 100: 'hundred', 1000: 'thousand' };
const ORD = { '1st': 'first', '2nd': 'second', '3rd': 'third', '4th': 'fourth', '5th': 'fifth', '6th': 'sixth', '7th': 'seventh', '8th': 'eighth', '9th': 'ninth', '10th': 'tenth' };
export function spellNumber(tok) {
  if (ORD[tok]) return ORD[tok];
  if (/^\d+$/.test(tok) && NUM[Number(tok)]) return NUM[Number(tok)];
  return tok;
}

// Contractions a recogniser may expand or contract either way.
export const CONTRACTIONS = { "i'm": 'i am', "don't": 'do not', "it's": 'it is', "you're": 'you are', "can't": 'can not', "won't": 'will not', "let's": 'let us', "i'll": 'i will', "that's": 'that is' };

/**
 * Letter-to-sound fallback for words not in the lexicon. Approximate on purpose: it keeps the consonants that matter
 * for the contrasts practised here (P/B, V/F, TH, S/SH) reliable, vowels only roughly.
 */
export function g2p(word) {
  let w = String(word || '').toLowerCase().replace(/[^a-z']/g, '').replace(/'/g, '');
  if (!w) return [];
  const out = [];
  w = w.replace(/^kn/, 'n').replace(/^wr/, 'r').replace(/^ps/, 's').replace(/^gn/, 'n').replace(/^wh/, 'w');
  const magic = /[aeiou][^aeiouwy]e$/.test(w) && w.length > 3; // "fine", "cake"
  const longV = { a: 'EY', e: 'IY', i: 'AY', o: 'OW', u: 'UW' };
  let i = 0;
  const isV = (c) => 'aeiou'.includes(c);
  while (i < w.length) {
    const r = w.slice(i);
    const two = r.slice(0, 2), three = r.slice(0, 3);
    const push = (ph, n) => { out.push(...ph.split(' ')); i += n; };
    if (three === 'tch') { push('CH', 3); continue; }
    if (three === 'igh') { push('AY', 3); continue; }
    if (three === 'ght') { push('T', 3); continue; }
    if (three === 'tio' && w.slice(i + 3, i + 4) === 'n') { push('SH AH N', 4); continue; }
    if (two === 'th') { push(i === 0 && ['the', 'this', 'that', 'they', 'them', 'then', 'there', 'those', 'these', 'thus', 'than'].includes(w) ? 'DH' : 'TH', 2); continue; }
    if (two === 'sh') { push('SH', 2); continue; }
    if (two === 'ch') { push('CH', 2); continue; }
    if (two === 'ph') { push('F', 2); continue; }
    if (two === 'ck') { push('K', 2); continue; }
    if (two === 'ng') { push('NG', 2); continue; }
    if (two === 'qu') { push('K W', 2); continue; }
    if (two === 'gh') { push(i + 2 >= w.length && i > 0 ? 'F' : 'G', 2); continue; }
    if (two === 'ee' || two === 'ea' || two === 'ie' || two === 'ei') { push('IY', 2); continue; }
    if (two === 'oo') { push('UW', 2); continue; }
    if (two === 'ou' || two === 'ow') { push('AW', 2); continue; }
    if (two === 'ai' || two === 'ay') { push('EY', 2); continue; }
    if (two === 'oa') { push('OW', 2); continue; }
    if (two === 'oi' || two === 'oy') { push('OY', 2); continue; }
    if (two === 'au' || two === 'aw') { push('AO', 2); continue; }
    if (two === 'ew') { push('UW', 2); continue; }
    if ((two === 'er' || two === 'ir' || two === 'ur') && !isV(w[i + 2] || '')) { push('ER', 2); continue; }
    if (two === 'ar' && !isV(w[i + 2] || '')) { push('AA R', 2); continue; }
    if (two === 'or' && !isV(w[i + 2] || '')) { push('AO R', 2); continue; }
    const c = w[i];
    if (c === w[i + 1] && !isV(c)) { i += 1; continue; } // doubled consonant
    if (c === 'e' && i === w.length - 1 && i > 0) { i += 1; continue; } // silent final e
    if (isV(c)) {
      const isMagic = magic && i === w.length - 3;
      if (c === 'y') { push('IY', 1); continue; }
      push(isMagic ? longV[c] : { a: 'AE', e: 'EH', i: 'IH', o: 'AA', u: 'AH' }[c], 1);
      continue;
    }
    if (c === 'y') { push(i === 0 ? 'Y' : i === w.length - 1 ? (w.length <= 3 ? 'AY' : 'IY') : 'IH', 1); continue; }
    if (c === 'c') { push('eiy'.includes(w[i + 1] || '') ? 'S' : 'K', 1); continue; }
    if (c === 'g') { push('eiy'.includes(w[i + 1] || '') && i > 0 ? 'JH' : 'G', 1); continue; }
    if (c === 'x') { push(i === 0 ? 'Z' : 'K S', 1); continue; }
    if (c === 'j') { push('JH', 1); continue; }
    if (c === 'h') { push('HH', 1); continue; }
    if (c === 's' && i > 0 && isV(w[i - 1]) && isV(w[i + 1] || '')) { push('Z', 1); continue; }
    const map = { b: 'B', d: 'D', f: 'F', k: 'K', l: 'L', m: 'M', n: 'N', p: 'P', r: 'R', s: 'S', t: 'T', v: 'V', w: 'W', z: 'Z' };
    if (map[c]) { push(map[c], 1); continue; }
    i += 1;
  }
  return out;
}

/** Pronunciations of one token (list of phone arrays) and whether they came from the lexicon. */
export function pronounce(token) {
  const t = spellNumber(String(token || '').toLowerCase().replace(/’/g, "'").replace(/^'+|'+$/g, ''));
  if (!t) return { prons: [[]], known: true };
  if (t.includes(' ')) { // a spelled number like "one hundred" never happens here, but stay safe
    return { prons: [t.split(' ').flatMap((x) => pronounce(x).prons[0])], known: true };
  }
  const hit = LEXICON.get(t);
  if (hit) return { prons: hit, known: true };
  const derived = derive(t);
  if (derived) return { prons: derived, known: true };
  return { prons: [g2p(t)], known: false };
}

const VOICELESS = new Set(['P', 'T', 'K', 'F', 'TH']);
const SIBILANT = new Set(['S', 'Z', 'SH', 'ZH', 'CH', 'JH']);
/** Plural, -ed and -ing forms of a lexicon word ("vegetables", "worked", "helping"), or null. */
function derive(t) {
  const from = (stem, fn) => { const p = LEXICON.get(stem); return p ? p.map(fn) : null; };
  if (t.endsWith('es')) {
    const r = from(t.slice(0, -2), (p) => (SIBILANT.has(p[p.length - 1]) ? [...p, 'AH', 'Z'] : null));
    if (r && r.every(Boolean)) return r;
  }
  if (t.endsWith('s') && !t.endsWith('ss')) {
    const r = from(t.slice(0, -1), (p) => [...p, SIBILANT.has(p[p.length - 1]) ? 'AH Z' : VOICELESS.has(p[p.length - 1]) ? 'S' : 'Z'].flatMap((x) => x.split(' ')));
    if (r) return r;
  }
  if (t.endsWith('ed')) {
    const r = from(t.slice(0, -2), (p) => [...p, ...(['T', 'D'].includes(p[p.length - 1]) ? ['AH', 'D'] : VOICELESS.has(p[p.length - 1]) || p[p.length - 1] === 'SH' || p[p.length - 1] === 'CH' ? ['T'] : ['D'])])
      || from(t.slice(0, -1), (p) => [...p, 'D']);
    if (r) return r;
  }
  if (t.endsWith('ing')) {
    const r = from(t.slice(0, -3), (p) => [...p, 'IH', 'NG']) || from(`${t.slice(0, -3)}e`, (p) => [...p, 'IH', 'NG']);
    if (r) return r;
  }
  return null;
}
