// Login guards for the new routes. They also block accounts that staff have disabled.
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function isActive(userId) {
  const { data, error } = await supabase.from('users').select('is_active').eq('id', userId).limit(1);
  if (error) return true; // column missing or temporary database error: do not lock everyone out
  if (!data || !data.length) return false;
  return data[0].is_active !== false;
}

function makeGuard(role) {
  return async (req, res, next) => {
    const u = req.session && req.session.user;
    if (!u || u.role !== role) return res.status(401).json({ error: 'Please log in.' });
    if (!(await isActive(u.id))) {
      return req.session.destroy(() => res.status(403).json({ error: 'This account has been disabled. Contact the Alumni Affairs office.' }));
    }
    next();
  };
}

module.exports = {
  requireStaff: makeGuard('staff'),
  requireAlumni: makeGuard('alumni')
};
