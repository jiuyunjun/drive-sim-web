// What firestore.rules allows and refuses. Run with `npm run test:firebase`.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, collection, writeBatch, serverTimestamp, increment, getDoc, getDocs, query, limit, deleteDoc, updateDoc, setDoc, orderBy, setLogLevel } from 'firebase/firestore';
setLogLevel('silent');
test('firestore rules', async () => {
  const env = await initializeTestEnvironment({ projectId: 'rules-test', firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8') } });
  await env.clearFirestore();
  const db = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
  const meta = (uid) => ({ uid, likes: 0, flags: 0, createdAt: serverTimestamp() });
  const course = (uid, id, extra) => ({ name: 'n', author: '', message: '', mapId: 'm', data: '{}', parentId: '', rootId: id, ...meta(uid), ...extra });
  const report = (uid, id, extra) => ({ mapId: 'm', exam: 'gaimen', route: 'A', date: '2026-12-26', result: '', body: 'b', author: '', courseId: '', ...meta(uid), ...extra });
  const put = (kind, make) => (uid, id, extra = {}, { stamp = true, actAs = uid } = {}) => { const d = db(actAs), b = writeBatch(d); b.set(doc(d, kind, id), make(uid, id, extra)); if (stamp) b.set(doc(d, 'publishers', actAs), { last: serverTimestamp(), docId: id }); return b.commit(); };
  const publish = put('courses', course), tell = put('reports', report);
  const mark = (uid, path, kind, by = 1, { own = true } = {}) => { const d = db(uid), b = writeBatch(d), l = doc(d, path, kind, uid); if (own) by > 0 ? b.set(l, { createdAt: serverTimestamp() }) : b.delete(l); b.update(doc(d, path), { [kind]: increment(by) }); return b.commit(); };
  await assertSucceeds(publish('a', 'c1'));
  await assertFails(publish('a', 'c2')); await assertFails(tell('a', 'r0'));   // cooldown spans both
  await assertFails(publish('b', 'c3', {}, { stamp: false }));
  { const d = db('z'), b = writeBatch(d); b.set(doc(d, 'courses', 'z1'), course('z', 'z1')); b.set(doc(d, 'courses', 'z2'), course('z', 'z2')); b.set(doc(d, 'publishers', 'z'), { last: serverTimestamp(), docId: 'z1' });
    await assertFails(b.commit()); }
  for (const bad of [{ likes: 9 }, { flags: 1 }, { name: '' }, { name: 'x'.repeat(41) }, { message: 'x'.repeat(201) }, { data: 'x'.repeat(24001) }, { extra: 1 }, { uid: 'other' }, { createdAt: new Date(0) }]) await assertFails(publish('b', 'bad', bad));
  // history
  await assertFails(publish('b', 'f0', { rootId: 'c1' }));
  await assertFails(publish('b', 'f0', { parentId: 'nope', rootId: 'c1' }));
  await assertFails(publish('b', 'f0', { parentId: 'c1', rootId: 'f0' }));
  await assertFails(publish('b', 'f0', { parentId: 'c1', rootId: 'c1', mapId: 'other' }));
  await assertSucceeds(publish('b', 'f1', { parentId: 'c1', rootId: 'c1' }));
  await assertSucceeds(publish('c', 'f2', { parentId: 'f1', rootId: 'c1' }));
  // reports
  for (const bad of [{ exam: 'x' }, { body: '' }, { body: 'x'.repeat(501) }, { date: '2026-12' }, { date: 'x2026-12-26' }, { month: '2026-12' }, { result: 'maybe' }, { route: 'x'.repeat(31) }, { extra: 1 }, { uid: 'q' }]) await assertFails(tell('d', 'bad', bad));
  await assertSucceeds(tell('d', 'r1')); await assertSucceeds(tell('e', 'r2', { date: '', result: 'fail', courseId: 'c1' }));
  await assertFails(updateDoc(doc(db('d'), 'reports/r1'), { body: 'edited' }));
  for (const path of ['courses/c1', 'reports/r1']) {
    await assertSucceeds(mark('b', path, 'likes'));
    await assertFails(mark('b', path, 'likes'));
    await assertFails(mark('g', path, 'likes', 5));
    await assertFails(mark('g', path, 'likes', 1, { own: false }));
    await assertFails(setDoc(doc(db('g'), path, 'likes', 'g'), { createdAt: serverTimestamp() }));
    await assertFails(setDoc(doc(db('g'), path, 'other', 'g'), { createdAt: serverTimestamp() }));
    await assertSucceeds(mark('g', path, 'likes'));
    await assertFails(deleteDoc(doc(db('g'), path, 'likes', 'g')));
    await assertSucceeds(mark('g', path, 'likes', -1));
    await assertFails(mark('g', path, 'likes', -1));
    await assertSucceeds(mark('g', path, 'flags')); await assertFails(mark('g', path, 'flags')); await assertFails(mark('g', path, 'flags', -1));
    await assertFails(getDoc(doc(db('a'), path, 'likes', 'b'))); await assertFails(updateDoc(doc(db(), path), { likes: increment(1) }));
    const [kind] = path.split('/');
    await assertSucceeds(getDocs(query(collection(db(), kind), orderBy('likes', 'desc'), limit(18))));
    await assertFails(getDocs(collection(db(), kind)));
    await assertFails(deleteDoc(doc(db('b'), path)));
  }
  assert.deepEqual([(await getDoc(doc(db(), 'courses/c1'))).data().likes, (await getDoc(doc(db(), 'reports/r1'))).data().flags], [1, 1]);
  await assertFails(getDoc(doc(db('a'), 'publishers/b')));
  await assertSucceeds(deleteDoc(doc(db('a'), 'courses/c1'))); await assertSucceeds(deleteDoc(doc(db('d'), 'reports/r1')));
  await env.cleanup();
});
