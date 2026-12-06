const express = require('express');
const router = express.Router();
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');
const bcrypt = require('bcryptjs');
const H = require('../lib/helpers');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /pdf|jpg|jpeg|png/;
    const ext = allowed.test(require('path').extname(file.originalname).toLowerCase());
    const mime = allowed.test(file.mimetype);
    if (ext && mime) cb(null, true);
    else cb(new Error('Only PDF, JPG, JPEG, PNG files are allowed.'));
  }
});

// --- Register: create user + registration request with ID document ---
router.post('/', upload.single('id_document'), async (req, res) => {
const { email, password, first_name, middle_name, last_name, student_id, batch_year, college, program, contact_number, address } = req.body;
  if (!email || !password || !first_name || !last_name) {
    return res.status(400).send('Email, password, first name, and last name are required.');
  }
  // Student ID format: YY-####-### (year enrolled, 4 digits, 3 digits)
  const studentId = H.formatStudentId(student_id);
  if (!studentId) {
    return res.status(400).send('Enter your student ID like 21-1234-567 (year enrolled, 4 digits, 3 digits).');
  }
  if (!H.studentIdFitsBatch(studentId, batch_year)) {
    return res.status(400).send('The first 2 digits of your student ID (year enrolled) do not fit your batch year.');
  }
  if (password.length < 8) {
    return res.status(400).send('Password must be at least 8 characters.');
  }
  if (!req.file) {
    return res.status(400).send('A government-issued ID document is required.');
  }

  // Check existing email
  const { data: existing } = await supabase
    .from('users')
    .select('id')
    .eq('email', email)
    .limit(1);
  if (existing && existing.length > 0) {
    return res.status(409).send('An account with this email already exists.');
  }

  const hash = await bcrypt.hash(password, 10);

  // Upload ID document to Supabase Storage
  const fileExt = require('path').extname(req.file.originalname);
  const fileName = `${Date.now()}-${Math.round(Math.random() * 1e9)}${fileExt}`;
  const { data: uploadData, error: uploadError } = await supabase.storage
    .from('id-documents')
    .upload(fileName, req.file.buffer, {
      contentType: req.file.mimetype,
      upsert: false
    });

  if (uploadError) {
    console.error('Upload error:', uploadError);
    return res.status(500).send('Failed to upload ID document.');
  }

  const publicUrl = supabase.storage.from('id-documents').getPublicUrl(fileName).data.publicUrl;

  // Create user
  const { data: newUser, error: userError } = await supabase
    .from('users')
    .insert([{ email, password_hash: hash, role: 'alumni' }])
    .select('id')
    .single();

  if (userError) {
    return res.status(500).send('Failed to create account.');
  }

  // Create registration request
  const { error: reqError } = await supabase
    .from('registration_requests')
    .insert([{
      user_id: newUser.id,
      status: 'pending',
      id_document_path: publicUrl
    }]);

  if (reqError) {
    return res.status(500).send('Failed to submit registration request.');
  }

  // Save profile data now so it is ready when staff approves — is_verified stays false until then
  const { error: profileError } = await supabase
    .from('alumni_profiles')
    .insert([{
      user_id: newUser.id,
      first_name: first_name.trim(),
      middle_name: middle_name ? middle_name.trim() : null,
      last_name: last_name.trim(),
      student_id: studentId,
      batch_year: batch_year ? parseInt(batch_year) : null,
      college: college || null,
      program: program || null,
      email: email,
      contact_number: contact_number || null,
      address: address || null,
      is_verified: false
    }]);

  if (profileError) {
    console.error('[register] profile insert failed:', profileError.message);
    // Undo the half-made account so the person can try again (or claim an existing record)
    // instead of ending up with a login that has no profile.
    await supabase.from('registration_requests').delete().eq('user_id', newUser.id);
    await supabase.from('users').delete().eq('id', newUser.id);
    await supabase.storage.from('id-documents').remove([fileName]);
    if (profileError.code === '23505') {
      // Same student ID, program and batch as a record we already have. Point to the claim flow
      // without saying whose record it is.
      return res.status(409).send('We could not finish your registration with these details. If you graduated before TechniConnect, your record may already be here: use "Claim your record" instead, or contact Alumni Affairs.');
    }
    return res.status(500).send('Failed to save your profile. Please try again.');
  }

  res.json({ success: true });
});

module.exports = router;
