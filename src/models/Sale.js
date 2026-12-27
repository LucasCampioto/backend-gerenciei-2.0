const mongoose = require('mongoose');
const { organizationScopePlugin } = require('./plugins/organizationScope');

const saleItemSchema = new mongoose.Schema({
  procedureId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Procedure'
  },
  procedureName: {
    type: String,
    required: true
  },
  quantity: {
    type: Number,
    required: true,
    min: 1
  },
  unitValue: {
    type: Number,
    required: true,
    min: 0
  },
  totalValue: {
    type: Number,
    required: true,
    min: 0
  }
}, { _id: false });

const saleSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  items: [saleItemSchema],
  totalValue: {
    type: Number,
    required: true,
    min: 0
  },
  commissionValue: {
    type: Number,
    default: 0,
    min: 0
  },
  netValue: {
    type: Number,
    required: true,
    min: 0
  },
  paymentMethod: {
    type: String,
    enum: ['crédito', 'débito', 'link de pagamento', 'dinheiro', 'pix'],
    required: true
  },
  paymentFeePercentage: {
    type: Number,
    default: 0,
    min: 0,
    max: 100,
  },
  paymentFeeValue: {
    type: Number,
    default: 0,
    min: 0,
  },
  cardBrandGroup: {
    type: String,
    enum: ['visa_master', 'elo_amex', 'default'],
    default: 'default',
  },
  installments: {
    type: Number,
    min: 1,
    max: 12,
    default: 1,
  },
  discount: {
    type: Number,
    default: 0,
    min: 0
  },
  couponId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Coupon',
    default: null,
  },
  couponCode: {
    type: String,
    trim: true,
    default: '',
  },
  employeeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Employee'
  },
  employeeName: {
    type: String
  },
  clientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Client'
  },
  clientName: {
    type: String
  },
  clientPhone: {
    type: String
  },
  isDemo: {
    type: Boolean,
    default: false,
  },
  platformAttribution: {
    feature: { type: String, default: null },
    confidence: { type: String, enum: ['high', 'medium'], default: 'high' },
    touchpointId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PlatformTouchpoint',
      default: null,
    },
    suggestionId: { type: String, default: null },
    campaignId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campaign',
      default: null,
    },
    formId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Form',
      default: null,
    },
    outboxId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'WhatsAppOutbox',
      default: null,
    },
    attributedProcedureIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: () => [],
    },
    attributedAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
}, {
  timestamps: true
});

saleSchema.index({ createdAt: 1 });
saleSchema.index({ userId: 1, 'platformAttribution.feature': 1, createdAt: -1 });

saleSchema.plugin(organizationScopePlugin);

module.exports = mongoose.model('Sale', saleSchema);

