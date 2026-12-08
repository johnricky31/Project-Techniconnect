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
    const uniqueStudentId = `16-${String(Date.now()).slice(-4)}-234`;
    it('POST /register creates a pending registration request', async () => {
      const res = await request(app)
        .post('/register')
        .type('form')
        .attach('id_document', Buffer.from('fake pdf content'), 'id.pdf')
        .field('email', uniqueEmail)
        .field('password', 'password123')
        .field('first_name', 'Test')
        .field('last_name', 'Alumni')
        .field('student_id', uniqueStudentId)
        .field('batch_year', '2020')
        .field('college', 'College of Engineering')
        .field('program', 'Computer Science')
        .field('contact_number', '09123456789');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });
  });

  describe('Events (staff)', () => {
    const agent = request.agent(app);
    beforeAll(async () => {
      await agent
        .post('/login')
        .type('form')
        .send({ email: 'staff@cit.edu', password: 'admin123', role: 'staff' });
    });

    it('GET /events/ requires staff auth (unauthenticated redirected)', async () => {
      const res = await request(app).get('/events/');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/login');
    });

    it('GET /events/ returns events for staff', async () => {
      const res = await agent.get('/events/');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    it('POST /events/ creates an event', async () => {
      const res = await agent.post('/events/').send({
        title: 'Test Alumni Reunion',
        description: 'A test event for alumni.',
        location: 'Main Auditorium',
        event_date: new Date(Date.now() + 86400000 * 30).toISOString(),
        capacity: 50
      });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const list = await agent.get('/events/');
      const created = list.body.find(event => event.title === 'Test Alumni Reunion');
      expect(created).toEqual(expect.objectContaining({ _reg_count: expect.any(Number) }));
    });

    it('POST /events/:id updates an event', async () => {
      const list = await agent.get('/events/');
      const event = list.body[0];
      const res = await agent.post(`/events/${event.id}`).send({
        title: 'Updated Alumni Reunion',
        capacity: 100
      });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it('DELETE /events/:id deletes an event', async () => {
      const list = await agent.get('/events/');
      const event = list.body.find(e => e.title === 'Updated Alumni Reunion');
      if (event) {
        const res = await agent.delete(`/events/${event.id}`);
        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
      }
    });

    it('GET /events/:id/registrations returns registrations', async () => {
      const list = await agent.get('/events/');
      const event = list.body[0];
      if (event) {
        const res = await agent.get(`/events/${event.id}/registrations`);
        expect(res.status).toBe(200);
        expect(Array.isArray(res.body)).toBe(true);
      }
    });
  });

  describe('Events (alumni)', () => {
    it('GET /events/alumni-list requires authentication', async () => {
      const res = await request(app).get('/events/alumni-list');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/login');
    });

    it('GET /events/my requires authentication', async () => {
      const res = await request(app).get('/events/my');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/login');
    });
  });

  describe('Events HTML pages', () => {
    it('GET /staff/events serves staff events page', async () => {
      const agent = request.agent(app);
      await agent
        .post('/login')
        .type('form')
        .send({ email: 'staff@cit.edu', password: 'admin123', role: 'staff' });
      const res = await agent.get('/staff/events');
      expect(res.status).toBe(200);
      expect(res.text).toContain('Campus Events');
    });

    it('GET /alumni/events requires authentication', async () => {
      const res = await request(app).get('/alumni/events');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/login');
    });
  });
});
