// A tiny in-memory stand-in for the Supabase client, for tests that should not touch the real database.
// It understands the calls the document request code uses: select (with simple embedded
// alumni_profiles(...) and users(...)), insert, update, eq, in, is, order, limit, single.
// Other filter methods are accepted and ignored, so unrelated code does not crash.
function createFakeSupabase() {
  const db = {};
  const nextId = {};
  const table = (name) => (db[name] = db[name] || []);

  function embed(row, cols) {
    const out = { ...row };
    if (cols && cols.includes('alumni_profiles(') && row.profile_id != null) {
      const p = table('alumni_profiles').find((x) => x.id === row.profile_id);
      out.alumni_profiles = p ? { ...p, users: table('users').find((u) => u.id === p.user_id) || null } : null;
    }
    return out;
  }

  function builder(name) {
    const state = { op: 'select', cols: '*', filters: [], order: null, limit: null, values: null, returning: false, single: false };
    const match = (row) => state.filters.every((f) => f(row));
    const run = () => {
      const rows = table(name);
      if (state.op === 'insert') {
        const added = state.values.map((v) => {
          nextId[name] = (nextId[name] || 0) + 1;
          const r = { id: nextId[name], created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...v };
          rows.push(r);
          return r;
        });
        return { data: state.returning ? added.map((r) => embed(r, state.cols)) : null, error: null };
      }
      if (state.op === 'update') {
        const hit = rows.filter(match);
        hit.forEach((r) => Object.assign(r, state.values));
        return { data: state.returning ? hit.map((r) => ({ ...r })) : null, error: null };
      }
      let out = rows.filter(match).map((r) => embed(r, state.cols));
      if (state.order) {
        const { col, asc } = state.order;
        out.sort((a, b) => (a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0) * (asc ? 1 : -1));
      }
      if (state.limit != null) out = out.slice(0, state.limit);
      if (state.single) return { data: out[0] || null, error: out[0] ? null : { message: 'not found' } };
      return { data: out, error: null, count: out.length };
    };
    let self = null; // the Proxy below; every method returns it so chains keep working
    const b = {
      select(cols) { if (state.op === 'select') state.cols = cols || '*'; else state.returning = true; if (cols) state.cols = cols; return self; },
      insert(values) { state.op = 'insert'; state.values = Array.isArray(values) ? values : [values]; return self; },
      update(values) { state.op = 'update'; state.values = values; return self; },
      eq(col, val) { state.filters.push((r) => String(r[col]) === String(val)); return self; },
      in(col, vals) { state.filters.push((r) => vals.map(String).includes(String(r[col]))); return self; },
      is(col, val) { state.filters.push((r) => (r[col] == null ? null : r[col]) === val); return self; },
      order(col, opts) { state.order = { col, asc: !opts || opts.ascending !== false }; return self; },
      limit(n) { state.limit = n; return self; },
      single() { state.single = true; return self; },
      maybeSingle() { state.single = true; return self; },
      then(resolve, reject) { try { resolve(run()); } catch (e) { reject(e); } }
    };
    self = new Proxy(b, { get: (t, k) => (k in t ? t[k] : () => self) }); // ignore filters we don't model
    return self;
  }

  return {
    db,
    reset() { Object.keys(db).forEach((k) => delete db[k]); Object.keys(nextId).forEach((k) => delete nextId[k]); },
    seed(name, rows) { rows.forEach((r) => { table(name).push({ ...r }); nextId[name] = Math.max(nextId[name] || 0, r.id || 0); }); },
    from: (name) => builder(name),
    storage: { from: () => new Proxy({}, { get: () => async () => ({ data: null, error: null }) }) },
    rpc: async () => ({ data: null, error: null })
  };
}

module.exports = { createFakeSupabase };
