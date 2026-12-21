import express from 'express';
import {
  getVendorCoupons,
  createVendorCoupon,
  updateVendorCoupon,
  toggleVendorCoupon,
  deleteVendorCoupon,
} from '../../controllers/vendor/vendorCouponController.js';

const router = express.Router();

router.get('/', getVendorCoupons);
router.post('/', createVendorCoupon);
router.put('/:id', updateVendorCoupon);
router.patch('/:id/toggle', toggleVendorCoupon);
router.delete('/:id', deleteVendorCoupon);

export default router;
