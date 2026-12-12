// Parse only complete, explicit commands. Unrecognized speech must never launch an app.
const APPS = new Map([
  ['finder', 'finder'], ['파인더', 'finder'],
  ['safari', 'safari'], ['사파리', 'safari'],
  ['notes', 'notes'], ['메모', 'notes'],
  ['calendar', 'calendar'], ['캘린더', 'calendar'], ['달력', 'calendar'],
  ['calculator', 'calculator'], ['계산기', 'calculator'],
  ['music', 'music'], ['뮤직', 'music'], ['음악', 'music'],
]);

const KO_OPEN = '(?:열기|열어(?:\\s*(?:줘|주세요|주라|줄래|줄래요|주실래요))?|실행(?:하기|해(?:\\s*(?:줘|주세요|주라|줄래|줄래요))?|시켜(?:\\s*(?:줘|주세요|줄래|줄래요))?)|켜기|켜(?:\\s*(?:줘|주세요|주라|줄래|줄래요))?)';
const KO_OPEN_RE = new RegExp(`^(.+?)(?:\\s*앱)?(?:\\s*(?:을|를))?\\s*${KO_OPEN}$`, 'u');
const EN_OPEN_RE = /^(?:(?:please|can you|could you|would you|will you)\s+)?(?:open|launch|start)\s+(?:the\s+)?(.+?)(?:\s+(?:app|application))?(?:\s+please)?$/u;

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
  /^(.+?)\s*(?:뒤|후)(?:에)?\s*알려\s*(?:줘|주세요|줄래|줄래요)$/u,
  /^(?:set|start)\s+(?:a\s+|the\s+)?timer\s+for\s+(.+)$/u,
  /^(?:a\s+|the\s+)?timer\s+for\s+(.+)$/u,
  /^(?:set|start)\s+(?:a\s+)?(.+?)\s+timer$/u,
  /^remind me in\s+(.+)$/u,
];

/** Interpret a single text command without invoking any device or browser API. */
export function parseCommand(text) {
  if (typeof text !== 'string' || text.length > 500) return { type: 'unknown' };
  const normalized = text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
  const question = /[?？][.!?。！？]*$/u.test(normalized);
  const command = normalized
    .replace(/[.!?。！？]+$/u, '').trim()
    .replace(/^(?:(?:hey|hi|헤이)\s+)?(?:자비스(?:야|아)?|아이온(?:아|야)?|jarvis|aion)(?:\s*[,，]\s*|\s+)/u, '');
  if (!command) return { type: 'unknown' };

  const open = command.match(KO_OPEN_RE) || command.match(EN_OPEN_RE);
  if (open) {
    const id = APPS.get(open[1].trim());
    // Bare Korean verb forms followed by a question mark can ask whether an app is open.
    if (id && !(question && /(?:열어|켜|실행해|실행시켜)$/u.test(command))) return { type: 'open', id };
  }

  if (/^(?:(?:현재|지금|맥|컴퓨터|시스템)\s*)?상태(?:를)?(?:\s*(?:알려\s*(?:줘|주세요|줄래|줄래요)|보여\s*(?:줘|주세요)|확인(?:해(?:줘|주세요)?)?|어때|어때요))?$/u.test(command)
    || /^(?:(?:show|check)\s+)?(?:(?:my|the|mac|system|computer)\s+)*(?:status|system status)$/u.test(command)
    || /^what(?:'s| is) (?:my |the )?(?:mac |system |computer )?status$/u.test(command)) return { type: 'status' };
  if (/^(?:(?:지금|현재)\s*)?(?:몇\s*시(?:야|예요|인가요|니)?|시간(?:을)?(?:\s*(?:알려\s*(?:줘|주세요|줄래|줄래요)|보여\s*(?:줘|주세요)))?)$/u.test(command)
    || /^(?:time|current time|what time is it|what(?:'s| is) the time|tell me the time)$/u.test(command)) return { type: 'time' };
  if (/^(?:도움말|도움|명령어|사용법)(?:을|를)?(?:\s*(?:알려\s*(?:줘|주세요)|보여\s*(?:줘|주세요)))?$/u.test(command)
    || /^(?:무엇|뭐)(?:을|를)?\s*할 수 있(?:어|어요|니|나요)$/u.test(command)
    || /^(?:help|show help|commands|what can you do)$/u.test(command)) return { type: 'help' };
  if (/^(?:타이머(?:를)?\s*)?(?:취소(?:해(?:\s*(?:줘|주세요|줄래|줄래요))?)?|멈춰(?:\s*(?:줘|주세요))?|중지(?:해(?:\s*(?:줘|주세요))?)?)$/u.test(command)
    || /^(?:cancel|stop)(?:\s+(?:the\s+)?timer)?$/u.test(command)) return { type: 'cancel' };
  if (/^타이머(?:의|가|는)?\s*(?:남은\s*시간(?:을)?(?:\s*(?:알려\s*(?:줘|주세요)|보여\s*(?:줘|주세요)))?|얼마나\s*남았(?:어|어요|니|나요)?|몇\s*(?:분|초)\s*남았(?:어|어요|니|나요)?)$/u.test(command)
    || /^(?:timer remaining|remaining (?:time )?(?:on|for) (?:the )?timer|how (?:much time|long) (?:is )?(?:left|remaining) (?:on|for) (?:the )?timer)$/u.test(command)) return { type: 'remaining' };

  for (const pattern of TIMER_PATTERNS) {
    const match = command.match(pattern);
    if (!match) continue;
    const seconds = duration(match[1]);
    if (seconds !== null) return { type: 'timer', seconds };
  }
  return { type: 'unknown' };
}
