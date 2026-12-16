// Chat plugin behaviour: sanitizing untrusted text, per-sender rate buckets, bounded backlog,
// and sender stamping done by the hub — the protections a naive chat relay is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthorityChat, sanitizeChat, chatLine, CHAT_BURST, CHAT_BACKLOG } from '../packages/features/chat/index.js';

function makeHub() {
  const sent = [];
  const hub = new AuthorityChat({ broadcast: (msg) => sent.push(msg) });
  return { hub, sent };
}

test('sanitize strips control and zero-width glyphs, collapses whitespace, caps length', () => {
  assert.equal(sanitizeChat('  hello   world '), 'hello world');
  assert.equal(sanitizeChat('a\u0000b\u200bc\u200fd'), 'abcd'); // C0 + zero-width + bidi override
  assert.equal(sanitizeChat('line\u2028break'), 'linebreak');
  assert.equal(sanitizeChat('x'.repeat(200)).length, 140);
  assert.equal(sanitizeChat('   '), null);
  assert.equal(sanitizeChat('\u200b\u200f'), null);
  assert.equal(sanitizeChat(null), null);
  assert.equal(sanitizeChat(42), null);
});

test('chatLine normalizes for display and rejects junk', () => {
  assert.deepEqual(chatLine({ from: 3, name: 'Bob', text: ' gg ' }), { from: 3, name: 'Bob', text: 'gg' });
  assert.equal(chatLine({ text: '' }), null);
  assert.equal(chatLine(null), null);
});

test('the hub stamps the sender and relays sanitized text', () => {
  const { hub, sent } = makeHub();
  assert.equal(hub.route(2, 'Bob', ' hi there '), true);
  assert.deepEqual(sent.at(-1), { t: 'chat', from: 2, name: 'Bob', text: 'hi there' });
});

test('per-sender bucket: burst then drop, refill restores one at a time', () => {
  const { hub, sent } = makeHub();
  for (let i = 0; i < CHAT_BURST; i++) assert.equal(hub.route(1, 'Bob', `m${i}`), true, `burst message ${i + 1}`);
  assert.equal(hub.route(1, 'Bob', 'one too many'), false, 'the burst is exactly exhausted');
  assert.equal(sent.length, CHAT_BURST); // the dropped message never hit the wire

  // refill: pretend time passed — one token returns per REFILL_MS window
  hub.buckets.get(1).t -= 2000; // ~1.7 tokens of credit at 1200 ms each, capped at burst
  assert.equal(hub.route(1, 'Bob', 'after refill'), true);

  // other senders are never throttled by someone else's flood
  assert.equal(hub.route(2, 'Cleo', 'fresh sender'), true);
});

test('the backlog is bounded and newest messages win', () => {
  const { hub } = makeHub();
  for (let i = 0; i < CHAT_BACKLOG + 10; i++) hub.route(1, 'Bob', `m${i}`);
  // rate limiting drops most of them; force-fill the backlog directly to test the cap
  hub.backlog.length = 0;
  for (let i = 0; i < CHAT_BACKLOG + 10; i++) hub.backlog.push({ name: 'Bob', text: `m${i}` });
  hub.route(2, 'Cleo', 'final'); // a fresh sender is not rate-limited; this push trips the trim
  assert.equal(hub.backlog.length, CHAT_BACKLOG);
  assert.equal(hub.backlog.at(-1).text, 'final');
  assert.equal(hub.backlog[0].text, 'm11'); // 36 in, cap 25: the eleven oldest were shifted off
});

test('forget clears a departed sender so buckets stay bounded', () => {
  const { hub } = makeHub();
  hub.route(1, 'Bob', 'hi');
  assert.ok(hub.buckets.has(1));
  hub.forget(1);
  assert.ok(!hub.buckets.has(1));
});