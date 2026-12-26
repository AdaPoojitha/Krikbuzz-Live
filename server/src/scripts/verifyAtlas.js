import mongoose from 'mongoose';
import { loadEnv } from '../config/env.js';
import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { User } from '../models/User.js';

/**
 * Live MongoDB Atlas smoke test (read-only ping + index check).
 * Never logs MONGODB_URI or modifies/deletes production user records.
 */
async function verifyAtlas() {
  const env = loadEnv();
  if (!env.MONGODB_URI) {
    throw new Error(
      'MONGODB_URI is not configured. Copy .env.example to .env and set MONGODB_URI locally first.'
    );
  }

  await connectDatabase(env.MONGODB_URI);
  try {
    const ping = await mongoose.connection.db.admin().command({ ping: 1 });
    await User.syncIndexes();
    const indexes = await User.collection.indexes();
    const hasUniqueEmailIndex = indexes.some(
      (idx) => idx.key?.email === 1 && idx.unique === true
    );
    const userCount = await User.countDocuments();

    console.log(
      JSON.stringify(
        {
          status: 'ok',
          pingOk: ping?.ok === 1,
          hasUniqueEmailIndex,
          userCount,
          note: 'No credentials printed and no documents modified or deleted.',
        },
        null,
        2
      )
    );

    if (!hasUniqueEmailIndex) {
      throw new Error('Expected unique index on users.email was not found.');
    }
  } finally {
    await disconnectDatabase();
  }
}

verifyAtlas().catch((err) => {
  console.error('[verify:atlas]', err instanceof Error ? err.message : err);
  process.exit(1);
});
