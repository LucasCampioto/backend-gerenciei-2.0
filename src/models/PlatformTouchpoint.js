const mongoose = require('mongoose');
const { organizationScopePlugin } = require('./plugins/organizationScope');

const PLATFORM_FEATURES = [
  'agenda_upsell',
  'campaign',
  'form',
  'commercial_journey',
  'whatsapp_funnel_welcome',
  'whatsapp_daily_campaign',
  'whatsapp_simulation_invite',
  'whatsapp_noshow',
  'whatsapp_inactive_return',
  'whatsapp_agenda_reminder',
  'whatsapp_reactivation',
  'whatsapp_recovery',
];

const TOUCHPOINT_ACTIONS = ['shown', 'clicked', 'captured', 'sent', 'contacted'];

const platformTouchpointSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    feature: {
      type: String,
      enum: PLATFORM_FEATURES,
      required: true,
      index: true,
    },
    action: {
      type: String,
      enum: TOUCHPOINT_ACTIONS,
      required: true,
    },
    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Client',
      default: null,
      index: true,
    },
    procedureId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Procedure',
      default: null,
    },
    suggestionId: {
      type: String,
      trim: true,
      default: null,
    },
    eventId: { type: String, trim: true, default: '' },
    campaignId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Campaign',
      default: null,
    },
    campaignLeadId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CampaignLead',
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
    commercialActionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CommercialAction',
      default: null,
    },
    meta: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({}),
    },
  },
  { timestamps: true }
);

platformTouchpointSchema.index({ userId: 1, feature: 1, createdAt: -1 });
platformTouchpointSchema.index({ suggestionId: 1 }, { unique: true, sparse: true });
platformTouchpointSchema.index({ userId: 1, clientId: 1, createdAt: -1 });
platformTouchpointSchema.index({ outboxId: 1 }, { sparse: true });

platformTouchpointSchema.plugin(organizationScopePlugin);

module.exports = mongoose.model('PlatformTouchpoint', platformTouchpointSchema);
module.exports.PLATFORM_FEATURES = PLATFORM_FEATURES;
module.exports.TOUCHPOINT_ACTIONS = TOUCHPOINT_ACTIONS;
