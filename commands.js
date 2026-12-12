// Parse only complete, explicit commands. Unrecognized speech must never launch an app.
const APPS = new Map([
  ['finder', 'finder'], ['파인더', 'finder'],
  ['safari', 'safari'], ['사파리', 'safari'],
  ['notes', 'notes'], ['메모', 'notes'],
  ['calendar', 'calendar'], ['캘린더', 'calendar'], ['달력', 'calendar'],
  ['calculator', 'calculator'], ['계산기', 'calculator'],
  ['music', 'music'], ['뮤직', 'music'], ['음악', 'music'],
]);

// Aliases are attached only to a favorite with the corresponding bundle ID.
const FAVORITE_ALIASES = new Map([
  ['com.citrolabs.ego.lite', ['ego lite', 'egolite', '이고 라이트', '에고 라이트']],
  ['com.mitchellh.ghostty', ['ghostty', '고스티', '고스티 터미널']],
  ['com.openai.codex', ['codex', '코덱스']],
  ['com.google.chrome', ['google chrome', 'chrome', '구글 크롬', '크롬']],
  ['com.anthropic.claudefordesktop', ['claude', '클로드']],
  ['com.google.geminimacos', ['gemini', '제미나이']],
  ['com.kakao.kakaotalkmac', ['kakaotalk', '카카오톡']],
  ['notion.id', ['notion', '노션']],
  ['md.obsidian', ['obsidian', '옵시디언']],
]);

function normalizeName(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

function safeAppName(name) {
  // Installed app names are data, not grammar. Refuse sentence-shaped names
  // so a conjunction or a second command can never become a launch target.
  return name.length > 0 && name.length <= 500
    && !/[\u0000-\u001f\u007f?!。！？,;:]/u.test(name)
    && !/(?:^|\s)(?:and|or|then|also|but|after|before|unless|while|when|because|if|until|instead|without|not|never|그리고|또는|혹은|및|아니고|말고|대신)(?:\s|$)/u.test(name)
    && !/[가-힣](?:이랑|랑|하고|와|과)\s+\S/u.test(name)
    && !/(?:^|\s)(?:열어|실행해|실행시켜|켜|취소)(?:줘|주세요|라)?(?:\s|$)/u.test(name);
}

function appIndex(apps) {
  const index = new Map();
  const add = (name, id) => {
    if (!safeAppName(name)) return;
    if (!index.has(name)) index.set(name, new Set());
    index.get(name).add(id);
  };
  for (const [name, id] of APPS) add(name, id);
  if (!Array.isArray(apps)) return index;
  for (const app of apps) {
    if (!app || typeof app !== 'object' || typeof app.id !== 'string' || !app.id || app.id !== app.id.trim()
      || typeof app.name !== 'string' || app.name.length > 500 || typeof app.bundle !== 'string') continue;
    const name = normalizeName(app.name);
    if (!safeAppName(name)) continue;
    add(name, app.id);
    const aliases = FAVORITE_ALIASES.get(normalizeName(app.bundle));
    if (aliases?.includes(name)) for (const alias of aliases) add(alias, app.id);
  }
  return index;
}

function appTarget(index, target, english) {
  const names = new Set([target.trim()]);
  // An app's actual name may itself end in "앱" or start with "the". Check
  // both the literal and grammatical readings, and reject if they disagree.
  for (const name of names) {
    const variants = english
      ? [name.replace(/^the\s+/u, ''), name.replace(/\s+(?:app|application|please)$/u, '')]
      : [name.replace(/(?:을|를)$/u, '').trim(), name.replace(/\s*앱$/u, '').trim()];
    for (const variant of variants) if (variant && variant !== name) names.add(variant);
  }
  const ids = new Set();
  for (const name of names) for (const id of index.get(name) || []) ids.add(id);
  return ids.size === 1 ? ids.values().next().value : null;
}

const KO_OPEN = '(?:열기|열어(?:\\s*(?:줘|주세요|주라|줄래|줄래요|주실래요))?|실행(?:하기|해(?:\\s*(?:줘|주세요|주라|줄래|줄래요))?|시켜(?:\\s*(?:줘|주세요|줄래|줄래요))?)|켜기|켜(?:\\s*(?:줘|주세요|주라|줄래|줄래요))?)';
const KO_OPEN_RE = new RegExp(`^(.+?)\\s*${KO_OPEN}$`, 'u');
const EN_OPEN_RE = /^(?:(?:please|can you|could you|would you|will you)\s+)?(?:open|launch|start)\s+(.+)$/u;

const NATIVE_NUMBERS = new Map([
  ['한', 1], ['하나', 1], ['두', 2], ['둘', 2], ['세', 3], ['셋', 3], ['네', 4], ['넷', 4],
  ['다섯', 5], ['여섯', 6], ['일곱', 7], ['여덟', 8], ['아홉', 9], ['열', 10],
]);
for (const [stem, value] of [['열', 10], ['스물', 20], ['서른', 30], ['마흔', 40], ['쉰', 50], ['예순', 60], ['일흔', 70], ['여든', 80], ['아흔', 90]]) {
  NATIVE_NUMBERS.set(stem, value);
  for (const [suffix, n] of [['한', 1], ['두', 2], ['세', 3], ['네', 4], ['다섯', 5], ['여섯', 6], ['일곱', 7], ['여덟', 8], ['아홉', 9]]) {
    NATIVE_NUMBERS.set(stem + suffix, value + n);
  }
}
NATIVE_NUMBERS.set('스무', 20);

const SINO_DIGITS = new Map(Object.entries({ 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 }));
const SINO_UNITS = new Map(Object.entries({ 십: 10, 백: 100, 천: 1000 }));
function koreanNumber(text) {
  if (/^\d+$/u.test(text)) {
    const number = Number(text);
    return Number.isSafeInteger(number) ? number : null;
  }
  if (NATIVE_NUMBERS.has(text)) return NATIVE_NUMBERS.get(text);
  if (text === '영' || text === '공') return 0;
  let total = 0, section = 0, digit = null, previousUnit = 10000, sawMan = false;
  for (const char of text) {
    if (SINO_DIGITS.has(char)) {
      if (digit !== null) return null;
      digit = SINO_DIGITS.get(char);
    } else if (SINO_UNITS.has(char)) {
      const unit = SINO_UNITS.get(char);
      if (unit >= previousUnit) return null;
      section += (digit ?? 1) * unit;
      digit = null;
      previousUnit = unit;
    } else if (char === '만' && !sawMan) {
      section += digit ?? 0;
      total += (section || 1) * 10000;
      section = 0;
      digit = null;
      previousUnit = 10000;
      sawMan = true;
    } else return null;
  }
  return total + section + (digit ?? 0);
}

const EN_SMALL = new Map(Object.entries({ zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 }));
const EN_TENS = new Map(Object.entries({ twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }));
const EN_NUMBER = '(?:\\d+|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|an|a)';
const EN_COMPONENT = new RegExp(`^(${EN_NUMBER})\\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\\b`, 'u');
const KO_COMPONENT = /^(\d+|[영공일이삼사오육칠팔구십백천만한하나두둘세셋네넷다섯여섯일곱여덟아홉열스물무서른마흔쉰예순흔든]+)\s*(시간|분|초)/u;

function englishNumber(text) {
  if (text === 'a' || text === 'an') return 1;
  if (/^\d+$/u.test(text)) {
    const number = Number(text);
    return Number.isSafeInteger(number) ? number : null;
  }
  if (EN_SMALL.has(text)) return EN_SMALL.get(text);
  const [tens, ones] = text.split(/[ -]/u);
  if (!EN_TENS.has(tens)) return null;
  return EN_TENS.get(tens) + (ones ? EN_SMALL.get(ones) : 0);
}

function duration(text) {
  let rest = text.trim(), previousUnit = 3601, seconds = 0, count = 0, language;
  while (rest) {
    const ko = rest.match(KO_COMPONENT);
    const en = ko ? null : rest.match(EN_COMPONENT);
    const match = ko || en;
    if (!match || (language && language !== (ko ? 'ko' : 'en'))) return null;
    language = ko ? 'ko' : 'en';
    const unit = ko
      ? ({ 시간: 3600, 분: 60, 초: 1 })[match[2]]
      : match[2].startsWith('h') ? 3600 : match[2].startsWith('m') ? 60 : 1;
    const number = ko ? koreanNumber(match[1]) : englishNumber(match[1]);
    if (number === null || !Number.isSafeInteger(number) || unit >= previousUnit) return null;
    seconds += number * unit;
    if (!Number.isSafeInteger(seconds) || seconds > 86400) return null;
    previousUnit = unit;
    count++;
    rest = rest.slice(match[0].length);
    if (ko && unit > 1) {
      const half = rest.match(/^\s*반/u);
      if (half) {
        seconds += unit / 2;
        if (seconds > 86400) return null;
        rest = rest.slice(half[0].length);
      }
    }
    if (!rest) break;
    if (ko) rest = rest.trimStart();
    else {
      const separator = rest.match(/^(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s+)/u);
      if (!separator) return null;
      rest = rest.slice(separator[0].length);
      if (!rest) return null;
    }
  }
  return count && seconds >= 1 && seconds <= 86400 ? seconds : null;
}

const TIMER_PATTERNS = [
  /^(.+?)\s*(?:동안\s*)?타이머(?:를)?(?:\s*(?:설정|시작|맞추기|맞춰(?:\s*(?:줘|주세요|줄래|줄래요))?|설정해(?:\s*(?:줘|주세요|줄래|줄래요))?|시작해(?:\s*(?:줘|주세요|줄래|줄래요))?))?$/u,
  /^타이머(?:를)?\s+(.+?)(?:으로|로)?(?:\s*(?:설정|시작|맞추기|맞춰(?:\s*(?:줘|주세요|줄래|줄래요))?|설정해(?:\s*(?:줘|주세요|줄래|줄래요))?|시작해(?:\s*(?:줘|주세요|줄래|줄래요))?))?$/u,
  /^(.+?)(?:으로|로)\s*타이머(?:를)?\s*(?:설정(?:해)?|시작(?:해)?|맞춰|켜|걸어|해)(?:\s*(?:줘|주세요|줄래|줄래요))?$/u,
  /^(.+?)\s*(?:동안\s*)?타이머(?:를)?\s*(?:켜|걸어|해)(?:\s*(?:줘|주세요|줄래|줄래요))?$/u,
  /^타이머(?:를)?\s+(.+?)(?:으로|로)?\s*(?:켜|걸어|해)(?:\s*(?:줘|주세요|줄래|줄래요))?$/u,
  /^(.+?)\s*(?:뒤|후)(?:에)?\s*알려\s*(?:줘|주세요|줄래|줄래요)$/u,
  /^(?:please\s+)?(?:set|start)\s+(?:a\s+|the\s+)?timer\s+for\s+(.+?)(?:\s+please)?$/u,
  /^(?:a\s+|the\s+)?timer\s+for\s+(.+)$/u,
  /^(?:please\s+)?(?:set|start)\s+(?:a\s+)?(.+?)\s+timer(?:\s+please)?$/u,
  /^remind me in\s+(.+)$/u,
];

// Each expression describes a whole utterance; no substring can trigger an action.
const HELP_PATTERNS = [
  /^(?:도움말|도움|명령어|사용법)(?:을|를)?(?:\s*(?:좀\s*)?(?:알려|보여)\s*(?:줘|주세요|줄래|줄래요))?$/u,
  /^도와\s*(?:줘|주세요|줄래|줄래요)$/u,
  /^(?:(?:지원(?:되는|하는)|가능한|사용\s*(?:가능한|할\s*수\s*있는)|(?:할|쓸)\s*수\s*있는)\s*)?(?:명령어|명령|기능)(?:\s*(?:목록|리스트))?(?:이|가|은|는|을|를)?(?:\s*(?:좀\s*)?(?:뭐(?:야|예요|가\s*있어)?|무엇(?:이야|인가요)|어떤\s*게\s*있어|있어|있어요|있나요|알려\s*(?:줘|주세요|줄래|줄래요)|보여\s*(?:줘|주세요|줄래|줄래요)))?$/u,
  /^(?:무슨|어떤)\s*(?:명령어|명령|기능)(?:이|가|을|를)?\s*(?:(?:할|쓸|사용할)\s*수\s*있(?:어|어요|니|나요|지)|있(?:어|어요|니|나요|지)|지원(?:해|해요|하니|하나요))$/u,
  /^(?:무엇(?:을|이)?|뭐(?:를)?|뭘)\s*할\s*수\s*있(?:어|어요|니|나요|지|습니까)$/u,
  /^(?:help(?: me)?(?: please)?|show(?: me)?(?: the)? help|commands|command list|(?:list of |available |supported )commands|(?:show(?: me)?|list)(?: the)?(?: available| supported| all)? commands|(?:show(?: me)?|list)(?: the)? list of commands)$/u,
  /^(?:what can (?:you|i) do|what can i ask you|what can you help(?: me)? with|what commands (?:are (?:available|supported)|do you support|can (?:you|i) (?:use|run|do))|what are (?:(?:the )?(?:available|supported)|your) commands)$/u,
];

const DIRECT_INTENTS = [
  ['customize', [
    /^(?:빠른\s*실행|앱(?:\s*목록)?|바로가기|즐겨찾기)(?:을|를|의)?\s*(?:편집|수정|설정)(?:\s*(?:열어|보여|해)(?:\s*(?:줘|주세요|줄래|줄래요))?)?$/u,
    /^(?:(?:edit|customize|configure) (?:the )?(?:quick launch|favorites|shortcuts|apps)|(?:quick launch|favorites|shortcut) settings)$/u,
  ]],
  ['date', [
    /^(?:오늘(?:은|이|의)?\s*)?(?:날짜(?:가|는|를)?(?:\s*(?:뭐야|뭐예요|알려\s*(?:줘|주세요|줄래|줄래요)|보여\s*(?:줘|주세요)))?|(?:며칠|몇\s*월\s*몇\s*일|무슨\s*요일|요일)(?:이야|이에요|인가요|이지|이니|입니까)?)$/u,
    /^(?:date|today(?:'s)? date|what(?:'s| is) (?:the |today(?:'s)? )?date(?: today)?|what day is it(?: today)?|what day of the week is it(?: today)?)$/u,
  ]],
  ['focus', [
    /^집중\s*모드(?:를)?(?:\s*(?:켜기|켜(?:\s*(?:줘|주세요|줄래|줄래요))?|시작(?:해(?:\s*(?:줘|주세요))?)?|활성화(?:해(?:\s*(?:줘|주세요))?)?))?$/u,
    /^(?:focus mode|(?:turn on|enable|start) (?:the )?focus mode)$/u,
  ]],
  ['unfocus', [
    /^(?:집중\s*모드(?:를)?\s*(?:끄기|꺼(?:\s*(?:줘|주세요|줄래|줄래요))?|종료(?:해(?:\s*(?:줘|주세요))?)?|해제(?:해(?:\s*(?:줘|주세요))?)?)|기본\s*화면(?:으로)?(?:\s*(?:돌아가(?:\s*(?:줘|주세요))?|보여\s*(?:줘|주세요)))?)$/u,
    /^(?:(?:turn off|disable|exit) (?:the )?focus mode|(?:back to )?(?:the )?(?:normal view|default screen))$/u,
  ]],
  ['history', [
    /^(?:작업\s*기록|작업\s*내역)(?:을|를)?(?:\s*(?:보여|열어|알려)\s*(?:줘|주세요|줄래|줄래요)|\s*확인(?:해(?:\s*(?:줘|주세요))?)?)?$/u,
    /^(?:(?:show(?: me)?|open|check) (?:the )?)?(?:task|activity|work) history$/u,
  ]],
  ['settings', [
    /^설정(?:을)?(?:\s*(?:열기|열어(?:\s*(?:줘|주세요|줄래|줄래요))?|보여\s*(?:줘|주세요)))?$/u,
    /^(?:(?:open|show(?: me)?) (?:the )?)?settings$/u,
  ]],
  ['usage', [
    /^(?:codex|코덱스)(?:의)?\s*(?:(?:남은\s*)?사용량(?:이|은|을|를)?(?:\s*(?:알려\s*(?:줘|주세요|줄래|줄래요)|보여\s*(?:줘|주세요)|확인(?:해(?:\s*(?:줘|주세요))?)?|(?:얼마나|얼마)\s*남았(?:어|어요|니|나요|지)?))?|(?:얼마나|얼마)\s*남았(?:어|어요|니|나요|지)?)$/u,
    /^(?:(?:show(?: me)?|check) (?:the )?)?codex usage$/u,
    /^how much codex(?: usage)? (?:is )?(?:left|remaining)$/u,
  ]],
];

/** Interpret a single text command without invoking any device or browser API. */
export function parseCommand(text, apps = []) {
  if (typeof text !== 'string' || text.length > 500) return { type: 'unknown' };
  const normalized = normalizeName(text);
  if (normalized === '?') return { type: 'help' };
  const question = /[?？][.!?。！？]*$/u.test(normalized);
  const command = normalized
    .replace(/[.!?。！？]+$/u, '').trim()
    .replace(/^(?:(?:hey|hi|헤이)\s+)?(?:자비스(?:야|아)?|아이온(?:아|야)?|jarvis|aion)(?:\s*[,，]\s*|\s+)/u, '');
  if (!command) return { type: 'unknown' };

  const koreanOpen = command.match(KO_OPEN_RE);
  const open = koreanOpen || command.match(EN_OPEN_RE);
  if (open) {
    const id = appTarget(appIndex(apps), open[1], !koreanOpen);
    // Bare Korean verb forms followed by a question mark can ask whether an app is open.
    if (id && !(question && /(?:열어|켜|실행해|실행시켜)$/u.test(command))) return { type: 'open', id };
  }

  if (/^(?:(?:현재|지금|맥|컴퓨터|시스템)\s*)?상태(?:가|는|를)?(?:\s*(?:좀\s*)?(?:알려\s*(?:줘|주세요|줄래|줄래요)|보여\s*(?:줘|주세요)|확인(?:해(?:\s*(?:줘|주세요))?)?|어때|어때요|어떤가요))?$/u.test(command)
    || /^(?:(?:show(?: me)?|check)\s+)?(?:(?:my|the|mac|system|computer)\s+)*(?:status|system status)$/u.test(command)
    || /^(?:what(?:'s| is)|how is) (?:my |the )?(?:mac |system |computer )?status$/u.test(command)
    || /^(?:(?:맥|시스템|현재)\s*)?(?:램|메모리|ram)(?:을|를|의)?\s*(?:사용(?:량|률)(?:이|은|을|를)?(?:\s*(?:알려\s*(?:줘|주세요|줄래|줄래요)|보여\s*(?:줘|주세요)|얼마(?:야|예요)|어때))?|얼마나\s*(?:써|써요|쓰고\s*있어|쓰고\s*있어요|사용해|사용해요))$/u.test(command)
    || /^(?:(?:show(?: me)?|check) (?:the )?)?(?:ram|memory) usage$/u.test(command)) return { type: 'status' };
  if (/^(?:(?:지금|현재)\s*)?(?:시간(?:이|을|은)?\s*)?몇\s*시(?:야|예요|인가요|니|지|인지\s*알려\s*(?:줘|주세요))?$/u.test(command)
    || /^(?:(?:지금|현재)\s*)?시간(?:이|을|은)?(?:\s*(?:좀\s*)?(?:뭐야|뭐예요|알려\s*(?:줘|주세요|줄래|줄래요)|보여\s*(?:줘|주세요)))?$/u.test(command)
    || /^(?:time|current time|what time is it(?: now)?|what(?:'s| is) the time(?: now)?|tell me (?:the time|what time it is))$/u.test(command)) return { type: 'time' };

  // NFKC turns the stray ㅇ in 명령ㅇ어 into U+110B. Fix typos only for help.
  const helpCommand = command.replace(/명령\u110b어|명령어어|명렁어/gu, '명령어');
  if (HELP_PATTERNS.some(pattern => pattern.test(helpCommand))) return { type: 'help' };

  for (const [type, patterns] of DIRECT_INTENTS) {
    if (patterns.some(pattern => pattern.test(command))) {
      // As with app launches, bare verbs in a question can ask about a state.
      if (question && ['focus', 'unfocus', 'settings'].includes(type) && /(?:켜|꺼|열어)$/u.test(command)) return { type: 'unknown' };
      return { type };
    }
  }
  if (/^(?:타이머(?:를)?\s*)?(?:취소(?:해(?:\s*(?:줘|주세요|줄래|줄래요))?)?|멈춰(?:\s*(?:줘|주세요))?|중지(?:해(?:\s*(?:줘|주세요))?)?)$/u.test(command)
    || /^(?:cancel|stop)(?:\s+(?:the\s+)?timer)?$/u.test(command)) return { type: 'cancel' };
  if (/^타이머(?:의|가|는)?\s*(?:남은\s*시간(?:이|을|은)?(?:\s*(?:얼마야|얼마예요|알려\s*(?:줘|주세요)|보여\s*(?:줘|주세요)))?|얼마나\s*남았(?:어|어요|니|나요|지)?|몇\s*(?:분|초)(?:이나)?\s*남았(?:어|어요|니|나요|지)?)$/u.test(command)
    || /^남은\s*타이머\s*시간(?:을)?(?:\s*(?:알려|보여)\s*(?:줘|주세요))?$/u.test(command)
    || /^(?:(?:얼마나|얼마)\s*남았(?:어|어요|니|나요|지)?|몇\s*(?:분|초)(?:이나)?\s*남았(?:어|어요|니|나요|지)?|남은\s*시간(?:을)?(?:\s*(?:알려|보여)\s*(?:줘|주세요))?)$/u.test(command)
    || /^(?:timer remaining|remaining (?:time )?(?:on|for) (?:the |my )?timer|how (?:much(?: time)?|long) (?:is )?(?:left|remaining)(?: (?:on|for) (?:the |my )?timer)?|how much longer)$/u.test(command)) return { type: 'remaining' };

  for (const pattern of TIMER_PATTERNS) {
    const match = command.match(pattern);
    if (!match) continue;
    const seconds = duration(match[1]);
    if (seconds !== null) return { type: 'timer', seconds };
  }
  return { type: 'unknown' };
}

// Suggestions are displayed only. A user must submit a full command or choose one.
export function commandSuggestions(value, timerActive = false, apps = []) {
  if (typeof value !== 'string' || value.length > 500) return [];
  const normalized = normalizeName(value);
  const text = normalized.replace(/\s+/gu, '');
  if (!text) return timerActive ? ['타이머 남은 시간','타이머 취소'] : [];

  const index = appIndex(apps), exact = appTarget(index, normalized, false);
  if (exact) {
    const hint = normalized + ' 열어줘';
    if (parseCommand(hint, apps).id === exact) {
      return /^(?:코덱스|codex)$/u.test(text) ? [hint, '코덱스 사용량'] : [hint];
    }
  }
  if (/타이머|timer|남은시간|남았|취소|분|초/.test(text)) {
    if (timerActive) return ['타이머 남은 시간','타이머 취소'];
    const length = text.match(/^(\d{1,5}(?:시간|분|초))$/u)?.[1];
    if (length && parseCommand(length + ' 타이머').type === 'timer') return [length + ' 타이머'];
    return ['5분 타이머','25분 타이머'];
  }
  const appHints = [], seen = new Set();
  for (const [name, ids] of index) {
    if (!name.replace(/\s+/gu, '').startsWith(text) || ids.size !== 1) continue;
    const id = ids.values().next().value, hint = name + ' 열어줘';
    if (seen.has(id) || parseCommand(hint, apps).id !== id) continue;
    seen.add(id);
    appHints.push(hint);
    if (appHints.length === 4) break;
  }
  if (appHints.length) return appHints;
  if (/빠른실행|바로가기|앱편집|즐겨찾기/u.test(text)) return ['빠른 실행 편집'];
  if (/코덱스|codex|사용량|한도/.test(text)) return ['코덱스 사용량'];
  if (/집중|모드|화면|focus/.test(text)) return ['집중 모드','기본 화면'];
  if (/작업|기록|history/.test(text)) return ['작업 기록'];
  if (/설정|마이크|오디오|settings/.test(text)) return ['설정 열어줘'];
  if (/시간|몇시|시각|날짜|오늘|요일|time|date/.test(text)) return ['몇 시야','오늘 날짜'];
  if (/맥|mac|상태|메모리|cpu|램/.test(text)) return ['맥 상태'];
  return [];
}
