/**
 * ============================
 * MESSAGE SERVICE
 * ============================
 */

const logger = require('../utils/logger');

class MessageService {
  constructor() {
    this.apiHost = null;
  }

  /**
   * Initialize message service with API host
   */
  initialize(apiHost) {
    this.apiHost = String(apiHost || '').replace(/\/+$/, '');
  }

  /**
   * Fetch pending offline messages for user
   */
  async getPendingMessages(userId, authorization) {
    logger.debug('Fetching pending messages for user', { userId, apiHost: this.apiHost });
    try {
      const response = await fetch(`${this.apiHost}/api/messages/pending/${userId}`, {
        headers: { Authorization: authorization }, signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        const messages = await response.json();
        logger.info('Pending messages fetched', { userId, count: messages.length });
        return messages;
      } else {
        logger.warn('No pending messages', { userId });
        return [];
      }
    } catch (err) {
      logger.error('Failed to fetch pending messages', { userId, error: err.message });
      return [];
    }
  }

  /**
   * Save offline message to database
   */
  async saveOfflineMessage({ sender, receiver, content }, authorization) {
    logger.info('Saving offline message', { sender, receiver });
    logger.debug('Saving offline message for receiver', { receiver, apiHost: this.apiHost });
    try {
      const response = await fetch(`${this.apiHost}/api/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authorization },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({
          sender,
          recipient: receiver,
          content: JSON.stringify(content),
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        logger.error('Failed to save offline message', { errorText });
        return false;
      } else {
        logger.info('Offline message saved', { receiver });
        return true;
      }
    } catch (err) {
      logger.error('Message API error', { error: err.message });
      return false;
    }
  }
}

module.exports = new MessageService();
