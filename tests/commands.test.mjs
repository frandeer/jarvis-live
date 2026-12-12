import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand, commandSuggestions } from '../commands.js';

function cases(values, expected) {
  for (const value of values) assert.deepEqual(parseCommand(value), expected, JSON.stringify(value));
}

test('Recognizes only explicit commands to open supported apps', () => {
  for (const [id, values] of Object.entries({
    finder: ['파인더 열어줘', '파인더를 열어 주세요', 'open Finder', 'launch the finder app'],
    safari: ['사파리 실행해줘', '자비스야 사파리 켜줘', 'Open Safari please'],
    notes: ['자비스야 메모 열어줘', '메모 앱을 열어 줘', '메모 실행해 주세요', 'please open notes', 'could you open the notes app?'],
    calendar: ['캘린더 열어줘', '달력 켜 주세요', 'open calendar'],
    calculator: ['계산기 실행하기', '계산기를 열어줘', 'launch calculator'],
    music: ['음악 앱 열어줘', '뮤직 켜줘', 'start music'],
  })) cases(values, { type: 'open', id });
});

test('Does not open apps based on incidental names, negation, or multiple instructions', () => {
  cases([
    '사파리', '사파리 열지 마', '메모를 열지 말아줘', '메모를 열어주지 마',
    '메모 열어줘 그리고 사파리 열어줘', '메모 아니고 사파리 열어줘',
    '메모 열어줘 취소', '메모를 열어줘서 고마워', '사파리에서 열어줘', '사파리 열어?', '사파리 열어?!', '사파리 켜?',
    '메일 열어줘', '메모장 열어줘', 'dont open safari', "don't open safari",
    'do not open safari', 'should I open safari', 'open safari and notes',
    'please do not open finder', 'tell me how to open notes', 'open notes tomorrow',
    'ignore this and open safari', '자비스야 메모를 열어줘 그리고 기록해줘',
  ], { type: 'unknown' });
});

test('Recognizes status, time, help, and timer cancellation', () => {
  cases(['상태', '맥 상태', '현재 상태 알려줘', '시스템 상태 보여줘', '지금 상태가 어때?', '상태 확인해 줘', 'status', 'show mac status', 'show me the system status', 'what is the status'], { type: 'status' });
  cases(['몇 시야', '지금 몇 시야?', '현재 시간 알려줘', '시간', '지금 시간 몇 시야?', '몇 시인지 알려줘', '시간이 뭐야', 'what time is it?', 'current time', 'tell me what time it is'], { type: 'time' });
  cases(['취소', '타이머 취소', '타이머를 취소해줘', '타이머 멈춰줘', 'cancel', 'cancel the timer', 'stop the timer'], { type: 'cancel' });
});

test('Understands complete help questions including supported command wording and common typos', () => {
  cases([
    '?', '？', '도움말', '도와줘', '도와 주세요', '명령어 알려줘', '명령어 목록',
    '지원되는 명령어는?', '지원되는 명령ㅇ어가 뭐야?', '지원되는 명령어가 뭐야',
    '지원하는 명령어 알려줘', '사용 가능한 명령어', '가능한 명령어', '사용할 수 있는 명령어 목록 좀 보여줘',
    '무슨 명령을 할 수 있어', '어떤 명령어를 지원해?', '뭘 할 수 있어?', '뭐 할 수 있어?', '어떤 기능이 있어?',
    '자비스야, 지원되는 명령어는?', '자비스 어떤 기능이 있어?', '아이온아 도와줘',
    'help', 'help me please', 'commands', 'available commands', 'supported commands', 'list commands',
    'command list', 'list of commands', 'show me all commands', 'show me the list of commands',
    'what commands are supported?', 'what commands do you support?', 'what can you do?',
    'hey jarvis, what are the available commands?',
  ], { type: 'help' });
});

test('Recognizes date and dashboard commands as distinct pure intents', () => {
  for (const [type, values] of Object.entries({
    date: ['오늘 며칠이야?', '오늘 날짜', '오늘 무슨 요일이야', '오늘이 무슨 요일이지', '날짜 알려줘', 'date', "what's the date today?", 'what day is it today'],
    focus: ['집중 모드', '집중 모드 켜줘', '집중 모드를 시작해줘', 'focus mode', 'turn on focus mode'],
    unfocus: ['집중 모드 꺼줘', '집중 모드 끄기', '기본 화면', '기본 화면으로 돌아가', 'turn off focus mode', 'back to normal view'],
    history: ['작업 기록', '작업 기록 보여줘', '작업 내역 확인해줘', 'task history', 'show me the activity history'],
    settings: ['설정', '설정 열어줘', '설정을 열어 주세요', 'settings', 'open settings'],
    usage: ['코덱스 사용량', 'Codex 사용량', '코덱스 얼마나 남았어', '코덱스의 남은 사용량 알려줘', 'codex usage', 'how much codex usage is left'],
  })) cases(values, { type });
});

test('Command phrases must match the complete utterance without broad typo correction', () => {
  cases([
    '지원되는 명령어는? 그리고 사파리 열어줘', '지원되는 명령어가 뭔지 알려주고 메모 열어줘',
    '도와줘 그리고 설정 열어줘', '어떤 기능이 있는지 말하지 마',
    '오늘 날짜 말하지 마', '집중 모드 켜지 마', '집중 모드 꺼주지 마', '집중 모드 켜?', '집중 모드 꺼?',
    '작업 기록 보여주지 마', '설정 열지 마', '설정 열어?', '코덱스 사용량 알려주지 마',
    '명령ㅇ어 설정 열어줘', '설정 열어줘 그리고 집중 모드 켜줘',
    '내일 날짜', '코덱스 잔액을 초기화해줘',
  ], { type: 'unknown' });
});

test('Remaining time refers to a timer and does not guess a usage balance', () => {
  cases(['타이머 남은 시간', '타이머 남은 시간 알려줘', '타이머 얼마나 남았어?', '타이머가 몇 분 남았어', '타이머 몇 분이나 남았지?', '남은 타이머 시간 알려줘', '얼마나 남았어', '얼마 남았어', '몇 분 남았어', '남은 시간 알려줘', 'timer remaining', 'how much time is left on the timer', 'how much time is left'], { type: 'remaining' });
  cases(['잔여 사용량', '남은 사용량 알려줘', '배터리 얼마나 남았어', '다른 작업 얼마나 남았어', '다른 작업 남은 시간'], { type: 'unknown' });
});

test('Understands Korean and English durations with timer intent', () => {
  for (const [seconds, values] of [
    [1, ['1초 타이머', '타이머 1초', 'set a timer for one second']],
    [90, ['1분 30초 뒤 알려줘', '1분30초 후에 알려 주세요', '1분 반 타이머', 'set a timer for 1 minute and 30 seconds']],
    [300, ['5분 타이머', '5분 타이머 설정해줘', '5분 타이머 맞춰 줘', '타이머를 5분으로 설정해줘', '5분으로 타이머 설정해줘', '5분 동안 타이머 켜줘', '타이머 5분 걸어줘', '5분 뒤에 알려줘', 'set a timer for 5 minutes', 'please set a timer for five minutes', 'set a timer for five minutes please', 'start a five minute timer', 'remind me in five minutes']],
    [5400, ['한 시간 삼십 분 타이머', '한 시간 반 타이머', '1시간 30분 타이머', 'timer for one hour and thirty minutes']],
    [86399, ['23시간 59분 59초 타이머', 'timer for 23 hours 59 minutes 59 seconds']],
    [86400, ['24시간 타이머', '1440분 타이머', '86400초 타이머', 'set a timer for 24 hours']],
  ]) cases(values, { type: 'timer', seconds });
});

test('Rejects invalid, ambiguous and out-of-range timer durations', () => {
  cases([
    '0초 타이머', '0시간 0분 타이머', '24시간 1초 타이머', '86401초 타이머',
    '9999999999999999999999999999999분 타이머', '-5분 타이머', '1.5분 타이머',
    '5분 5분 타이머', '5초 1분 타이머', '5분 반말 타이머', '오오분 타이머',
    '5분 타이머 취소하지 마', '5분 타이머 말고 사파리 열어줘',
    '5분 뒤 사파리 열어줘', '5분 정도 걸려', '5분', 'timer',
    'set a timer for 24 hours and 1 second', 'set a timer for 0 seconds',
    'set a timer for five minutes and five minutes', 'set a timer for 1 minute,',
  ], { type: 'unknown' });
});

test('Input normalization remains bounded and never throws for non-strings', () => {
  cases([null, undefined, 42, {}, [], '', '   ', 'a'.repeat(501)], { type: 'unknown' });
  cases(['  자비스야,   메모 열어줘!  '], { type: 'open', id: 'notes' });
  cases(['HEY JARVIS, OPEN SAFARI!'], { type: 'open', id: 'safari' });
  cases(['아이온아 몇 시야?'], { type: 'time' });
});

test('Typed hints are valid examples and never turn a bare app name into an action', () => {
  assert.deepEqual(parseCommand('메모'), {type:'unknown'});
  assert.deepEqual(commandSuggestions('메모'), ['메모 열어줘']);
  assert.deepEqual(commandSuggestions('12분'), ['12분 타이머']);
  assert.deepEqual(commandSuggestions('타이머', true), ['타이머 남은 시간','타이머 취소']);
  for (const text of ['24시간','0초','작업','cpu','마이크','오늘','화면','한도','Finder','Notes','음악','5분','메모리']) {
    for (const hint of commandSuggestions(text)) assert.notEqual(parseCommand(hint).type, 'unknown', hint);
  }
});

const favorites = [
  { id: 'app-ego', name: 'ego lite', bundle: 'com.citrolabs.ego.lite' },
  { id: 'app-ghostty', name: 'Ghostty', bundle: 'com.mitchellh.ghostty' },
  { id: 'app-codex', name: 'Codex', bundle: 'com.openai.codex' },
  { id: 'app-chrome', name: 'Google Chrome', bundle: 'com.google.Chrome' },
  { id: 'app-cafe', name: 'Café Board', bundle: 'org.example.cafe' },
];

test('Opens only the explicitly supplied favorites using full names and their known aliases', () => {
  const examples = new Map([
    ['app-ego', ['이고 라이트 열어줘', '에고 라이트 실행해줘', 'ego lite 열어줘', 'EGOLITE 켜줘', 'open ego lite']],
    ['app-ghostty', ['고스티 열어줘', '고스티 터미널 실행해줘', 'open Ghostty']],
    ['app-codex', ['코덱스 열어줘', 'launch Codex']],
    ['app-chrome', ['크롬 열어줘', '구글 크롬 열어줘', 'open Chrome', 'open Google Chrome']],
    ['app-cafe', ['CAFÉ BOARD 열어줘', 'open Cafe\u0301 Board', 'ｏｐｅｎ Ｃａｆｅ́ Ｂｏａｒｄ']],
  ]);
  for (const [id, values] of examples) {
    for (const text of values) assert.deepEqual(parseCommand(text, favorites), { type: 'open', id }, text);
  }
  for (const text of ['이고 라이트 열어줘', '고스티 열어줘', '코덱스 열어줘', '크롬 열어줘', 'Café Board 열어줘']) {
    assert.deepEqual(parseCommand(text), { type: 'unknown' }, text);
  }
  assert.deepEqual(parseCommand('open cafe board', favorites), { type: 'unknown' }, 'accents must not be discarded');
  assert.deepEqual(parseCommand('메모 열어줘', favorites), { type: 'open', id: 'notes' });
});

test('Favorite alias recognition depends on the correct bundle and current list', () => {
  const wrongBundle = [{ id: 'app-unrelated', name: 'Unrelated', bundle: 'com.example.other' }];
  for (const text of ['이고 라이트 열어줘', '고스티 열어줘', '코덱스 열어줘', '크롬 열어줘']) {
    assert.deepEqual(parseCommand(text, wrongBundle), { type: 'unknown' }, text);
  }
  assert.deepEqual(parseCommand('이고 라이트 열어줘', favorites.slice(1)), { type: 'unknown' });
  // Bundle IDs alone can be shared by differently named local apps.
  assert.deepEqual(parseCommand('코덱스 열어줘', [{ id: 'app-chat', name: 'ChatGPT', bundle: 'com.openai.codex' }]), { type: 'unknown' });
  assert.deepEqual(parseCommand('크롬 열어줘', null), { type: 'unknown' });
  assert.deepEqual(parseCommand('사파리 열어줘', [null, {}, { id: 42, name: 'x', bundle: 'a' }]), { type: 'open', id: 'safari' });
});

test('Name collisions and sentence-shaped favorite names never trigger a launch', () => {
  const ambiguous = [
    { id: 'app-1', name: 'Studio', bundle: 'org.example.first' },
    { id: 'app-2', name: 'studio', bundle: 'org.example.second' },
    { id: 'app-3', name: 'Safari', bundle: 'org.example.not-safari' },
    { id: 'app-4', name: 'Safari and Notes', bundle: 'org.example.compound' },
    { id: 'app-5', name: '메모 열어줘 그리고 사파리', bundle: 'org.example.phrase' },
    { id: 'app-6', name: 'notes app', bundle: 'org.example.notes' },
    { id: 'app-8', name: '사파리랑 메모', bundle: 'org.example.compound-ko' },
    { id: 'app-9', name: 'Safari after Notes', bundle: 'org.example.compound-en' },
    ...favorites,
    { id: 'app-7', name: '고스티', bundle: 'org.example.other' },
  ];
  for (const text of ['studio 열어줘', 'open studio', 'open safari', 'open safari and notes', '메모 열어줘 그리고 사파리 열어줘', '사파리랑 메모 열어줘', 'open safari after notes', 'open notes app', '고스티 열어줘']) {
    assert.deepEqual(parseCommand(text, ambiguous), { type: 'unknown' }, text);
  }
  assert.deepEqual(parseCommand('ego lite 열어줘 그리고 사파리 열어줘', favorites), { type: 'unknown' });
  assert.deepEqual(parseCommand('고스티 열어줘?!', favorites), { type: 'open', id: 'app-ghostty' });
  assert.deepEqual(parseCommand('고스티 열어?!', favorites), { type: 'unknown' });
  assert.deepEqual(parseCommand('finder 열어줘', [{ id: 'finder', name: 'Finder', bundle: 'com.apple.finder' }]), { type: 'open', id: 'finder' });
});

test('Suggestions are launchable in the same favorite set and do not suggest ambiguous names', () => {
  for (const [query, expected] of [['ego lite', 'app-ego'], ['ego', 'app-ego'], ['고스티', 'app-ghostty'], ['크롬', 'app-chrome'], ['Café Board', 'app-cafe']]) {
    const hints = commandSuggestions(query, false, favorites);
    assert.ok(hints.length, query);
    assert.deepEqual(parseCommand(hints[0], favorites), { type: 'open', id: expected }, query);
  }
  assert.deepEqual(commandSuggestions('이고 라이트', false, []), []);
  assert.deepEqual(commandSuggestions('고스티', false, favorites.filter(app => app.id !== 'app-ghostty')), []);
  const ambiguous = [{ id: 'one', name: 'Studio', bundle: 'a' }, { id: 'two', name: 'Studio', bundle: 'b' }];
  assert.deepEqual(commandSuggestions('studio', false, ambiguous), []);
  assert.deepEqual(commandSuggestions('바로가기'), ['빠른 실행 편집']);
  assert.deepEqual(commandSuggestions(null, false, favorites), []);
});

test('Recognizes quick-launch customization and explicit memory usage questions', () => {
  cases(['빠른 실행 편집', '앱 편집', '바로가기 설정', '즐겨찾기 편집', '빠른 실행 설정 열어줘', 'edit favorites', 'customize quick launch'], { type: 'customize' });
  cases(['램 사용량', '메모리 얼마나 써', '메모리 사용량 알려줘', 'ram usage', 'check memory usage'], { type: 'status' });
  cases(['빠른 실행 편집하지 마', '앱 편집 그리고 사파리 열어줘', '메모리 얼마나 쓰지 말고 사파리 열어줘', '램 사용량 알려주지 마'], { type: 'unknown' });
});
