import { test } from 'draum/test';

test('reads the storage the test gives', { storage: { best: '12' } }, async (t) => {
  const p = t.find('Probe');
  t.expect(p.best).toBe('12');
  t.expect(p.runsBefore).toBe('none');
  t.expect(p.moduleView).toBe('640x360');
  await t.wait(0.5);
  t.expect(p.frames).toBeGreaterThan(0);
});

test('starts with empty storage and fresh module state', async (t) => {
  const p = t.find('Probe');
  t.expect(p.best).toBe('none');
  t.expect(p.runsBefore).toBe('none');
  t.expect(p.seenBefore).toBe('none');
  t.expect(p.readies).toBe(1);
  t.expect(p.framesAtReady).toBe(0);
  t.expect(p.moduleView).toBe('640x360');
});
