import mongoose from 'mongoose';
import dns from 'dns';
import { env } from './env.js';

// Force Node.js to use Google DNS which supports SRV record lookups
dns.setServers(['8.8.8.8', '1.1.1.1']);

export const connectDb = async () => {
  mongoose.set('strictQuery', true);

  const connection = await mongoose.connect(env.mongoUri, {
    serverSelectionTimeoutMS: 10000
  });

  console.log(`MongoDB connected: ${connection.connection.host}`);
};
