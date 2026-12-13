// Gemeinsame Test-Fakes: Durable-Object-Speicher und Namespace (ohne Netzwerk, ohne Cloudflare).
export function fakeState() {
  const store = new Map();
  let alarm = null;
  return {
    store,
    storage: {
      get: async (k) => structuredClone(store.get(k)),
      put: async (k, v) => { if (typeof k === 'object') for (const [a, b] of Object.entries(k)) store.set(a, structuredClone(b)); else store.set(k, structuredClone(v)); },
      delete: async (k) => { for (const x of [].concat(k)) store.delete(x); },
      list: async ({ prefix = '' } = {}) => new Map([...store].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v)])),
      getAlarm: async () => alarm,
      setAlarm: async (t) => { alarm = t; },
      deleteAll: async () => store.clear(),
    },
  };
}

/** Namespace-Fake. down=true simuliert einen nicht erreichbaren Speicher. */
export function ns(Cls, { down = false } = {}) {
  const instances = new Map();
  const n = {
    instances, down,
    idFromName: (x) => x,
    get: (id) => {
      if (!instances.has(id)) { const st = fakeState(); const inst = new Cls(st); inst.log = () => {}; inst._state = st; instances.set(id, inst); }
      const inst = instances.get(id);
      // Wie ein Durable Object: Anfragen einer Instanz laufen nacheinander (Warteschlange je Instanz).
      return {
        fetch: (u, init) => {
          if (n.down) return Promise.reject(new Error('storage down'));
          const run = (inst._queue || Promise.resolve()).then(() => inst.fetch(new Request(u, init)));
          inst._queue = run.catch(() => {});
          return run;
        },
      };
    },
  };
  return n;
}
