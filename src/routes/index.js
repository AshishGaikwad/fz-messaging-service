/**
 * ============================
 * ROUTES
 * ============================
 */

const express = require('express');
const router = express.Router();

const ExpoTokenController = require('../controllers/expoTokenController');
const HealthController = require('../controllers/healthController');
const NotificationController = require('../controllers/notificationController');
const { ownPushRegistration, requireInternal } = require('../middleware/auth');

/**
 * Initialize routes with Socket.IO instance
 */
function initializeRoutes(io) {
  const notificationController = new NotificationController(io);

  // Health check routes
  router.get('/health', HealthController.getHealth);
  router.get('/info', HealthController.getInfo);

  // Expo token routes
  router.post('/register-expo-token', ownPushRegistration, ExpoTokenController.registerExpoToken);
  router.post('/unregister-expo-token', ownPushRegistration, ExpoTokenController.unregisterExpoToken);

  // Notification routes
  router.post('/send-notification', requireInternal, notificationController.sendNotification);
  router.post('/broadcast-vibe-event', requireInternal, notificationController.broadcastVibeEvent);

  return router;
}

module.exports = initializeRoutes;
