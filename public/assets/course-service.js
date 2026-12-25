// Shared courses: a small wrapper around Firestore. The SDK is only fetched when someone
// opens the community list, a shared link or the publish dialog, so driving never waits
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

function toEntry(snapshot, uid) {
  const data = snapshot.data();
  const course = parseCourse(data.data);
  if (!course || course.mapId !== data.mapId) return null;
  return {
    id: snapshot.id,
    name: String(data.name),
    author: String(data.author),
    message: String(data.message),
    likes: Number(data.likes) || 0,
    createdAt: data.createdAt?.toDate?.() ?? null,
    isMine: Boolean(uid) && data.uid === uid,
    course,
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

/* ---------- Operations ---------- */

// sort: 'likes' | 'newest' | 'mine'. Returns { entries, next }; pass `next` back for more.
export function listCourses({ sort = 'likes', mapId = '', after = null } = {}) {
  return call(async ({ store, authInstance, db }) => {
    const uid = authInstance.currentUser?.uid;
    if (sort === 'mine' && !uid) return { entries: [], next: null };
    const parts = [];
    if (sort === 'mine') parts.push(store.where('uid', '==', uid));
    else if (mapId) parts.push(store.where('mapId', '==', mapId));
    if (sort === 'likes') parts.push(store.orderBy('likes', 'desc'));
    parts.push(store.orderBy('createdAt', 'desc'));
    if (after) parts.push(store.startAfter(after));
    parts.push(store.limit(PAGE_SIZE));
    const { docs } = await store.getDocs(store.query(store.collection(db, 'courses'), ...parts));
    return {
      entries: docs.map((snapshot) => toEntry(snapshot, uid)).filter(Boolean),
      next: docs.length === PAGE_SIZE ? docs[docs.length - 1] : null,
    };
  });
}

export function getCourse(id) {
  return call(async ({ store, authInstance, db }) => {
    if (!/^[\w-]{1,64}$/.test(id)) throw new CourseServiceError('missing');
    const snapshot = await store.getDoc(store.doc(db, 'courses', id));
    const entry = snapshot.exists() ? toEntry(snapshot, authInstance.currentUser?.uid) : null;
    if (!entry) throw new CourseServiceError('missing');
    return entry;
  });
}

export function publishCourse({ name, author, message, course }) {
  return call(async (service) => {
    const { store, db } = service;
    const { uid } = await signIn(service);
    const clean = sanitizeCourse(course);
    const reference = store.doc(store.collection(db, 'courses'));
    const batch = store.writeBatch(db);
    batch.set(reference, {
      name: name.trim().slice(0, COURSE_LIMITS.name),
      author: author.trim().slice(0, COURSE_LIMITS.author),
      message: message.trim().slice(0, COURSE_LIMITS.message),
      mapId: clean.mapId,
      data: JSON.stringify(clean),
      uid,
      likes: 0,
      createdAt: store.serverTimestamp(),
    });
    // The rules read this stamp to keep one visitor from flooding the list.
    batch.set(store.doc(db, 'publishers', uid), { last: store.serverTimestamp(), courseId: reference.id });
    await batch.commit();
    return reference.id;
  });
}

export function setLiked(id, liked) {
  return call(async (service) => {
    const { store, db } = service;
    const { uid } = await signIn(service);
    const like = store.doc(db, 'courses', id, 'likes', uid);
    const alreadyLiked = (await store.getDoc(like)).exists();
    // Out of step after clearing storage or using a second tab: just agree with the server.
    if (alreadyLiked !== liked) {
      const batch = store.writeBatch(db);
      if (liked) batch.set(like, { createdAt: store.serverTimestamp() });
      else batch.delete(like);
      batch.update(store.doc(db, 'courses', id), { likes: store.increment(liked ? 1 : -1) });
      await batch.commit();
    }
    rememberLike(id, liked);
    return alreadyLiked !== liked;
  });
}

export function deleteCourse(id) {
  return call(async (service) => {
    await signIn(service);
    await service.store.deleteDoc(service.store.doc(service.db, 'courses', id));
  });
}
