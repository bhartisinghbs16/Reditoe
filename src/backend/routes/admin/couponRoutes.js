import express from 'express';
import {
  getCoupons,
  getCouponById,
  createCoupon,
  updateCoupon,
  deleteCoupon,
  toggleCoupon,
  getCouponStats,
  searchCouponRecipients,
} from '../../controllers/admin/adminCouponController.js';

const router = express.Router();

router.get('/stats', getCouponStats);
router.get('/recipients', searchCouponRecipients);
router.get('/', getCoupons);
router.get('/:id', getCouponById);
router.post('/', createCoupon);
router.put('/:id', updateCoupon);
router.delete('/:id', deleteCoupon);
router.patch('/:id/toggle', toggleCoupon);

export default router;