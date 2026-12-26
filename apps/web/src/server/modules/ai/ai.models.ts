// Server-only module. Persistent AI quota and run metadata models.
// Collections are named explicitly so Mongoose pluralization cannot rename them.
// No prompts, credentials or patient data are stored in either collection.
import { Schema, model, models, type InferSchemaType } from 'mongoose';

const aiDailyQuotaSchema = new Schema(
  {
    /** Null userId represents the global daily bucket. */
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true, default: null },
    date: { type: String, required: true, maxlength: 10 },
    count: { type: Number, required: true, default: 0, min: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
aiDailyQuotaSchema.index({ userId: 1, date: 1 }, { unique: true, name: 'uniq_ai_daily_quota_user_date' });

const aiAgentRunSchema = new Schema(
  {
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    agent: { type: String, required: true, maxlength: 80 },
    /** SHA-256 of the normalized server-prepared facts (one-way, never the prompt). */
    inputHash: { type: String, required: true, maxlength: 128 },
    model: { type: String, required: true, maxlength: 120 },
    mode: { type: String, enum: ['live', 'fallback'], required: true },
    status: { type: String, required: true, maxlength: 40 },
    durationMs: { type: Number, required: true, min: 0 },
    summary: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
aiAgentRunSchema.index({ actorUserId: 1, createdAt: -1 });
aiAgentRunSchema.index({ createdAt: -1 });

export type AiDailyQuotaDocument = InferSchemaType<typeof aiDailyQuotaSchema>;
export type AiAgentRunDocument = InferSchemaType<typeof aiAgentRunSchema>;

function buildAiDailyQuotaModel() {
  return model('AIDailyQuota', aiDailyQuotaSchema, 'aiDailyQuotas');
}
export const AIDailyQuota = (models.AIDailyQuota ?? buildAiDailyQuotaModel()) as ReturnType<typeof buildAiDailyQuotaModel>;

function buildAiAgentRunModel() {
  return model('AiAgentRun', aiAgentRunSchema, 'aiAgentRuns');
}
export const AiAgentRun = (models.AiAgentRun ?? buildAiAgentRunModel()) as ReturnType<typeof buildAiAgentRunModel>;
