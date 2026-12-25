import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import { requestId } from './common/middleware/request-id.js';
import { requireAllowedOrigin } from './common/middleware/require-origin.js';
import { errorHandler, notFoundHandler } from './common/middleware/error-handler.js';
import authRoutes from './modules/auth/auth.routes.js';
import departmentRoutes from './modules/departments/department.routes.js';

export const app = express();

app.disable('x-powered-by');
app.use(requestId);
app.use(requireAllowedOrigin);
app.use(helmet());
app.use(cors({ origin: env.APP_ORIGIN, credentials: true, methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'] }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(pinoHttp({ level: env.LOG_LEVEL, redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers.set-cookie'] }));

app.get('/health/live', (_req, res) => res.status(200).json({ success: true, data: { status: 'live' }, meta: {} }));
app.get('/health/ready', (_req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ success: ready, data: { status: ready ? 'ready' : 'not_ready', database: ready ? 'connected' : 'disconnected' }, meta: {} });
});

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/departments', departmentRoutes);
app.use(notFoundHandler);
app.use(errorHandler);
