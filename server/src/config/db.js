import mongoose from 'mongoose';

function sanitizeErrorMessage(err) {
  const raw = err instanceof Error ? err.message : String(err);
  // Strip any accidental MongoDB URI or credentials from error output.
  return raw.replace(/mongodb(\+srv)?:\/\/\S+/gi, '[redacted-mongodb-uri]');
}

let listenersAttached = false;

function attachConnectionListeners() {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('connected', () => {
    console.log('[db] Connected to MongoDB');
  });

  mongoose.connection.on('disconnected', () => {
    console.log('[db] Disconnected from MongoDB');
  });

  mongoose.connection.on('error', (err) => {
    console.error('[db] MongoDB connection error:', sanitizeErrorMessage(err));
  });
}

/**
 * Opens a persistent pooled Mongoose connection.
 * Never logs the URI or credentials and never falls back to an in-memory database.
 */
export async function connectDatabase(mongoUri) {
  if (!mongoUri || typeof mongoUri !== 'string') {
    throw new Error('MONGODB_URI is required to connect to MongoDB');
  }

  attachConnectionListeners();

  try {
    await mongoose.connect(mongoUri, {
      maxPoolSize: 10,
      minPoolSize: 1,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 45000,
    });
    return mongoose.connection;
  } catch (err) {
    throw new Error(`Failed to connect to MongoDB: ${sanitizeErrorMessage(err)}`);
  }
}

export async function disconnectDatabase() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
