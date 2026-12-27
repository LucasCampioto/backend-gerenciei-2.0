const mongoose = require('mongoose');

const platformWhatsAppLogSchema = new mongoose.Schema(
  {
    kind: {
      type: String,
      enum: [
        'test',
        'notify_clinic',
        'notify_segment',
        'morning_digest',
        'evening_digest',
        'weekly_digest',
      ],
      required: true,
      index: true,
    },
    toPhone: { type: String, default: '' },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    text: { type: String, default: '' },
    status: {
      type: String,
      enum: ['sent', 'failed', 'skipped'],
      default: 'sent',
    },
    error: { type: String, default: '' },
    filter: { type: mongoose.Schema.Types.Mixed, default: null },
    sentByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model('PlatformWhatsAppLog', platformWhatsAppLogSchema);
