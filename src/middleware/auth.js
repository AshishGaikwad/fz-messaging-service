const { timingSafeEqual } = require('node:crypto');
const env = require('../config/environment');

const userApi = env.USER_API_BASE_URL.replace(/\/+$/, '');
const chatApi = env.CHAT_API_BASE_URL.replace(/\/+$/, '');
const validId = value => /^[1-9]\d{0,18}$/.test(String(value));
const bearer = token => ({ Authorization: token });

async function resolveUser(authorization) {
  if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) return null;
  const response = await fetch(`${userApi}/auth/session`, {
    headers: bearer(authorization), signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return null;
  const session = await response.json();
  return session.state === 'ACTIVE' && validId(session.userId) && Number.isSafeInteger(session.expiresAt)
    && session.expiresAt > Date.now() / 1000 ? session : null;
}

async function authenticateSocket(socket, next) {
  try {
    const token = socket.handshake.auth?.accessToken;
    const authorization = typeof token === 'string' ? `Bearer ${token}` : null;
    const session = await resolveUser(authorization);
    if (!session) return next(new Error('Authentication required'));
    socket.data.userId = session.userId;
    socket.data.authorization = authorization;
    const expiry = setTimeout(() => socket.disconnect(true),
      Math.min(2147483647, session.expiresAt * 1000 - Date.now()));
    socket.once('disconnect', () => clearTimeout(expiry));
    next();
  } catch {
    next(new Error('Authentication unavailable'));
  }
}

async function ownPushRegistration(req, res, next) {
  try {
    const user = await resolveUser(req.get('Authorization'));
    if (!user) return res.sendStatus(401);
    if (!req.body || String(req.body.userId) !== user.userId) return res.sendStatus(403);
    next();
  } catch {
    res.sendStatus(503);
  }
}

function requireInternal(req, res, next) {
  const expected = Buffer.from(process.env.FZ_INTERNAL_API_KEY || '');
  const supplied = Buffer.from(req.get('X-Frenzo-Internal-Key') || '');
  if (!expected.length || expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return res.sendStatus(403);
  }
  next();
}

async function allowedChat(authorization, path) {
  try {
    const response = await fetch(chatApi + path, {
      headers: bearer(authorization), signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

module.exports = { authenticateSocket, ownPushRegistration, requireInternal, allowedChat, validId };
