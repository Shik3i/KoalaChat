/** Local emoji catalog with German and English search keywords; no network requests. */
export type EmojiCategoryId = "smileys" | "gestures" | "hearts" | "nature" | "food" | "objects";

export type EmojiEntry = {
  char: string;
  keywords: string;
};

export type EmojiCategory = {
  id: EmojiCategoryId;
  emojis: EmojiEntry[];
};

const e = (char: string, keywords: string): EmojiEntry => ({ char, keywords });

export const emojiCategories: EmojiCategory[] = [
  {
    id: "smileys",
    emojis: [
      e("😀", "grinsen lachen freude grin happy smile"),
      e("😃", "lachen fröhlich glücklich gut drauf freude happy smile joy cheerful glad"),
      e("😄", "lachen freude fröhlich glücklich strahlen grin smile happy joyful"),
      e("😁", "grinsen zähne grin beam smile"),
      e("😆", "lachen haha xd laugh grin"),
      e("😅", "schweiß lachen nervös sweat grin"),
      e("🤣", "rofl lachen tränen laugh lol"),
      e("😂", "lachen tränen freude lol joy tears"),
      e("🙂", "lächeln leicht smile slight"),
      e("🙃", "kopfstand ironie upside down"),
      e("😉", "zwinkern wink"),
      e("😊", "lächeln rot verlegen blush smile"),
      e("😇", "engel heilig angel halo"),
      e("🥰", "verliebt herzen love hearts smile"),
      e("😍", "verliebt herzaugen love heart eyes"),
      e("🤩", "begeistert sterne star struck wow"),
      e("😘", "kuss herz kiss love"),
      e("😋", "lecker zunge yum tongue"),
      e("😜", "zwinkern zunge frech wink tongue"),
      e("🤪", "verrückt albern crazy goofy"),
      e("🤨", "skeptisch augenbraue raised eyebrow"),
      e("🧐", "monokel prüfen monocle inspect"),
      e("🤓", "nerd brille schlau glasses smart"),
      e("😎", "cool sonnenbrille sunglasses"),
      e("🥳", "party feiern geburtstag celebrate"),
      e("😏", "schmunzeln smirk"),
      e("😒", "genervt unzufrieden unamused"),
      e("🙄", "augen rollen genervt eye roll"),
      e("😬", "grimasse peinlich grimace awkward"),
      e("😌", "erleichtert ruhig relieved calm"),
      e("😔", "nachdenklich traurig pensive sad"),
      e("😪", "müde schläfrig sleepy tired"),
      e("😴", "schlafen müde zzz sleep tired"),
      e("😷", "maske krank mask sick"),
      e("🤒", "fieber krank thermometer sick"),
      e("🤕", "verband verletzt hurt bandage"),
      e("🤢", "übel krank nauseated sick"),
      e("🤮", "übergeben kotzen vomit sick"),
      e("🥵", "heiß schwitzen hot"),
      e("🥶", "kalt frieren cold freezing"),
      e("🥴", "schwindelig betrunken woozy"),
      e("😵", "schwindelig ko dizzy"),
      e("🤯", "mind blown kopf explosion"),
      e("🤠", "cowboy hut hat"),
      e("😕", "verwirrt confused"),
      e("😟", "besorgt worried"),
      e("😮", "überrascht erstaunt baff staunen oh wow mund offen surprised amazed shocked"),
      e("😯", "erstaunt überrascht verblüfft sprachlos hushed surprised stunned"),
      e("😲", "schockiert erstaunt überrascht krass fassungslos astonished shocked"),
      e("😳", "errötet peinlich flushed embarrassed"),
      e("🥺", "betteln bitte hundeaugen pleading puppy"),
      e("😦", "erschrocken frowning"),
      e("😨", "angst fearful scared"),
      e("😰", "nervös angst schweiß anxious"),
      e("😥", "erleichtert traurig disappointed"),
      e("😢", "weinen traurig cry sad tear"),
      e("😭", "heulen weinen sob cry sad"),
      e("😱", "schreien schock scream shock"),
      e("😖", "frustriert confounded"),
      e("😞", "enttäuscht disappointed sad"),
      e("😤", "wütend dampf triumph angry"),
      e("😡", "wütend sauer rot angry mad"),
      e("🤬", "fluchen wütend swearing angry"),
      e("🤫", "leise pssst shush quiet"),
      e("🤔", "nachdenken grübeln thinking hmm"),
      e("🤭", "kichern hand mund giggle"),
      e("🥱", "gähnen müde yawn tired"),
      e("🤗", "umarmen hug"),
      e("🫡", "salutieren respekt salute"),
      e("🫠", "schmelzen peinlich melting"),
      e("🫣", "linsen verstecken peeking"),
      e("💀", "tot schädel skull dead"),
      e("👻", "geist gespenst ghost"),
      e("🤖", "roboter bot ki robot ai"),
      e("💩", "kacke mist poop"),
    ],
  },
  {
    id: "gestures",
    emojis: [
      e("👍", "daumen hoch ok gut ja thumbs up yes like"),
      e("👎", "daumen runter nein schlecht thumbs down no"),
      e("👌", "ok perfekt gut okay"),
      e("✌️", "peace sieg zwei victory"),
      e("🤞", "daumen drücken glück fingers crossed luck"),
      e("🤟", "liebe rock love you"),
      e("🤘", "rock metal horns"),
      e("🤙", "anrufen locker call me shaka"),
      e("👋", "winken hallo tschüss wave hello bye"),
      e("🤚", "hand stopp halt raised hand"),
      e("👏", "klatschen applaus bravo clap applause"),
      e("🙌", "jubeln hände hoch celebrate hooray"),
      e("🤝", "handschlag abgemacht deal handshake"),
      e("🙏", "danke bitte beten pray thanks please"),
      e("💪", "stark muskel kraft strong muscle"),
      e("👀", "augen schauen blick eyes look see"),
      e("🧠", "gehirn schlau denken brain smart"),
      e("🫂", "umarmung trost hug"),
      e("🫶", "herz hände liebe heart hands"),
      e("🤦", "facepalm kopf fassen"),
      e("🤷", "schulterzucken egal shrug"),
      e("🙋", "melden frage hand heben raise hand"),
    ],
  },
  {
    id: "hearts",
    emojis: [
      e("❤️", "herz rot liebe heart red love"),
      e("🧡", "herz orange heart"),
      e("💛", "herz gelb heart yellow"),
      e("💚", "herz grün heart green"),
      e("💙", "herz blau heart blue"),
      e("💜", "herz lila violett heart purple"),
      e("🖤", "herz schwarz heart black"),
      e("🤍", "herz weiß heart white"),
      e("💔", "gebrochenes herz broken heart"),
      e("❣️", "herz ausrufezeichen heart exclamation"),
      e("💕", "zwei herzen two hearts love"),
      e("💖", "funkelndes herz sparkling heart"),
      e("💘", "herz pfeil amor cupid"),
      e("🔥", "feuer heiß flamme fire lit hot"),
      e("✨", "sterne funkeln glitzer sparkles magic"),
      e("⭐", "stern favorit star"),
      e("🌟", "leuchtender stern glowing star"),
      e("💥", "boom explosion knall"),
      e("💯", "hundert prozent perfekt 100"),
      e("🎉", "party konfetti feiern tada celebration"),
      e("🎊", "konfetti party ball"),
      e("🎈", "ballon geburtstag balloon"),
      e("🏆", "pokal gewinner sieg trophy win"),
      e("🥇", "gold medaille erster medal first"),
    ],
  },
  {
    id: "nature",
    emojis: [
      e("🐨", "koala bär tier maskottchen bear animal"),
      e("🐶", "hund welpe dog puppy"),
      e("🐱", "katze miau cat"),
      e("🐭", "maus mouse"),
      e("🦊", "fuchs fox"),
      e("🐻", "bär bear"),
      e("🐼", "panda"),
      e("🐸", "frosch frog"),
      e("🐵", "affe monkey"),
      e("🦉", "eule owl"),
      e("🐝", "biene bee"),
      e("🦋", "schmetterling butterfly"),
      e("🐢", "schildkröte langsam turtle"),
      e("🐙", "oktopus krake octopus"),
      e("🐳", "wal meer whale"),
      e("🌱", "pflanze keimling grün sprout plant"),
      e("🌿", "eukalyptus blatt kraut herb leaf"),
      e("🌳", "baum wald tree forest"),
      e("🌸", "blüte kirschblüte blume flower blossom"),
      e("🌻", "sonnenblume sunflower"),
      e("☀️", "sonne wetter warm sun"),
      e("🌤️", "sonne wolke wetter sun cloud"),
      e("🌧️", "regen wetter rain"),
      e("⛈️", "gewitter blitz sturm storm"),
      e("❄️", "schnee kalt winter snow"),
      e("🌈", "regenbogen rainbow"),
      e("🌙", "mond nacht schlafen moon night"),
    ],
  },
  {
    id: "food",
    emojis: [
      e("☕", "kaffee tasse pause coffee cup"),
      e("🍵", "tee grün tea"),
      e("🍺", "bier prost beer"),
      e("🍻", "bier anstoßen prost cheers"),
      e("🍷", "wein rotwein wine"),
      e("🥂", "sekt anstoßen feiern champagne cheers"),
      e("🍕", "pizza essen"),
      e("🍔", "burger essen"),
      e("🍟", "pommes fries"),
      e("🌮", "taco"),
      e("🍣", "sushi"),
      e("🍜", "nudeln ramen suppe"),
      e("🍰", "kuchen torte geburtstag cake"),
      e("🎂", "geburtstag torte kerzen birthday cake"),
      e("🍫", "schokolade süß chocolate"),
      e("🍪", "keks cookie"),
      e("🍎", "apfel obst apple"),
      e("🍌", "banane obst banana"),
      e("🍓", "erdbeere obst strawberry"),
      e("🥑", "avocado"),
    ],
  },
  {
    id: "objects",
    emojis: [
      e("💻", "laptop computer arbeit code"),
      e("🖥️", "monitor bildschirm desktop"),
      e("📱", "handy smartphone telefon phone"),
      e("🎧", "kopfhörer musik audio headphones"),
      e("🎤", "mikrofon audio sprache mic"),
      e("📷", "kamera foto camera"),
      e("🎬", "film video klappe movie"),
      e("🎵", "musik note lied song"),
      e("🎮", "spiel gaming controller"),
      e("📚", "bücher lernen lesen books"),
      e("📝", "notiz schreiben text memo note"),
      e("📌", "pin anheften wichtig"),
      e("📎", "büroklammer anhang paperclip"),
      e("🔒", "schloss sicher verschlüsselt lock secure"),
      e("🔑", "schlüssel passwort key"),
      e("🔔", "glocke benachrichtigung bell notify"),
      e("📅", "kalender termin datum calendar"),
      e("⏰", "wecker uhr zeit alarm clock"),
      e("⏳", "sanduhr warten zeit hourglass"),
      e("💡", "idee glühbirne tipp idea bulb"),
      e("🔧", "werkzeug einstellung wrench tool"),
      e("🚀", "rakete start schnell rocket launch"),
      e("✈️", "flugzeug reise urlaub plane travel"),
      e("🚗", "auto fahren car"),
      e("🏠", "haus zuhause home"),
      e("✅", "haken erledigt ja check done"),
      e("❌", "kreuz falsch nein cross no"),
      e("⚠️", "warnung achtung warning"),
      e("❓", "fragezeichen frage question"),
      e("❗", "ausrufezeichen wichtig exclamation"),
    ],
  },
];

const RECENT_KEY = "koala.recentEmojis";
const MAX_RECENT = 16;
const allEntries = emojiCategories.flatMap((cat) => cat.emojis);

const categoryAliases: Record<EmojiCategoryId, string> = {
  smileys: "smiley gesicht gefühl gefühle emotion emotionen stimmung laune face mood feeling",
  gestures: "geste gesten hand hände daumen finger gesture hands",
  hearts: "herz herzen liebe romantik mögen heart love romance",
  nature: "natur tier tiere wetter pflanze pflanzen blume nature animal weather plant",
  food: "essen trinken nahrung hunger durst kaffee snack food drink eat hungry",
  objects: "objekt objekte gegenstand technik arbeit büro tool work tech object",
};

const entryCategoryByChar = new Map<string, EmojiCategoryId>();
for (const cat of emojiCategories) {
  for (const item of cat.emojis) {
    if (!entryCategoryByChar.has(item.char)) entryCategoryByChar.set(item.char, cat.id);
  }
}

export function emojiSemanticText(entry: EmojiEntry): string {
  const cat = entryCategoryByChar.get(entry.char);
  const alias = cat ? categoryAliases[cat] : "";
  return `${entry.char} ${cat ?? ""} ${alias} ${entry.keywords}`.trim();
}

export function allEmojiEntries(): readonly EmojiEntry[] {
  return allEntries;
}

/** Lightweight bounded Levenshtein distance for typo-tolerant emoji search (e.g. "fröhglich" → "fröhlich"). */
function editDistance(a: string, b: string, maxDist: number): number {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const prev = new Uint16Array(b.length + 1);
  const curr = new Uint16Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev.set(curr);
  }
  return prev[b.length];
}

function scoreTerm(term: string, entry: EmojiEntry, tokens: readonly string[], categoryText: string): number {
  if (entry.char === term) return 10;
  if (tokens.includes(term)) return 6;
  if (tokens.some((tok) => tok.startsWith(term))) return 4.5;
  if (entry.keywords.includes(term)) return 3.5;
  if (categoryText.includes(term)) return 1.5;
  const maxDist = term.length >= 7 ? 2 : term.length >= 4 ? 1 : 0;
  if (maxDist > 0) {
    for (const tok of tokens) {
      if (tok.length < 3) continue;
      const dist = editDistance(term, tok, maxDist);
      if (dist <= maxDist) return maxDist === 2 && dist === 2 ? 2.2 : 3.0;
    }
  }
  return 0;
}

const entryTokensCache = new Map<string, string[]>();
function tokensFor(entry: EmojiEntry): string[] {
  let list = entryTokensCache.get(entry.char);
  if (!list) {
    list = entry.keywords.toLowerCase().split(/\s+/u).filter(Boolean);
    entryTokensCache.set(entry.char, list);
  }
  return list;
}

const germanStopWords = new Set(["ich", "bin", "mir", "ist", "das", "ein", "eine", "der", "die", "sehr", "total", "mal", "bitte", "mit", "für", "und", "oder", "auf", "am", "im", "i", "am", "im", "very", "the", "a", "an", "to", "for"]);

export function searchEmojis(query: string): EmojiEntry[] {
  const rawTerms = query.trim().toLowerCase().replace(/[^\p{L}\p{N}\s\p{Extended_Pictographic}]+/gu, " ").split(/\s+/u).filter(Boolean);
  if (!rawTerms.length) return allEntries;
  const filtered = rawTerms.filter((tok) => !germanStopWords.has(tok));
  const terms = filtered.length ? filtered : rawTerms;
  const scored: Array<{ entry: EmojiEntry; score: number }> = [];
  for (const entry of allEntries) {
    const cat = entryCategoryByChar.get(entry.char);
    const catText = cat ? `${cat} ${categoryAliases[cat]}` : "";
    const tokens = tokensFor(entry);
    let total = 0;
    let matched = 0;
    for (const term of terms) {
      const s = scoreTerm(term, entry, tokens, catText);
      if (s > 0) {
        total += s;
        matched++;
      }
    }
    if (matched === terms.length) {
      scored.push({ entry, score: total });
    } else if (terms.length > 1 && matched > 0 && total >= 3) {
      scored.push({ entry, score: total * (matched / terms.length) * 0.6 });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((item) => item.entry);
}

export function getRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function recordRecentEmoji(char: string) {
  try {
    const next = [char, ...getRecentEmojis().filter((item) => item !== char)].slice(0, MAX_RECENT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* ignore storage restrictions */ }
}
