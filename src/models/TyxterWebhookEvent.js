const mongoose = require('mongoose');

/**
 * Deduplicação de webhooks Tyxter (entrega at-least-once).
 * envelopeId = header tyxter-webhook-id.
 */
const tyxterWebhookEventSchema = new mongoose.Schema(
  {
    envelopeId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    sourceEventId: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    type: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    phoneNumberId: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    messageId: {
      type: String,
      trim: true,
      default: '',
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    processedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('TyxterWebhookEvent', tyxterWebhookEventSchema);
