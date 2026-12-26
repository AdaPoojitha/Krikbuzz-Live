import mongoose from 'mongoose';
import { z } from 'zod';
import { ChatMessage, serializeChatMessage } from '../models/ChatMessage.js';
import { matchExists } from '../services/simulation.service.js';
import { matchEventBus } from '../events/matchEvents.js';
import { AppError } from '../utils/errors.js';

export function createChatController({
  moderationService,
  rateLimiter,
  maxLength = 300,
  eventBus = matchEventBus,
}) {
  // Unknown fields (userId, name, role, moderation) are stripped so client cannot forge identity.
  const chatBodySchema = z.object({
    text: z
      .string({ error: 'Message text is required' })
      .trim()
      .min(1, 'Message text cannot be empty')
      .max(maxLength, `Message must not exceed ${maxLength} characters`),
  });

  return {
    async postChatMessage(req, res, next) {
      try {
        const matchId = req.params.id;
        const exists = await matchExists(matchId);
        if (!exists) {
          throw new AppError(404, `Match not found: ${matchId}`, { code: 'MATCH_NOT_FOUND' });
        }

        const parsed = chatBodySchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          const msg = parsed.error.issues[0]?.message || 'Invalid chat message';
          throw new AppError(400, msg, { code: 'VALIDATION_ERROR' });
        }

        // Consume rolling rate-limit slot BEFORE calling AI moderation so abusive
        // users cannot repeatedly exhaust LLM quota.
        const limitResult = rateLimiter.consume(req.user.id);
        if (!limitResult.allowed) {
          res.setHeader('Retry-After', String(limitResult.retryAfterSec));
          throw new AppError(429, 'Rate limit exceeded: maximum 5 messages per 10 seconds.', {
            code: 'CHAT_RATE_LIMITED',
          });
        }

        const modResult = await moderationService.moderateMessage(parsed.data.text);
        if (!modResult.allowed) {
          throw new AppError(422, 'Message blocked by chat safety moderation', {
            code: 'CHAT_MODERATION_BLOCKED',
            details: [
              {
                field: 'moderation',
                message: modResult.reason,
                source: modResult.source,
              },
            ],
          });
        }

        const saved = await ChatMessage.create({
          matchId,
          userId: req.user.id,
          senderName: req.user.name,
          text: parsed.data.text,
          moderation: {
            allowed: true,
            source: modResult.source,
            reason: modResult.reason,
          },
        });

        const publicMessage = serializeChatMessage(saved);
        eventBus.publishChatMessage({ matchId, message: publicMessage });

        res.status(201).json({ message: publicMessage });
      } catch (err) {
        next(err);
      }
    },

    async getChatHistory(req, res, next) {
      try {
        const matchId = req.params.id;
        const exists = await matchExists(matchId);
        if (!exists) {
          throw new AppError(404, `Match not found: ${matchId}`, { code: 'MATCH_NOT_FOUND' });
        }

        const rawLimit = req.query.limit;
        let limit = 50;
        if (rawLimit !== undefined && rawLimit !== '') {
          if (!/^\d+$/.test(String(rawLimit))) {
            throw new AppError(400, 'Query parameter "limit" must be a positive integer');
          }
          limit = Math.min(100, Math.max(1, Number(rawLimit)));
        }

        const filter = { matchId, 'moderation.allowed': true };
        const rawBefore = req.query.before;
        if (typeof rawBefore === 'string' && rawBefore.trim() !== '') {
          if (mongoose.isValidObjectId(rawBefore.trim())) {
            filter._id = { $lt: new mongoose.Types.ObjectId(rawBefore.trim()) };
          } else {
            const parsedDate = new Date(rawBefore.trim());
            if (Number.isNaN(parsedDate.getTime())) {
              throw new AppError(400, 'Query parameter "before" must be a valid timestamp or message ID');
            }
            filter.createdAt = { $lt: parsedDate };
          }
        }

        const docs = await ChatMessage.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .limit(limit)
          .lean();

        const messages = docs.reverse().map(serializeChatMessage);
        const nextCursor = docs.length === limit && messages.length > 0 ? messages[0].id : null;

        res.status(200).json({ matchId, messages, nextCursor });
      } catch (err) {
        next(err);
      }
    },
  };
}
