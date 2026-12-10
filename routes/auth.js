const express = require('express');
const router = express.Router();
const { createClient } = require('@supabase/supabase-js');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { sendMail } = require('../lib/mail');
const H = require('../lib/helpers');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const RESET_TTL_MS = 60 * 60 * 1000; // 1 hour

// Rate limit login attempts: 10 tries per 15 minutes per account (brute-force protection).
// Keyed by email so a shared IP (e.g. campus WiFi) doesn't lock every account on it.
const loginLimiter = H.rateLimit(10, 15 * 60 * 1000, (req) => (req.body && req.body.email) || req.ip || 'unknown');

// --- Login POST ---
router.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).send('Email and password are required.');

  const { data: users, error } = await supabase
    .from('users')
    .select('*')
    .eq('email', email)
    .limit(1);

  if (error || !users || users.length === 0) {
    return res.status(401).send('Invalid email or password.');
  }

  const user = users[0];
  const match = await bcrypt.compare(password, user.password_hash);
  if (!match) return res.status(401).send('Invalid email or password.');
  const { role } = req.body;
  if (role && role !== user.role) {
    const label = role === 'staff' ? 'Alumni Affairs Staff' : 'Alumnus / Alumna';
    return res.status(403).send(`This account is not registered as ${label}.`);
  }

  req.session.user = { id: user.id, email: user.email, role: user.role };
  if (user.role === 'staff') return res.redirect('/staff/dashboard');
  return res.redirect('/alumni/dashboard');
});

// --- Logout ---
function handleLogout(req, res) {
  req.session.destroy(() => {
    res.redirect('/login');
  });
}
router.get('/logout', handleLogout);
router.post('/logout', handleLogout);

// --- Forgot password: request a reset token ---
router.post('/forgot-password', async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).send('Email is required.');

  const { data: users, error } = await supabase
    .from('users')
    .select('id')
    .eq('email', email)
    .limit(1);

  if (error || !users || users.length === 0) {
    // Don't reveal whether the email exists
    return res.json({ success: true });
  }

  const userId = users[0].id;

  // Invalidate any existing unused tokens for this user
  await supabase
    .from('password_reset_tokens')
    .update({ used: true })
    .eq('user_id', userId)
    .eq('used', false);

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + RESET_TTL_MS).toISOString();

  const { error: insertErr } = await supabase
    .from('password_reset_tokens')
    .insert([{ user_id: userId, token, expires_at: expiresAt }]);

  if (insertErr) {
    console.error('Reset token insert error:', insertErr);
    return res.status(500).send('Failed to create reset token.');
  }

  const { data: profile } = await supabase
    .from('alumni_profiles')
    .select('first_name')
    .eq('user_id', userId)
    .single();

  const firstName = profile?.first_name || 'Alumni';
  const resetUrl = `${process.env.APP_URL || 'http://localhost:3000'}/reset-password.html?token=${token}`;

  await sendMail({
  to: email,
  subject: 'Reset your TechniConnect password',
  text: 'Hi ' + firstName + ',\n\nYou asked to reset your TechniConnect password. Use this link within 1 hour:\n' +
    resetUrl + '\n\nIf you did not ask for this, you can ignore this email.\n\n' +
    'Cebu Institute of Technology - University, Alumni Affairs Office'
});

  res.json({ success: true });
});

// --- Validate a reset token ---
router.get('/reset-password/validate', async (req, res) => {
  const { token } = req.query;
  if (!token) return res.status(400).json({ valid: false });

  const { data, error } = await supabase
    .from('password_reset_tokens')
        .select('id, user_id, expires_at, used')
    .eq('token', token)
    .eq('used', false)
    .limit(1);

  if (error || !data || data.length === 0) {
    return res.status(404).json({ valid: false });
  }

  const tokenRow = data[0];
  if (new Date(tokenRow.expires_at) < new Date()) {
    return res.status(410).json({ valid: false, reason: 'expired' });
  }

  res.json({ valid: true });
});

// --- Reset password with a valid token ---
router.post('/reset-password', async (req, res) => {
  const { token, password } = req.body;
  if (!token || !password) return res.status(400).send('Token and password are required.');
  if (password.length < 8) return res.status(400).send('Password must be at least 8 characters.');

  const { data, error } = await supabase
    .from('password_reset_tokens')
    .select('user_id, expires_at, used')
    .eq('token', token)
    .eq('used', false)
    .limit(1);

  if (error || !data || data.length === 0) {
    return res.status(404).send('Invalid or expired reset token.');
  }

  const tokenRow = data[0];
  if (new Date(tokenRow.expires_at) < new Date()) {
    return res.status(410).send('Reset token has expired.');
  }

  const hash = await bcrypt.hash(password, 10);

  const { error: updErr } = await supabase
    .from('users')
    .update({ password_hash: hash })
    .eq('id', tokenRow.user_id);

  if (updErr) return res.status(500).send('Failed to update password.');

  await supabase
    .from('password_reset_tokens')
    .update({ used: true })
    .eq('id', tokenRow.id);

  res.json({ success: true });
});

module.exports = router;
