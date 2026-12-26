import { signupSchema, loginSchema } from '../utils/authSchemas.js';
import { signupUser, loginUser } from '../services/auth.service.js';
import { AppError } from '../utils/errors.js';

function formatZodError(zodError) {
  const details = zodError.issues.map((issue) => ({
    field: issue.path.join('.') || 'body',
    message: issue.message,
  }));
  const firstMessage = details[0]?.message || 'Invalid request data';
  return new AppError(400, firstMessage, { code: 'VALIDATION_ERROR', details });
}

export function createAuthController(getAuthConfig) {
  return {
    async signup(req, res, next) {
      try {
        const parsed = signupSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw formatZodError(parsed.error);
        }

        const result = await signupUser(parsed.data, getAuthConfig());
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },

    async login(req, res, next) {
      try {
        const parsed = loginSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
          throw formatZodError(parsed.error);
        }

        const result = await loginUser(parsed.data, getAuthConfig());
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },

    getMe(req, res) {
      res.status(200).json({ user: req.user });
    },
  };
}
