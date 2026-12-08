/**
 * ============================
 * FZ MESSAGING SERVICE
 * ============================
 * Main server entry point
 */

const express = require('express');
const http = require('http');
const https = require('https');
const socketIO = require('socket.io');
const bodyParser = require('body-parser');
const fs = require('fs');
const path = require('path');

// Configuration & Utils
const env = require('./config/environment');
const logger = require('./utils/logger');
const initializeEureka = require('./config/eureka');

// Middleware
const requestLogger = require('./middleware/requestLogger');
const { authenticateSocket } = require('./middleware/auth');

// Routes & Socket
const initializeRoutes = require('./routes/index');
const registerSocketHandlers = require('./socket/socketHandlers');

// Services
const messageService = require('./services/messageService');

/**
 * ============================
 * APPLICATION SETUP
 * ============================
 */

const app = express();

const httpsOptions = {
  key: fs.readFileSync(path.join(__dirname, '../cert/private.key')),
  cert: fs.readFileSync(path.join(__dirname, '../cert/certificate.crt')),
  // ca: fs.readFileSync(path.join(__dirname, '../cert/ca.crt')), // if needed
};


const createdServer = env.APP_PROTOCOL === 'https' ? https.createServer(httpsOptions,app) : http.createServer(app);
  
console.log(`Using ${env.APP_PROTOCOL} server`);
const server = createdServer;
const io = socketIO(server, {
  cors: { origin: '*' },
});

// Middleware
app.use(bodyParser.json());
app.use(requestLogger);

// API host for message service
const apiHost = `${env.CHAT_API_BASE_URL}`;
messageService.initialize(apiHost);
logger.info('Message persistence API configured', { apiHost });

/**
 * ============================
 * ROUTES
 * ============================
 */
app.use('/', initializeRoutes(io));

/**
 * ============================
 * SOCKET.IO
 * ============================
 */
io.use(authenticateSocket);
registerSocketHandlers(io);

/**
 * ============================
 * EUREKA REGISTRATION
 * ============================
 */
initializeEureka();

/**
 * ============================
 * START SERVER
 * ============================
 */
server.listen(env.PORT, () => {
  logger.info('Server started', { 
    url: `http://${env.SERVER_IP}:${env.PORT}`,
    environment: env.NODE_ENV,
  });
});
