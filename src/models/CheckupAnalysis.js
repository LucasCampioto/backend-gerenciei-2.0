const mongoose = require('mongoose');
const { organizationScopePlugin } = require('./plugins/organizationScope');

const recommendationSchema = new mongoose.Schema(
  {
    title: { type: String, required: true },
    why: { type: String, default: '' },
    impactBRL: { type: Number, default: null },
    ctaPath: { type: String, default: null },
    /** Passos práticos de como executar a recomendação. */
    steps: { type: [String], default: [] },
  },
  { _id: true }
);

/**
 * Análise do Check-up gerada sob demanda para um período.
 * Cada geração é guardada: o histórico vira a lista de Fechamentos.
 */
const checkupAnalysisSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    periodKey: { type: String, required: true, trim: true },
    periodType: { type: String, enum: ['M', 'Q', 'S', 'Y'], required: true },
    periodLabel: { type: String, default: '' },
    isPartial: { type: Boolean, default: false },
    /** Números usados na análise (foto do momento da geração). */
    facts: { type: mongoose.Schema.Types.Mixed, required: true },
    ai: {
      summary: { type: String, default: '' },
      highlights: { type: [String], default: [] },
      alerts: { type: [String], default: [] },
      recommendations: { type: [recommendationSchema], default: [] },
      nextPeriodFocus: { type: [String], default: [] },
    },
    source: { type: String, enum: ['agent', 'rule'], default: 'rule' },
    promptVersion: { type: String, default: null },
    // Quem gerou fica em createdByUserId (organizationScopePlugin).
  },
  { timestamps: true }
);

checkupAnalysisSchema.index({ userId: 1, periodKey: 1, createdAt: -1 });
checkupAnalysisSchema.index({ userId: 1, createdAt: -1 });

checkupAnalysisSchema.plugin(organizationScopePlugin);

module.exports = mongoose.model('CheckupAnalysis', checkupAnalysisSchema);
