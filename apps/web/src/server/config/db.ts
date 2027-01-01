import mongoose from 'mongoose';
import { env } from './env';
import './models';

/**
 * MongoDB connection for the monolith.
 *
 * The connection promise is cached on `globalThis` so Next.js dev-mode hot reloads
 * reuse a single connection instead of opening a new pool per module evaluation.
 * The promise is dropped on failure so a later request can retry.
 */
const globalStore = globalThis as unknown as { __careflowMongoose?: Promise<unknown> | null };

export function connectDatabase(): Promise<unknown> {
  if (mongoose.connection.readyState === 1) return Promise.resolve(mongoose);
  if (!globalStore.__careflowMongoose) {
    mongoose.set('strictQuery', true);
    globalStore.__careflowMongoose = mongoose
      .connect(env.MONGODB_URI, {
        dbName: env.MONGODB_DB,
        serverSelectionTimeoutMS: 10_000,
        maxPoolSize: 20,
      })
      .catch((error: unknown) => {
        globalStore.__careflowMongoose = null;
        throw error;
      });
  }
  return globalStore.__careflowMongoose;
}
