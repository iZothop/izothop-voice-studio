/** Built-in stress lexicon, personal dictionary, and safe auto-marking. */

import { applyStressMarkup, COMBINING_ACUTE } from "./tts-markup.ts";

const LETTER = /[A-Za-zА-Яа-яЁёІіЇїЄєҐґ]/;
const WORD_RE = /[A-Za-zА-Яа-яЁёІіЇїЄєҐґ][A-Za-zА-Яа-яЁёІіЇїЄєҐґ\u0300-\u036f]*/g;
const PERSONAL_KEY = "sonara-stress-lexicon";
const VOWELS = "аеёиоуыэюяАЕЁИОУЫЭЮЯaeiouyAEIOUY";

export type HomographHit = {
  word: string;
  bare: string;
  start: number;
  end: number;
  forms: string[];
  hints: string[];
  chosen?: string;
};

export type StressPass = {
  text: string;
  hits: HomographHit[];
  changed: boolean;
};

export type StressEntry = {
  bare: string;
  forms: string[];
  hints?: string[];
  kind: "unique" | "homograph";
};

const UNIQUE_PAIRS: Array<[string, string]> = [
  ["звонит", "звонИт"],
  ["звонят", "звонЯт"],
  ["позвонит", "позвонИт"],
  ["включит", "включИт"],
  ["включишь", "включИшь"],
  ["облегчит", "облегчИт"],
  ["торты", "тОрты"],
  ["тортов", "тОртов"],
  ["договор", "договОр"],
  ["договоры", "договОры"],
  ["договоров", "договОров"],
  ["красивее", "красИвее"],
  ["жалюзи", "жалюзИ"],
  ["каталог", "каталОг"],
  ["каталога", "каталОга"],
  ["квартал", "квартАл"],
  ["кварталы", "квартАлы"],
  ["средства", "срЕдства"],
  ["обеспечение", "обеспечЕние"],
  ["ходатайство", "ходАтайство"],
  ["украинский", "украИнский"],
  ["украинская", "украИнская"],
  ["феномен", "фенОмен"],
  ["баловать", "баловАть"],
  ["балует", "балУет"],
  ["черпать", "чЕрпать"],
  ["кухонный", "кУхонный"],
  ["сливовый", "слИвовый"],
  ["оптовый", "оптОвый"],
  ["оптовая", "оптОвая"],
  ["газопровод", "газопровОд"],
  ["мусоропровод", "мусоропровОд"],
  ["недуг", "недУг"],
  ["некролог", "некролОг"],
  ["опека", "опЕка"],
  ["откупорить", "откУпорить"],
  ["сосредоточение", "сосредотОчение"],
  ["виденье", "видЕнье"],
  ["виденья", "видЕнья"],
  ["видением", "вИдением"],
  ["видение", "вИдение"],
  ["видения", "вИдения"],
  ["мгновенье", "мгновЕнье"],
  ["мгновенья", "мгновЕнья"],
  ["мгновение", "мгновЕние"],
  ["вдохновенье", "вдохновЕнье"],
  ["вдохновение", "вдохновЕние"],
  ["томленье", "томлЕнье"],
  ["упоенье", "упоЕнье"],
  ["волненье", "волнЕнье"],
  ["волнения", "волнЕния"],
  ["утешенье", "утешЕнье"],
  ["сновиденье", "сновидЕнье"],
  ["уединенье", "уединЕнье"],
  ["забвенье", "забвЕнье"],
  ["творенье", "творЕнье"],
  ["стремленье", "стремлЕнье"],
  ["впечатленье", "впечатлЕнье"],
  ["рассужденье", "рассуждЕнье"],
  ["поколенье", "поколЕнье"],
  ["приключенье", "приключЕнье"],
  ["чудный", "чУдный"],
  ["чудное", "чУдное"],
  ["чудная", "чУдная"],
  ["мимолетное", "мимолЕтное"],
  ["мимолетной", "мимолЕтной"],
  ["гений", "гЕний"],
  ["девица", "девИца"],
  ["девицы", "девИцы"],
  ["молодец", "молодЕц"],
  ["тополь", "тОполь"],
  ["тополя", "топОля"],
  ["роща", "рОща"],
  ["свеча", "свечА"],
  ["свечи", "свЕчи"],
  ["прекрасный", "прекрАсный"],
  ["прекрасное", "прекрАсное"],
  ["красоты", "красотЫ"],
];

const HOMOGRAPH_ROWS: Array<[string, string[], string[]]> = [
  ["замок", ["зАмок", "замОк"], ["крепость", "запор"]],
  ["замка", ["зАмка", "замкА"], ["крепости", "запора"]],
  ["замке", ["зАмке", "замкЕ"], ["в крепости", "в запоре"]],
  ["мука", ["мУка", "мукА"], ["мука (зерно)", "мука (страдание)"]],
  ["муки", ["мУки", "мукИ"], ["муки (зерно)", "муки (страдание)"]],
  ["стоит", ["стОит", "стоИт"], ["стоит (цена)", "стоит (на месте)"]],
  ["стоят", ["стОят", "стоЯт"], ["стоят (цена)", "стоят (на месте)"]],
  ["потом", ["потОм", "пОтом"], ["потом (затем)", "потом (через пот)"]],
  ["уже", ["ужЕ", "Уже"], ["уже (раньше)", "уже (уже, междометие/у́же)"]],
  ["белки", ["бЕлки", "белкИ"], ["белки (зверьки)", "белки (протеины)"]],
  ["атлас", ["Атлас", "атлАс"], ["атлас (карты)", "атлас (ткань)"]],
  ["кружки", ["крУжки", "кружкИ"], ["кружки (чашки)", "кружки (собрания)"]],
  ["парить", ["пАрить", "парИть"], ["парить (паром)", "парить (в небе)"]],
  ["духи", ["дУхи", "духИ"], ["духи (существа)", "духи (парфюм)"]],
  ["хлопок", ["хлОпок", "хлопОк"], ["хлопок (ткань)", "хлопок (удар)"]],
  ["коса", ["кОса", "косА"], ["коса (волосы)", "коса (орудие)"]],
  ["пропасть", ["прОпасть", "пропАсть"], ["пропасть (бездна)", "пропасть (исчезнуть)"]],
  ["небо", ["нЕбо", "небО"], ["небо (над нами)", "небо (нёбо)"]],
  ["души", ["дУши", "душИ"], ["души (род.)", "души (глагол)"]],
  ["села", ["сЕла", "селА"], ["села (глагол)", "сёла / селения"]],
  ["дорого", ["дОрого", "дорогО"], ["дорого (цена)", "дорого (наречие/краткое)"]],
  ["дороги", ["дорОги", "дорогИ"], ["дороги (пути)", "дороги (дороги сердцу)"]],
  ["пища", ["пИща", "пищА"], ["пища (еда)", "пища (причастие редк.)"]],
  ["замок", ["зАмок", "замОк"], ["крепость", "запор"]],
];

function uniqueByBare(entries: StressEntry[]): Map<string, StressEntry> {
  const map = new Map<string, StressEntry>();
  for (const e of entries) {
    if (!map.has(e.bare)) map.set(e.bare, e);
  }
  return map;
}

const UNIQUE = uniqueByBare(UNIQUE_PAIRS.map(([bare, form]) => ({ bare, forms: [form], kind: "unique" as const })));
const HOMOGRAPHS = uniqueByBare(
  HOMOGRAPH_ROWS.map(([bare, forms, hints]) => ({ bare, forms, hints, kind: "homograph" as const })),
);

export function listUniqueEntries(): StressEntry[] {
  return [...UNIQUE.values()];
}

export function listHomographEntries(): StressEntry[] {
  return [...HOMOGRAPHS.values()];
}

export function stripStressMarks(text: string): string {
  return text.replace(/[\u0300-\u036f]/g, "").replace(/([A-Za-zА-Яа-яЁёІіЇїЄєҐґ])\+([A-Za-zА-Яа-яЁёІіЇїЄєҐґ])/g, "$1$2");
}

export function identityKey(text: string): string {
  return stripStressMarks(text).toLocaleLowerCase("ru-RU");
}

export function textsMatchWithoutStress(a: string, b: string): boolean {
  return identityKey(a) === identityKey(b);
}

function isVowel(ch: string): boolean {
  return VOWELS.includes(ch);
}

export function hasManualStress(word: string): boolean {
  if (/[\u0300-\u036f]/.test(word)) return true;
  if (LETTER.test(word) && /\+/.test(word) && /[A-Za-zА-Яа-яЁё].*\+.*[A-Za-zА-Яа-яЁё]/.test(word)) {
    return true;
  }
  const letters = [...word];
  const capVowels: number[] = [];
  for (let i = 0; i < letters.length; i++) {
    const ch = letters[i]!;
    if (isVowel(ch) && ch === ch.toLocaleUpperCase("ru-RU") && ch !== ch.toLocaleLowerCase("ru-RU")) {
      capVowels.push(i);
    }
  }
  if (capVowels.length === 0) return false;
  if (capVowels.length === 1 && capVowels[0] === 0) return false;
  return capVowels.length >= 1;
}

export function bareWord(word: string): string {
  return identityKey(word);
}

function fitCase(original: string, form: string): string {
  const o0 = original[0];
  if (!o0) return form;
  const oUpper = o0 === o0.toLocaleUpperCase("ru-RU") && o0 !== o0.toLocaleLowerCase("ru-RU");
  if (!oUpper) return form;
  const f0 = form[0];
  if (!f0) return form;
  const fLower = f0 === f0.toLocaleLowerCase("ru-RU");
  if (fLower) return `${f0.toLocaleUpperCase("ru-RU")}${form.slice(1)}`;
  return form;
}

export function loadPersonalLexicon(): Record<string, string> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(PERSONAL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === "string" && typeof v === "string" && k && v) {
        out[identityKey(k)] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function savePersonalStress(bare: string, form: string): Record<string, string> {
  const next = loadPersonalLexicon();
  const key = identityKey(bare);
  if (!key || !form) return next;
  next[key] = form;
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(PERSONAL_KEY, JSON.stringify(next));
    } catch {
      /* ignore quota */
    }
  }
  return next;
}

export function clearPersonalStress(bare: string): Record<string, string> {
  const next = loadPersonalLexicon();
  delete next[identityKey(bare)];
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(PERSONAL_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }
  return next;
}

function lookupForm(bare: string, personal: Record<string, string>): { form: string; hit?: HomographHit } | null {
  if (personal[bare]) return { form: personal[bare]! };
  const unique = UNIQUE.get(bare);
  if (unique?.forms[0]) return { form: unique.forms[0] };
  return null;
}

export function findHomographs(text: string): HomographHit[] {
  const hits: HomographHit[] = [];
  const re = new RegExp(WORD_RE.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const word = m[0];
    if (hasManualStress(word)) continue;
    const bare = bareWord(word);
    const entry = HOMOGRAPHS.get(bare);
    if (!entry) continue;
    hits.push({
      word,
      bare,
      start: m.index,
      end: m.index + word.length,
      forms: entry.forms,
      hints: entry.hints ?? entry.forms,
    });
  }
  return hits;
}

/**
 * Apply unique and personal stresses. Words that already have a manual
 * mark (+, combining acute, or an inner capital vowel) are left untouched.
 * Homographs are reported, not auto-picked (unless they are in the personal lexicon).
 */
export function applyAutoStress(
  text: string,
  opts: { personal?: Record<string, string> } = {},
): StressPass {
  const personal = opts.personal ?? loadPersonalLexicon();
  const re = new RegExp(WORD_RE.source, "g");
  let out = "";
  let last = 0;
  let changed = false;
  const hits: HomographHit[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    out += text.slice(last, m.index);
    const word = m[0];
    last = m.index + word.length;
    if (hasManualStress(word)) {
      out += word;
      continue;
    }
    const bare = bareWord(word);
    if (HOMOGRAPHS.has(bare) && !personal[bare]) {
      hits.push({
        word,
        bare,
        start: out.length,
        end: out.length + word.length,
        forms: HOMOGRAPHS.get(bare)!.forms,
        hints: HOMOGRAPHS.get(bare)!.hints ?? HOMOGRAPHS.get(bare)!.forms,
      });
      out += word;
      continue;
    }
    const found = lookupForm(bare, personal);
    if (!found) {
      out += word;
      continue;
    }
    const next = fitCase(word, found.form);
    if (next !== word) changed = true;
    out += next;
  }
  out += text.slice(last);
  return { text: out, hits, changed: changed || out !== text };
}

export function replaceHomograph(text: string, hit: HomographHit, form: string): string {
  const fitted = fitCase(hit.word, form);
  return `${text.slice(0, hit.start)}${fitted}${text.slice(hit.end)}`;
}

/** Accept a model markup only if it differs solely by stress marks. */
export function acceptStressMarkup(source: string, marked: string): string | null {
  const trimmed = marked.replace(/^\s*```(?:text)?\s*|\s*```\s*$/g, "").replace(/^\s*"|"\s*$/g, "");
  if (!trimmed.trim()) return null;
  if (!textsMatchWithoutStress(source, trimmed)) return null;
  return trimmed;
}

export function wireStress(text: string): string {
  return applyStressMarkup(text);
}

export { COMBINING_ACUTE };
