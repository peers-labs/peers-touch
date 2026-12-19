import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, cjkLiteralCount, nativeButtonCount } from './ui-standards-guard.mjs';

test('ui standards inventory matches the committed ratchet baseline', () => {
  const result = evaluate();
  assert.deepEqual(result.violations, [], JSON.stringify(result.violations, null, 2));
});

test('CJK detector flags real JSX/props but ignores comments and protocol markers', () => {
  assert.equal(cjkLiteralCount('{/* 消息 联系人 */}'), 0);
  assert.equal(cjkLiteralCount('// 小派 brand comment\nconst x = 1;'), 0);
  assert.equal(cjkLiteralCount("if (t === '[图片]') return 'image';"), 0);
  assert.ok(cjkLiteralCount('<div>确定</div>') >= 1);
  assert.ok(cjkLiteralCount('<input placeholder="请输入" />') >= 1);
});

test('button detector ignores <button> mentions in comments but counts real tags', () => {
  assert.equal(nativeButtonCount('// migrated from a raw <button> element\nconst x = 1;'), 0);
  assert.equal(nativeButtonCount('/* old <button> note */\n<button type="button">Go</button>'), 1);
  assert.equal(nativeButtonCount('<button>a</button><button>b</button>'), 2);
});
