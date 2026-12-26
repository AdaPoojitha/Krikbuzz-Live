import mongoose from 'mongoose';

const chatMessageSchema = new mongoose.Schema(
  {
    matchId: {
      type: String,
      required: true,
      trim: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    senderName: {
      type: String,
      required: true,
      trim: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    moderation: {
      allowed: { type: Boolean, required: true, default: true },
      source: { type: String, enum: ['ai'], required: true, default: 'ai' },
      reason: { type: String, default: 'safe' },
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'chatmessages',
  }
);

// Supports fast reverse-chronological history and cursor pagination per match.
chatMessageSchema.index({ matchId: 1, createdAt: -1, _id: -1 });

export const ChatMessage =
  mongoose.models.ChatMessage || mongoose.model('ChatMessage', chatMessageSchema);

/**
 * Returns public-safe chat message shape.
 * Never exposes email, passwordHash, or internal moderation prompts/metadata.
 */
export function serializeChatMessage(doc) {
  return {
    id: (doc._id ?? doc.id).toString(),
    userId: (doc.userId?._id ?? doc.userId).toString(),
    name: doc.senderName,
    text: doc.text,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
  };
}
