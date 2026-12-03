const express = require('express');
const request = require('supertest');

// Mock Supabase client state
let mockResponses = {};

function resetMocks() {
  mockResponses = {};
}

function setResponse(table, cols, response) {
  mockResponses[`${table}|${cols || ''}`] = response;
}

function mockChainable(result) {
  return {
    eq: () => mockChainable(result),
    single: () => result,
    limit: () => result
  };
}

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table) => ({
      select: (cols, opts) => {
        const key = `${table}|${cols || ''}`;
        const base = mockResponses[key] || { data: null, error: null };
        if (opts && opts.count === 'exact' && opts.head === true) {
          return {
            eq: () => ({ count: base.count || 0, error: base.error })
          };
        }
        return mockChainable(base);
      },
      insert: (rows) => {
        return mockResponses[`${table}|insert`] || { error: null };
      }
    })
  })
}));

const eventsRouter = require('../routes/events');

const app = express();
app.use((req, res, next) => {
  req.session = { user: { id: 42, role: 'alumni' } };
  next();
});
app.use('/events', eventsRouter);

describe('Event registration route (inline logic)', () => {
  beforeEach(() => {
    resetMocks();
  });

  it('returns 200 on successful registration', async () => {
    const future = new Date(Date.now() + 86400000 * 30).toISOString();
    setResponse('events', "id, event_date, registration_deadline, capacity", { data: { id: 123, event_date: future, registration_deadline: null, capacity: 10 }, error: null });
    setResponse('event_registrations', '*', { count: 0, error: null });
    setResponse('event_registrations', 'id', { data: [], error: null });
    setResponse('event_registrations', 'insert', { error: null });

    const res = await request(app).post('/events/123/register');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
  });

  it('returns 404 when event not found', async () => {
    setResponse('events', "id, event_date, registration_deadline, capacity", { data: null, error: { message: 'not found' } });

    const res = await request(app).post('/events/123/register');

    expect(res.status).toBe(404);
    expect(res.text).toBe('Event not found.');
  });

  it('returns 400 when event has passed', async () => {
    const past = new Date(Date.now() - 86400000).toISOString();
    setResponse('events', "id, event_date, registration_deadline, capacity", { data: { id: 123, event_date: past, registration_deadline: null, capacity: 10 }, error: null });

    const res = await request(app).post('/events/123/register');

    expect(res.status).toBe(400);
    expect(res.text).toBe('Event has already passed.');
  });

  it('returns 400 when event is full', async () => {
    const future = new Date(Date.now() + 86400000 * 30).toISOString();
    setResponse('events', "id, event_date, registration_deadline, capacity", { data: { id: 123, event_date: future, registration_deadline: null, capacity: 0 }, error: null });
    setResponse('event_registrations', '*', { count: 0, error: null });

    const res = await request(app).post('/events/123/register');

    expect(res.status).toBe(400);
    expect(res.text).toBe('Event is at full capacity.');
  });

  it('returns 409 when already registered', async () => {
    const future = new Date(Date.now() + 86400000 * 30).toISOString();
    setResponse('events', "id, event_date, registration_deadline, capacity", { data: { id: 123, event_date: future, registration_deadline: null, capacity: 10 }, error: null });
    setResponse('event_registrations', '*', { count: 0, error: null });
    setResponse('event_registrations', 'id', { data: [{ id: 1 }], error: null });

    const res = await request(app).post('/events/123/register');

    expect(res.status).toBe(409);
    expect(res.text).toBe('Already registered for this event.');
  });
});
