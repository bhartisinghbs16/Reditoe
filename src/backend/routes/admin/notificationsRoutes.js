/**
 * Admin notifications routes. All protected by adminProtect (applied in index).
 */
import express from 'express';
import {
  getNotifications,
  getNotificationById,
  createNotification,
  messagePerson,
  sendNotification,
  deleteNotification,
} from '../../controllers/admin/adminNotificationController.js';

const router = express.Router();

router.get('/', getNotifications);
router.get('/:id', getNotificationById);
router.post('/', createNotification);
router.post('/person', messagePerson);
router.patch('/:id/send', sendNotification);
router.delete('/:id', deleteNotification);

export default router;
