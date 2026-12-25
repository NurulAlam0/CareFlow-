import { Schema, model, models } from 'mongoose';

const addressSchema = new Schema({
  line1: { type: String, trim: true, maxlength: 200 },
  city: { type: String, trim: true, maxlength: 100 },
  postalCode: { type: String, trim: true, maxlength: 20 },
}, { _id: false });

const patientProfileSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  patientNumber: { type: String, required: true, unique: true, trim: true },
  dateOfBirth: Date,
  gender: { type: String, enum: ['female', 'male', 'other', 'undisclosed'] },
  bloodGroup: { type: String, trim: true, maxlength: 5 },
  address: addressSchema,
  emergencyContact: {
    name: { type: String, trim: true, maxlength: 120 },
    relationship: { type: String, trim: true, maxlength: 60 },
    phone: { type: String, trim: true, maxlength: 30 },
  },
}, { timestamps: true, versionKey: false });

function buildPatientProfileModel() {
  return model('PatientProfile', patientProfileSchema);
}
export const PatientProfile = (models.PatientProfile ?? buildPatientProfileModel()) as ReturnType<typeof buildPatientProfileModel>;
