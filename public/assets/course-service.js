// Shared courses and test-day notes: a small wrapper around Firestore. The SDK is only
// fetched when someone opens a community dialog or a shared link, so driving never waits
// for it and the site still works as plain static files when it cannot be reached.
//
// The browser talks to the database directly; firestore.rules is what enforces the limits,
// one like per visitor, and who may delete what.
import { COURSE_LIMITS, parseCourse, sanitizeCourse } from './course-data.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
// Public identifiers, not secrets: every Firebase web page ships them.
const CONFIG = {
  apiKey: 'AIzaSyB1Tw5LTvtdGxvhXvSxHUNWHryunGyk778',
  authDomain: 'drive-sim-web.firebaseapp.com',
  projectId: 'drive-sim-web',
  appId: '1:449655834912:web:1b6f20dd9e34488ca6af45',
};
const PAGE_SIZE = 18;
const FAMILY_LIMIT = 50;
const MAX_CHAIN = 60;
// Enough independent complaints to hide something until the site owner has looked at it.
export const HIDE_AT_FLAGS = 3;
const TIMEOUT_MS = 12000;
const LIKES_KEY = 'driveSimLikedCoursesV1';

export class CourseServiceError extends Error {
  // reason: 'offline' | 'notReady' | 'denied' | 'missing'
  constructor(reason, cause) {
    super(`Course service: ${reason}`, { cause });
    this.reason = reason;
  }
}

function toServiceError(error) {
  if (error instanceof CourseServiceError) return error;
  const code = String(error?.code ?? '').replace(/^(firestore|auth)\//, '');
  if (code === 'permission-denied') return new CourseServiceError('denied', error);
  if (['not-found', 'failed-precondition', 'configuration-not-found', 'operation-not-allowed', 'admin-restricted-operation'].includes(code)) {
    return new CourseServiceError('notReady', error);
  }
  return new CourseServiceError('offline', error);
}

function withTimeout(promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new CourseServiceError('offline')), TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
}

let connection = null;
function connect() {
  connection ??= (async () => {
    const [app, auth, store] = await Promise.all([
      import(`${SDK}firebase-app.js`),
      import(`${SDK}firebase-auth.js`),
      import(`${SDK}firebase-firestore-lite.js`),
    ]);
    const firebase = app.initializeApp(CONFIG);
    const authInstance = auth.getAuth(firebase);
    const db = store.getFirestore(firebase);
    // Local testing against `firebase emulators:start`, never on the live site.
    if (window.location.hostname === 'localhost' && new URLSearchParams(window.location.search).has('emulator')) {
      auth.connectAuthEmulator(authInstance, 'http://127.0.0.1:9099', { disableWarnings: true });
      store.connectFirestoreEmulator(db, '127.0.0.1', 8080);
    }
    await authInstance.authStateReady();
    return { auth, store, authInstance, db };
  })();
  // A failed download must not poison later attempts.
  connection.catch(() => { connection = null; });
  return connection;
}

// Anonymous accounts: nothing to sign up for, but every browser gets a stable identity.
async function signIn({ auth, authInstance }) {
  return authInstance.currentUser ?? (await auth.signInAnonymously(authInstance)).user;
}

const call = (task) => withTimeout(connect().then(task)).catch((error) => { throw toServiceError(error); });

/* ---------- Documents to entries ---------- */

const common = (snapshot, data, uid) => ({
  id: snapshot.id,
  author: String(data.author),
  likes: Number(data.likes) || 0,
  createdAt: data.createdAt?.toDate?.() ?? null,
  isMine: Boolean(uid) && data.uid === uid,
});
const isHidden = (data, uid) => (Number(data.flags) || 0) >= HIDE_AT_FLAGS && data.uid !== uid;

function toCourse(snapshot, uid) {
  const data = snapshot.data();
  const course = parseCourse(data.data);
  if (!course || course.mapId !== data.mapId || isHidden(data, uid)) return null;
  return {
    ...common(snapshot, data, uid),
    collection: 'courses',
    name: String(data.name),
    message: String(data.message),
    parentId: String(data.parentId ?? ''),
    rootId: String(data.rootId ?? snapshot.id),
    course,
  };
}

// A real calendar day, YYYY-MM-DD.
const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.slice(0, 10) === value;

function toReport(snapshot, uid) {
  const data = snapshot.data();
  if (isHidden(data, uid)) return null;
  return {
    ...common(snapshot, data, uid),
    collection: 'reports',
    mapId: String(data.mapId),
    exam: String(data.exam),
    route: String(data.route),
    date: isDay(data.date) ? data.date : '',
    result: ['pass', 'fail'].includes(data.result) ? data.result : '',
    body: String(data.body),
    courseId: String(data.courseId),
  };
}

/* ---------- Likes remembered on this device, for drawing the button ---------- */

function readLikes() {
  try {
    return new Set(JSON.parse(localStorage.getItem(LIKES_KEY)) ?? []);
  } catch {
    return new Set();
  }
}

function rememberLike(id, liked) {
  const likes = readLikes();
  if (liked) likes.add(id); else likes.delete(id);
  try {
    localStorage.setItem(LIKES_KEY, JSON.stringify([...likes].slice(-2000)));
  } catch (error) {
    console.warn('Failed to remember like:', error);
  }
}

export const isLiked = (id) => readLikes().has(id);

/* ---------- Reading ---------- */

// sort: 'likes' | 'newest' | 'mine'. Returns { entries, next }; pass `next` back for more.
function list(collection, toEntry, { sort, after, ...filters }) {
  return call(async ({ store, authInstance, db }) => {
    const uid = authInstance.currentUser?.uid;
    if (sort === 'mine' && !uid) return { entries: [], next: null };
    const parts = sort === 'mine'
      ? [store.where('uid', '==', uid)]
      : Object.entries(filters).filter(([, value]) => value).map(([key, value]) => store.where(key, '==', value));
    if (sort === 'likes') parts.push(store.orderBy('likes', 'desc'));
    parts.push(store.orderBy('createdAt', 'desc'));
    if (after) parts.push(store.startAfter(after));
    parts.push(store.limit(PAGE_SIZE));
    const { docs } = await store.getDocs(store.query(store.collection(db, collection), ...parts));
    return {
      entries: docs.map((snapshot) => toEntry(snapshot, uid)).filter(Boolean),
      next: docs.length === PAGE_SIZE ? docs[docs.length - 1] : null,
    };
  });
}

export const listCourses = ({ sort = 'likes', mapId = '', after = null } = {}) => list('courses', toCourse, { sort, after, mapId });
export const listReports = ({ sort = 'newest', mapId = '', exam = '', after = null } = {}) => list('reports', toReport, { sort, after, mapId, exam });

async function readCourse({ store, authInstance, db }, id) {
  if (!/^[\w-]{1,64}$/.test(id)) return null;
  const snapshot = await store.getDoc(store.doc(db, 'courses', id));
  return snapshot.exists() ? toCourse(snapshot, authInstance.currentUser?.uid) : null;
}

export function getCourse(id) {
  return call(async (service) => {
    const entry = await readCourse(service, id);
    if (!entry) throw new CourseServiceError('missing');
    return entry;
  });
}

// chain: from the first version to `item`; deleted versions are { id, course: null }.
// forks: courses built directly on `item`.
export function getHistory(item) {
  return call(async (service) => {
    const { store, authInstance, db } = service;
    const uid = authInstance.currentUser?.uid;
    // One query brings most families in whole; only big ones need single reads on top.
    const { docs } = await store.getDocs(store.query(store.collection(db, 'courses'),
      store.where('rootId', '==', item.rootId), store.orderBy('createdAt', 'desc'), store.limit(FAMILY_LIMIT)));
    const family = new Map(docs.map((snapshot) => [snapshot.id, toCourse(snapshot, uid)]).filter(([, entry]) => entry));
    family.set(item.id, item);
    const chain = [item];
    const seen = new Set([item.id]);
    while (chain[0].parentId && !seen.has(chain[0].parentId) && chain.length < MAX_CHAIN) {
      const { parentId } = chain[0];
      seen.add(parentId);
      const parent = family.get(parentId) ?? await readCourse(service, parentId);
      // Beyond a deleted version the links are gone, except that the root is known.
      if (!parent) {
        chain.unshift({ id: parentId, course: null });
        const root = parentId === item.rootId ? null : family.get(item.rootId) ?? await readCourse(service, item.rootId);
        if (root) chain.unshift(root);
        break;
      }
      chain.unshift(parent);
    }
    return { chain, forks: [...family.values()].filter((entry) => entry.parentId === item.id) };
  });
}

/* ---------- Writing ---------- */

// The rules read the stamp to keep one visitor from flooding the lists.
async function create({ store, db }, uid, reference, data) {
  const batch = store.writeBatch(db);
  batch.set(reference, { ...data, uid, likes: 0, flags: 0, createdAt: store.serverTimestamp() });
  batch.set(store.doc(db, 'publishers', uid), { last: store.serverTimestamp(), docId: reference.id });
  await batch.commit();
  return reference.id;
}

export function publishCourse({ name, author, message, course }) {
  return call(async (service) => {
    const { store, db } = service;
    const { uid } = await signIn(service);
    const { base, ...clean } = sanitizeCourse(course);
    const reference = store.doc(store.collection(db, 'courses'));
    // If the original has been deleted meanwhile, this becomes a first version.
    const parent = base ? await readCourse(service, base.id) : null;
    return create(service, uid, reference, {
      name: name.trim().slice(0, COURSE_LIMITS.name),
      author: author.trim().slice(0, COURSE_LIMITS.author),
      message: message.trim().slice(0, COURSE_LIMITS.message),
      mapId: clean.mapId,
      data: JSON.stringify(clean),
      parentId: parent?.id ?? '',
      rootId: parent?.rootId ?? reference.id,
    });
  });
}

export function publishReport({ mapId, exam, route, date, result, body, author, courseId }) {
  return call(async (service) => {
    const { uid } = await signIn(service);
    return create(service, uid, service.store.doc(service.store.collection(service.db, 'reports')), {
      mapId, exam, result, courseId,
      date: isDay(date) ? date : '',
      route: route.trim().slice(0, 30),
      body: body.trim().slice(0, 500),
      author: author.trim().slice(0, COURSE_LIMITS.author),
    });
  });
}

// A counter on the entry moves together with the visitor's own mark under it.
async function mark(service, entry, kind, counter, on) {
  const { store, db } = service;
  const { uid } = await signIn(service);
  const own = store.doc(db, entry.collection, entry.id, kind, uid);
  // Out of step after clearing storage or using a second tab: just agree with the server.
  if ((await store.getDoc(own)).exists() === on) return false;
  const batch = store.writeBatch(db);
  if (on) batch.set(own, { createdAt: store.serverTimestamp() });
  else batch.delete(own);
  batch.update(store.doc(db, entry.collection, entry.id), { [counter]: store.increment(on ? 1 : -1) });
  await batch.commit();
  return true;
}

export function setLiked(entry, liked) {
  return call(async (service) => {
    const changed = await mark(service, entry, 'likes', 'likes', liked);
    rememberLike(entry.id, liked);
    return changed;
  });
}

export const flagEntry = (entry) => call((service) => mark(service, entry, 'flags', 'flags', true));

export function deleteEntry(entry) {
  return call(async (service) => {
    await signIn(service);
    await service.store.deleteDoc(service.store.doc(service.db, entry.collection, entry.id));
  });
}
