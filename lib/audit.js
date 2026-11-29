// Audit trail: who did what to which record. Never blocks the request if logging fails.
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function audit(req, action, targetType, targetId, details) {
  try {
    const actor = req && req.session && req.session.user ? req.session.user.id : null;
    const { error } = await supabase.from('audit_log').insert([{
      actor_user_id: actor,
      action,
      target_type: targetType || null,
      target_id: targetId != null ? String(targetId) : null,
      details: details || {}
    }]);
    if (error) console.error('[audit] insert failed:', error.message);
  } catch (e) {
    console.error('[audit] error:', e.message);
  }
}

module.exports = { audit };
