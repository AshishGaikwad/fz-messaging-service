/**
 * ============================
 * SOCKET.IO HANDLERS
 * ============================
 */

const logger = require('../utils/logger');
const userService = require('../services/userService');
const messageService = require('../services/messageService');
const expoService = require('../services/expoService');
const notificationService = require('../services/notificationService');

const previewText = (text = '') => {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > 80 ? `${value.slice(0, 77)}...` : value;
};

const isRealName = (value) => {
  if (typeof value !== 'string') return false;
  const normalized = value.trim();
  return normalized.length > 0 && normalized.toLowerCase() !== 'frenzo user';
};

const firstRealName = (...values) => {
  const found = values.find(isRealName);
  return found ? found.trim() : null;
};

const resolveSenderImage = (message = {}, senderProfile = {}) =>
  message.senderProfileImage ||
  message.senderProfileImageLowQuality ||
  message.senderImageUrl ||
  senderProfile?.profileImage ||
  null;

const getMessageNotificationKey = (message = {}, senderId, receiverId) => {
  const messageId = message.id || message.messageId || message.clientMessageId;
  if (messageId) return `message:${messageId}`;
  return `chat:${[String(senderId), String(receiverId)].sort().join('_')}:${senderId}:${previewText(message.text)}`;
};

/**
 * Register all Socket.IO event handlers
 */
const { allowedChat, validId } = require('../middleware/auth');

function registerSocketHandlers(io) {
  io.on('connection', (socket) => {
    const { userId, authorization } = socket.data;
    logger.info('Socket connected', { socketId: socket.id });

    /**
     * Register user and send pending messages
     */
    socket.on('register', async () => {
      userService.registerUserSocket(userId, socket.id);

      const pendingNotifications = notificationService.drainPendingNotifications(userId);
      if (pendingNotifications.length > 0) {
        pendingNotifications.forEach((notification) => {
          socket.emit('notification', notification);
        });
        logger.info('Pending notifications delivered', { userId, count: pendingNotifications.length });
      }

      try {
        const messages = await messageService.getPendingMessages(userId, authorization);
        if (messages.length > 0) {
          socket.emit('pending_messages', { message: messages });
          logger.info('Offline messages delivered', { userId, count: messages.length });
        }
      } catch (err) {
        logger.error('Failed to fetch offline messages', { userId, error: err.message });
      }
    });

    /**
     * Handle private messages
     */
    socket.on('private_message', async (payload) => {
      const { toUserId, message } = payload ?? {};
      logger.info('Private message received', { fromSocketId: socket.id, toUserId });

      if (!validId(toUserId) || !message || typeof message !== 'object') {
        logger.warn('Invalid private message payload', { socketId: socket.id });
        return;
      }

      if (!(await allowedChat(authorization, `/api/messages/allowed/${toUserId}`))) {
        socket.emit('private_message_blocked', {
          toUserId,
          reason: 'FORBIDDEN',
        });
        return;
      }

      const senderProfile = await userService.getUserProfile(userId);
      const timestamp = Date.now();
      const createdAt = new Date(timestamp).toISOString();
      const conversationId = [userId, String(toUserId)].sort().join('_');
      const enrichedMessage = {
        ...message,
        sender: userId,
        receiver: toUserId,
        conversationId,
        timestamp,
        createdAt,
        senderName: firstRealName(senderProfile?.fullName) || 'Frenzo user',
        senderProfileImage: resolveSenderImage({}, senderProfile),
        messagePreview: previewText(message.text),
      };
      const notificationKey = getMessageNotificationKey(enrichedMessage, enrichedMessage.sender, toUserId);
      const targetSocketId = userService.getUserSocket(toUserId);

      // OFFLINE -> save to database + send push notification
      if (!targetSocketId) {
        logger.info('User offline, persisting message', { toUserId });

        const messageData = {
          sender: enrichedMessage.sender,
          receiver: toUserId,
          content: enrichedMessage,
        };

        if (!(await messageService.saveOfflineMessage(messageData, authorization))) {
          socket.emit('private_message_blocked', { toUserId, reason: 'DELIVERY_FAILED' });
          return;
        }

        try {
          const tokens = userService.getUserExpoTokens(toUserId);
          if (tokens.length > 0) {
            await expoService.sendPush(tokens, enrichedMessage.senderName, enrichedMessage.messagePreview, {
              type: 'CHAT_MESSAGE',
              conversationId,
              messageId: enrichedMessage.id || enrichedMessage.messageId || enrichedMessage.clientMessageId,
              senderId: enrichedMessage.sender,
              receiverId: toUserId,
              senderName: enrichedMessage.senderName,
              senderProfileImage: enrichedMessage.senderProfileImage || '',
              senderProfileImageLowQuality: enrichedMessage.senderProfileImage || '',
              senderImageUrl: enrichedMessage.senderProfileImage || '',
              messagePreview: enrichedMessage.messagePreview,
              notificationKey,
              categoryId: 'CHAT_MESSAGE_REPLY',
              createdAt,
            });
            logger.info('Expo push sent', { toUserId, tokens: tokens.length });
          } else {
            logger.warn('Offline push skipped; receiver has no Expo tokens', { toUserId });
          }
        } catch (err) {
          logger.error('Failed to send Expo push', { toUserId, error: err.message });
        }

        return;
      }

      // ONLINE -> deliver via socket
      io.to(targetSocketId).emit('private_message', {
        from: socket.id,
        message: enrichedMessage,
        timestamp: Date.now(),
      });
      logger.info('Message delivered via socket', { fromSocketId: socket.id, toSocketId: targetSocketId });
    });

    /**
     * Vibe Mode rooms. The matching service owns persistence; this server
     * handles the low-latency fanout to active mobile clients.
     */
    socket.on('vibe_subscribe', async (payload) => {
      const { vibeId, sessionId } = payload ?? {};
      if (!validId(vibeId) || (sessionId != null && !validId(sessionId))) {
        logger.warn('Invalid vibe_subscribe payload', { socketId: socket.id });
        return;
      }

      const search = new URLSearchParams({ vibeId });
      if (sessionId != null) search.set('sessionId', sessionId);
      if (!(await allowedChat(authorization, `/api/vibe/participation?${search}`))) return;
      const room = sessionId ? `vibe:session:${sessionId}` : `vibe:${vibeId}`;
      socket.join(room);
      socket.emit('vibe_subscribed', { room, vibeId, sessionId });
      logger.info('Socket joined vibe room', { socketId: socket.id, room });
    });

    socket.on('vibe_unsubscribe', (payload) => {
      const { vibeId, sessionId } = payload ?? {};
      if (!vibeId && !sessionId) return;

      const room = sessionId ? `vibe:session:${sessionId}` : `vibe:${vibeId}`;
      socket.leave(room);
      logger.info('Socket left vibe room', { socketId: socket.id, room });
    });

    /**
     * Temporary Vibe chat messages. These are live-only and are not persisted
     * as normal chat messages when the receiver is offline.
     */
    socket.on('vibe_message', async (incoming) => {
      const { toUserId, sessionId, message } = incoming ?? {};
      if (!validId(toUserId) || !validId(sessionId) || !message || typeof message !== 'object') {
        logger.warn('Invalid vibe message payload', { socketId: socket.id });
        return;
      }

      const targetSocketId = userService.getUserSocket(toUserId);
      const search = new URLSearchParams({ receiverId: toUserId, sessionId });
      if (!(await allowedChat(authorization, `/api/vibe/messages/allowed?${search}`))) {
        socket.emit('vibe_message_blocked', {
          toUserId,
          sessionId,
          reason: 'FORBIDDEN',
        });
        return;
      }

      if (!targetSocketId) {
        try {
          const tokens = userService.getUserExpoTokens(toUserId);
          if (tokens.length > 0) {
            await expoService.sendPush(
              tokens,
              'New Vibe message',
              'You have a new message in Vibe Mode.',
              {
                type: 'VIBE_MESSAGE',
                sessionId,
                senderId: userId,
              }
            );
            logger.info('Vibe Expo push sent', { toUserId, sessionId, tokens: tokens.length });
          } else {
            logger.warn('Vibe push skipped; receiver has no Expo tokens', { toUserId, sessionId });
          }
        } catch (err) {
          logger.error('Failed to send vibe Expo push', { toUserId, sessionId, error: err.message });
        }

        socket.emit('vibe_message_failed', {
          toUserId,
          sessionId,
          reason: 'USER_OFFLINE',
          messageId: message.id,
        });
        logger.info('Vibe message target offline', { toUserId, sessionId });
        return;
      }

      const payload = {
        sessionId,
        from: socket.id,
        message: {
          ...message,
          sender: userId,
          sessionId,
          receiver: toUserId,
          timestamp: message.timestamp || Date.now(),
        },
      };

      io.to(targetSocketId).emit('vibe_message', payload);
      logger.info('Vibe message delivered', { toUserId, sessionId });
    });

    /**
     * Handle disconnect
     */
    socket.on('disconnect', (reason) => {
      const userId = userService.unregisterUser(socket.id);
      if (userId) {
        logger.info('User disconnected', { userId, reason });
      }
    });
  });
}

module.exports = registerSocketHandlers;
