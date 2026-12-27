const mongoose = require('mongoose');
const { organizationScopePlugin } = require('./plugins/organizationScope');

const ACTION_TYPES = [
  'reactivation_focus',
  'upsell_focus',
  'procedure_push',
  'lead_gen_focus',
  'journey_batch',
  'whatsapp_campaign_draft',
];

const ACTION_STATUSES = ['proposed', 'approved', 'rejected', 'executed'];

const playbookActionSchema = new mongoose.Schema(
  {
    localId: { type: String, required: true },
    type: { type: String, enum: ACTION_TYPES, required: true },
    title: { type: String, required: true, trim: true },
    rationale: { type: String, default: '' },
    expectedImpact: { type: String, default: '' },
    priority: { type: Number, default: 50 },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    hrefHint: { type: String, default: '' },
    howToExecute: { type: [String], default: [] },
    suggestedMessage: { type: String, default: '' },
    targetsPreview: { type: [mongoose.Schema.Types.Mixed], default: [] },
    status: {
      type: String,
      enum: ACTION_STATUSES,
      default: 'proposed',
      index: true,
    },
    approvedAt: { type: Date, default: null },
    rejectedAt: { type: Date, default: null },
    executedRef: {
      kind: { type: String, default: '' },
      id: { type: String, default: '' },
      href: { type: String, default: '' },
      message: { type: String, default: '' },
    },
  },
  { _id: false }
);

const salesPlaybookRunSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    year: {
      type: Number,
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['ready', 'stale'],
      default: 'ready',
      index: true,
    },
    factsSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    topMonths: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    displayTopMonths: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    contrastMonths: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    playbook: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    actions: {
      type: [playbookActionSchema],
      default: [],
    },
    agentRunId: { type: String, default: '' },
    promptVersion: { type: String, default: '' },
    source: {
      type: String,
      enum: ['agent', 'heuristic', 'rule'],
      default: 'rule',
    },
    generatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

salesPlaybookRunSchema.index({ userId: 1, year: 1, status: 1, generatedAt: -1 });
salesPlaybookRunSchema.plugin(organizationScopePlugin);

module.exports = mongoose.model('SalesPlaybookRun', salesPlaybookRunSchema);
module.exports.ACTION_TYPES = ACTION_TYPES;
module.exports.ACTION_STATUSES = ACTION_STATUSES;
