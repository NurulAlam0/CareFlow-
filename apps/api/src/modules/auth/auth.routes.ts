import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate } from '../../common/middleware/authenticate.js';
import { validateBody } from '../../common/middleware/validate.js';
import { forgotPasswordPlaceholder, me, refresh, register, signIn, signOut } from './auth.controller.js';
import { loginSchema, registerSchema } from './auth.validation.js';

const router = Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false });

router.post('/register', authLimiter, validateBody(registerSchema), register);
router.post('/login', authLimiter, validateBody(loginSchema), signIn);
router.post('/refresh', authLimiter, refresh);
router.post('/logout', signOut);
router.post('/forgot-password', authLimiter, forgotPasswordPlaceholder);
router.get('/me', authenticate, me);

export default router;
