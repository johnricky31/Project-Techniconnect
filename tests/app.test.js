const request = require('supertest');
const app = require('../server');

describe('TechniConnect API', () => {
  describe('Public pages', () => {
    it('GET / returns landing page', async () => {
      const res = await request(app).get('/');
      expect(res.status).toBe(200);
      expect(res.text).toContain('TechniConnect');
    });

    it('GET /login returns login page', async () => {
      const res = await request(app).get('/login');
      expect(res.status).toBe(200);
    });

    it('GET /register returns registration page', async () => {
      const res = await request(app).get('/register');
      expect(res.status).toBe(200);
    });
  });

  describe('Auth guards', () => {
    it('GET /alumni/dashboard redirects to /login when unauthenticated', async () => {
      const res = await request(app).get('/alumni/dashboard');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/login');
    });

    it('GET /staff/dashboard redirects to /login when unauthenticated', async () => {
      const res = await request(app).get('/staff/dashboard');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/login');
    });
  });

  describe('Login', () => {
    it('POST /login with valid staff credentials redirects to staff dashboard', async () => {
      const res = await request(app)
        .post('/login')
        .type('form')
        .send({ email: 'staff@cit.edu', password: 'admin123', role: 'staff' });
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/staff/dashboard');
    });

    it('POST /login with invalid password returns 401', async () => {
      const res = await request(app)
        .post('/login')
        .type('form')
        .send({ email: 'staff@cit.edu', password: 'wrongpassword', role: 'staff' });
      expect(res.status).toBe(401);
    });

    it('POST /login with missing fields returns 400', async () => {
      const res = await request(app)
        .post('/login')
        .type('form')
        .send({ email: 'staff@cit.edu' });
      expect(res.status).toBe(400);
    });
  });

  describe('Logout', () => {
    it('GET /logout clears session and redirects to /login', async () => {
      const agent = request.agent(app);
      await agent
        .post('/login')
        .type('form')
        .send({ email: 'staff@cit.edu', password: 'admin123', role: 'staff' });
      const res = await agent.get('/logout');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/login');
    });
  });

  describe('Announcements (staff)', () => {
    it('GET /staff/announcements requires authentication', async () => {
      const res = await request(app).get('/staff/announcements');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/login');
    });

    it('GET /staff/announcements returns announcements for authenticated staff', async () => {
      const agent = request.agent(app);
      await agent
        .post('/login')
        .type('form')
        .send({ email: 'staff@cit.edu', password: 'admin123', role: 'staff' });
      const res = await agent.get('/staff/announcements');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  describe('Registration', () => {
    const uniqueEmail = `testalumni_${Date.now()}@example.com`;
    it('POST /register creates a pending registration request', async () => {
      const res = await request(app)
        .post('/register')
        .type('form')
        .attach('id_document', Buffer.from('fake pdf content'), 'id.pdf')
        .field('email', uniqueEmail)
        .field('password', 'password123')
        .field('first_name', 'Test')
        .field('last_name', 'Alumni')
        .field('batch_year', '2020')
        .field('college', 'College of Engineering')
        .field('program', 'Computer Science')
        .field('contact_number', '09123456789');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });
});
