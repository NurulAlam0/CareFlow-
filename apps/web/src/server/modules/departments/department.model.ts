import { Schema, model, models, type InferSchemaType } from 'mongoose';

const departmentSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  slug: { type: String, required: true, trim: true, lowercase: true, unique: true },
  description: { type: String, trim: true, maxlength: 1000 },
  imageUrl: { type: String, trim: true },
  isActive: { type: Boolean, default: true, required: true },
  sortOrder: { type: Number, default: 0, min: 0 },
}, { timestamps: true, versionKey: false });

departmentSchema.index({ isActive: 1, sortOrder: 1, name: 1 });

export type DepartmentDocument = InferSchemaType<typeof departmentSchema>;

function buildDepartmentModel() {
  return model('Department', departmentSchema);
}
export const Department = (models.Department ?? buildDepartmentModel()) as ReturnType<typeof buildDepartmentModel>;
