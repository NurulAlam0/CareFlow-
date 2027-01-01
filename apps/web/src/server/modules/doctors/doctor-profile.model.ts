import { Schema, model, models, type InferSchemaType } from 'mongoose';

// Register referenced models so populate() works on cold serverless routes.
import '../users/user.model';
import '../departments/department.model';

const doctorProfileSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  doctorCode: { type: String, required: true, unique: true, trim: true },
  departmentIds: [{ type: Schema.Types.ObjectId, ref: 'Department' }],
  designation: { type: String, trim: true, maxlength: 120 },
  qualifications: [{ type: String, trim: true, maxlength: 120 }],
  specialty: { type: String, trim: true, maxlength: 120 },
  bio: { type: String, trim: true, maxlength: 2000 },
  languages: [{ type: String, trim: true, maxlength: 50 }],
  consultationFeeMinor: { type: Number, required: true, min: 0 },
  currency: { type: String, enum: ['BDT'], default: 'BDT', required: true },
  averageConsultationMinutes: { type: Number, required: true, min: 5, max: 240, default: 20 },
  profileImageUrl: String,
  isPublished: { type: Boolean, default: false, required: true },
  isActive: { type: Boolean, default: true, required: true },
}, { timestamps: true, versionKey: false });

doctorProfileSchema.index({ departmentIds: 1, isActive: 1, isPublished: 1 });

export type DoctorProfileDocument = InferSchemaType<typeof doctorProfileSchema>;

function buildDoctorProfileModel() {
  return model('DoctorProfile', doctorProfileSchema);
}
export const DoctorProfile = (models.DoctorProfile ?? buildDoctorProfileModel()) as ReturnType<typeof buildDoctorProfileModel>;
