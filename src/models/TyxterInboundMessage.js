const mongoose = require('mongoose');
const { organizationScopePlugin } = require('./plugins/organizationScope');

const tyxterInboundMessageSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      default: null,
      index: true,
    },
    tyxterMessageId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    phoneNumberId: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    fromPhone: {
      type: String,
      trim: true,
      default: '',
      index: true,
    },
    profileName: {
      type: String,
      trim: true,
      default: '',
    },
    contentType: {
      type: String,
      trim: true,
      default: 'text',
    },
    textBody: {
      type: String,
      trim: true,
      default: '',
    },
    rawContent: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    occurredAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

tyxterInboundMessageSchema.plugin(organizationScopePlugin);

module.exports = mongoose.model('TyxterInboundMessage', tyxterInboundMessageSchema);
