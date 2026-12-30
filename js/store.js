// Storage. Both stores have the same shape, so the screens never know which one is running.
//   data                 : { players, metrics, sessions, sheets, settings }, each a map keyed by id
//   write([[op, collection, id, value], ...]) where op is 'set', 'merge' or 'delete'
// Inside a merge, the value DEL removes that field.

export const COLLECTIONS = ['players', 'metrics', 'sessions', 'sheets', 'settings'];
export const DEL = Symbol('delete field');
const KEY = 'skills-tracker-v1';  // keep as is: renaming it would hide scores already saved in practice mode
const emptyData = () => Object.fromEntries(COLLECTIONS.map(c => [c, {}]));
const isMap = x => x && typeof x === 'object' && !Array.isArray(x);

function deepMerge(target, patch) {
  const out = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    if (v === DEL) delete out[k];
    else out[k] = isMap(v) ? deepMerge(isMap(out[k]) ? out[k] : {}, v) : v;
  }
  return out;
}

function applyOps(data, ops) {
  const next = { ...data };
  for (const [op, coll, id, value] of ops) {
    next[coll] = { ...next[coll] };
    if (op === 'delete') delete next[coll][id];
    else next[coll][id] = { ...(op === 'set' ? value : deepMerge(next[coll][id] || {}, value)), id };
  }
  return next;
}

export function createLocalStore(onChange, onError) {
  const store = { mode: 'local', state: 'ready', status: 'local', data: emptyData(), pending: false };
  const load = () => {
    try { store.data = { ...emptyData(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
    catch { onError('Saved data could not be read on this device.'); }
  };
  store.write = ops => {
    const next = applyOps(store.data, ops);
    try { localStorage.setItem(KEY, JSON.stringify(next)); }
    catch { onError('Not saved: this browser is blocking storage or is full.'); return false; }
    store.data = next;
    onChange();
    return true;
  };
  addEventListener('storage', e => { if (e.key === KEY) { load(); onChange(); } });
  load();
  return store;
}

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';

export async function createCloudStore(config, onChange, onError) {
  const [{ initializeApp }, A, F] = await Promise.all(
    ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map(f => import(SDK + f)));
  const app = initializeApp(config);
  const auth = A.getAuth(app);
  // Scores entered without signal are kept on the phone and sent when it reconnects.
  const db = F.initializeFirestore(app, {
    localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }),
  });

  // state: loading, signed-out, verify-email, no-access, ready
  const store = { mode: 'cloud', state: 'loading', status: 'synced', data: emptyData(), pending: false, email: '' };
  let stop = [];
  const reset = () => { stop.forEach(f => f()); stop = []; store.data = emptyData(); };

  const listen = () => {
    reset();
    store.state = 'loading';
    const meta = {};
    const fail = e => {
      reset();
      store.state = e.code === 'permission-denied' ? 'no-access' : 'failed';
      store.error = e.message;
      onChange();
    };
    stop = COLLECTIONS.map(c => F.onSnapshot(F.collection(db, c), { includeMetadataChanges: true }, snap => {
      store.data = { ...store.data, [c]: Object.fromEntries(snap.docs.map(d => [d.id, { ...d.data(), id: d.id }])) };
      meta[c] = snap.metadata;
      if (Object.keys(meta).length < COLLECTIONS.length) return;
      const all = Object.values(meta);
      store.state = 'ready';
      store.pending = all.some(m => m.hasPendingWrites);
      store.status = all.some(m => m.fromCache) || !navigator.onLine ? 'offline' : store.pending ? 'saving' : 'synced';
      onChange();
    }, fail));
    onChange();
  };

  const clean = value => {
    if (value === DEL) return F.deleteField();
    if (!isMap(value)) return value;
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, clean(v)]));
  };
  store.write = ops => {
    // Not awaited: with no signal the promise stays open until the phone reconnects.
    for (let i = 0; i < ops.length; i += 400) {
      const batch = F.writeBatch(db);
      for (const [op, coll, id, value] of ops.slice(i, i + 400)) {
        const ref = F.doc(db, coll, id);
        if (op === 'delete') batch.delete(ref);
        else batch.set(ref, clean({ ...value, id }), op === 'merge' ? { merge: true } : {});
      }
      batch.commit().catch(e => onError(e.code === 'permission-denied'
        ? 'Not saved: your sign-in is not allowed to change that.' : `Not saved: ${e.message}`));
    }
    // Show it right away. Firestore's own snapshot follows, and puts things back if the write is refused.
    store.data = applyOps(store.data, ops);
    onChange();
    return true;
  };

  const applyUser = user => {
    store.email = user?.email || '';
    if (user?.emailVerified) return listen();
    reset();
    store.state = user ? 'verify-email' : 'signed-out';
    onChange();
  };
  store.googleSignIn = () => A.signInWithPopup(auth, new A.GoogleAuthProvider());
  store.emailSignIn = (email, password) => A.signInWithEmailAndPassword(auth, email, password);
  store.createAccount = async (email, password) => {
    const { user } = await A.createUserWithEmailAndPassword(auth, email, password);
    await A.sendEmailVerification(user);
  };
  store.resendVerification = () => A.sendEmailVerification(auth.currentUser);
  store.checkVerified = async () => {
    await auth.currentUser.reload();
    if (!auth.currentUser.emailVerified) return false;
    await auth.currentUser.getIdToken(true); // the rules read "verified" from this token
    applyUser(auth.currentUser);
    return true;
  };
  store.resetPassword = email => A.sendPasswordResetEmail(auth, email);
  store.retry = listen;
  store.signOut = async () => {
    reset();
    await A.signOut(auth);
    // Leave no player data behind on a shared device.
    try { await F.terminate(db); await F.clearIndexedDbPersistence(db); } catch { /* another tab is open */ }
    location.reload();
  };
  A.onAuthStateChanged(auth, applyUser);
  return store;
}
