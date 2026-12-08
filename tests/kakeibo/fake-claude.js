// テスト用: Claude のページが用意する window.claude のまねをする（保存先は localStorage）。
(() => {
  const DB = 'fake-claude-db';
  const cfg = JSON.parse(localStorage.getItem('fake-claude-cfg') || '{}');
  const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  const load = () => JSON.parse(localStorage.getItem(DB) || '{}');
  const listeners = [];
  const meta = { fromCache: false, hasPendingWrites: false };
  const store = (docs) => { localStorage.setItem(DB, JSON.stringify(docs)); for (const l of listeners) l(docs); };
  const failIfAsked = () => { if (localStorage.getItem('fake-claude-fail')) throw { code: 'unavailable', message: 'fake failure' }; };
  const snapDoc = (path, docs) => ({ id: path.split('/').pop(), exists: path in docs, data: () => docs[path], metadata: meta });
  const merge = (a, b) => { for (const k of Object.keys(b)) { if (isObj(b[k]) && isObj(a[k])) merge(a[k], b[k]); else a[k] = b[k]; } };
  const docRef = (path) => ({
    id: path.split('/').pop(), path,
    get: async () => snapDoc(path, load()),
    set: async (data) => { failIfAsked(); const d = load(); d[path] = structuredClone(data); store(d); },
    update: async (data) => { failIfAsked(); const d = load(); if (!(path in d)) throw { code: 'invalid_argument', message: 'no doc' }; merge(d[path], structuredClone(data)); store(d); },
    delete: async () => { failIfAsked(); const d = load(); delete d[path]; store(d); },
    onSnapshot(next) { const l = (docs) => next(snapDoc(path, docs)); listeners.push(l); setTimeout(() => l(load()), 0); return () => {}; },
  });
  const colRef = (path) => ({
    path,
    doc: (id) => docRef(`${path}/${id}`),
    onSnapshot(next) {
      const depth = path.split('/').length + 1;
      const l = (docs) => {
        const ds = Object.keys(docs).filter((p) => p.startsWith(path + '/') && p.split('/').length === depth).sort().map((p) => snapDoc(p, docs));
        next({ docs: ds, size: ds.length, empty: ds.length === 0, metadata: meta });
      };
      listeners.push(l);
      setTimeout(() => l(load()), 0);
      return () => {};
    },
  });
  const db = { doc: docRef, collection: colRef };
  window.__sampleCalls = [];
  const sample = Object.assign(async () => ({ text: '', truncated: false }), {
    json: async (input, opts = {}) => {
      window.__sampleCalls.push({ input, images: opts.images ? [].concat(opts.images).length : 0 });
      if (cfg.sampleError) throw { code: cfg.sampleError, message: 'fake' };
      return cfg.sampleJson;
    },
    limits: async () => ({ maxPromptBytes: 262144, ...(cfg.noImages ? {} : { images: { maxCount: 4, maxInputBytes: 2e7, mediaTypes: ['image/jpeg', 'image/png'] } }) }),
  });
  const user = { can: async () => (cfg.canWrite ?? true), id: async () => 'u1', isOwner: async () => true };
  const caps = { db: cfg.noDb ? null : db, sample: cfg.noSample ? null : sample, user };
  window.claude = { use: async (name) => caps[name] ?? null };
})();
