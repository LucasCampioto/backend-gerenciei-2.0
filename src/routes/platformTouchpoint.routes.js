const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth.middleware');
const {
  upsellClick,
  journeyClick,
} = require('../controllers/platformTouchpoint.controller');

router.use(authenticate);

router.post('/upsell-click', upsellClick);
router.post('/journey-click', journeyClick);

module.exports = router;
