import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand } from '../commands.js';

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
  cases(['상태', '맥 상태', '현재 상태 알려줘', '시스템 상태 보여줘', 'status', 'show mac status'], { type: 'status' });
  cases(['몇 시야', '지금 몇 시야?', '현재 시간 알려줘', '시간', 'what time is it?', 'current time'], { type: 'time' });
  cases(['도움말', '명령어 알려줘', '뭐 할 수 있어', 'help', 'what can you do'], { type: 'help' });
  cases(['취소', '타이머 취소', '타이머를 취소해줘', '타이머 멈춰줘', 'cancel', 'cancel the timer', 'stop the timer'], { type: 'cancel' });
});

test('Remaining time refers to a timer and does not guess a usage balance', () => {
  cases(['타이머 남은 시간', '타이머 남은 시간 알려줘', '타이머 얼마나 남았어?', '타이머가 몇 분 남았어', 'timer remaining', 'how much time is left on the timer'], { type: 'remaining' });
  cases(['잔여 사용량', '남은 사용량 알려줘', '얼마나 남았어', '남은 시간', 'how much time is left'], { type: 'unknown' });
});

test('Understands Korean and English durations with timer intent', () => {
  for (const [seconds, values] of [
    [1, ['1초 타이머', '타이머 1초', 'set a timer for one second']],
    [90, ['1분 30초 뒤 알려줘', '1분30초 후에 알려 주세요', '1분 반 타이머', 'set a timer for 1 minute and 30 seconds']],
    [300, ['5분 타이머', '5분 타이머 설정해줘', '5분 타이머 맞춰 줘', '타이머를 5분으로 설정해줘', '5분 뒤에 알려줘', 'set a timer for 5 minutes', 'start a five minute timer', 'remind me in five minutes']],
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
