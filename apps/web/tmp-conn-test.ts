import mongoose from 'mongoose';
import { User } from './src/server/modules/users/user.model';

process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/careflow_medical_intake_test?replicaSet=rs0';

await mongoose.connect(process.env.MONGODB_URI!, { dbName: 'careflow_medical_intake_test', serverSelectionTimeoutMS: 10_000 });
await mongoose.connection.dropDatabase();
await User.createIndexes();

const user = await User.create({
  fullName: 'Test',
  email: 'test@example.test',
  passwordHash: 'hash',
  role: 'patient',
  status: 'active',
});
console.log('Created user:', user._id.toString());

const found = await User.findById(user._id);
console.log('Found user:', found ? found._id.toString() : 'NOT FOUND');

await mongoose.connection.dropDatabase();
await mongoose.disconnect();
