import { createServer } from 'node:http';
import { app } from './app.js';
import { connectDatabase } from './config/db.js';
import { env } from './config/env.js';

async function start() {
  await connectDatabase();
  const server = createServer(app);
  server.listen(env.PORT, () => console.info(`CareFlow API listening on http://localhost:${env.PORT}`));

  const shutdown = (signal: string) => {
    console.info(`${signal} received; closing API server.`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((error) => {
  console.error('Failed to start CareFlow API:', error);
  process.exit(1);
});
