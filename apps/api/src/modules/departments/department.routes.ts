import { Router } from 'express';
import { authenticate } from '../../common/middleware/authenticate.js';
import { authorize } from '../../common/middleware/authorize.js';
import { validateBody } from '../../common/middleware/validate.js';
import { getDepartments, patchDepartment, postDepartment } from './department.controller.js';
import { createDepartmentSchema, updateDepartmentSchema } from './department.validation.js';

const router = Router();
router.get('/', (req, res, next) => {
  if (req.header('authorization')) return authenticate(req, res, next);
  next();
}, getDepartments);
router.post('/', authenticate, authorize('admin'), validateBody(createDepartmentSchema), postDepartment);
router.patch('/:id', authenticate, authorize('admin'), validateBody(updateDepartmentSchema), patchDepartment);

export default router;
