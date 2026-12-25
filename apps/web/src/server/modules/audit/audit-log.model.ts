import { Schema, model, models } from 'mongoose';

const auditLogSchema = new Schema({
  actorUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  action: { type: String, required: true, maxlength: 120 },
  resourceType: { type: String, required: true, maxlength: 80 },
  resourceId: { type: String, required: true, maxlength: 100 },
  summary: { type: Schema.Types.Mixed },
  requestId: { type: String, maxlength: 100 },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

auditLogSchema.index({ resourceType: 1, resourceId: 1, createdAt: -1 });

function buildAuditLogModel() {
  return model('AuditLog', auditLogSchema);
}
export const AuditLog = (models.AuditLog ?? buildAuditLogModel()) as ReturnType<typeof buildAuditLogModel>;
