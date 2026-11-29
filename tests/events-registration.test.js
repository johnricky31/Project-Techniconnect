const express = require('express');
const request = require('supertest');

const mockRpc = jest.fn();

jest.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: (...args) => mockRpc(...args)
  })
}));

const eventsRouter = require('../routes/events');

const app = express();
app.use((req, res, next) => {
  req.session = { user: { id: 42, role: 'alumni' } };
  next();
});
app.use('/events', eventsRouter);

describe('Atomic event registration route', () => {
  beforeEach(() => mockRpc.mockReset());

  it('uses the database registration function and returns success', async () => {
    mockRpc.mockResolvedValue({ data: 'registered', error: null });

    const res = await request(app).post('/events/123/register');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
    expect(mockRpc).toHaveBeenCalledWith('register_for_event', {
      p_event_id: '123',
      p_user_id: 42
    });
  });

  it('returns a capacity error when the database rejects a full event', async () => {
    mockRpc.mockResolvedValue({ data: 'full', error: null });

    const res = await request(app).post('/events/123/register');

    expect(res.status).toBe(400);
    expect(res.text).toBe('Event is at full capacity.');
  });
});
