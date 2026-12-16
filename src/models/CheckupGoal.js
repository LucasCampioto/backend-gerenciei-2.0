const mongoose = require('mongoose');
const { organizationScopePlugin } = require('./plugins/organizationScope');

/**
 * Meta anual do Check-up. Só a meta do ano e os meses ajustados à mão ficam
 * gravados; metas de semestre, trimestre, mês, quinzena e semana são
 * calculadas na hora (src/utils/checkup/goals.js).
 */
const checkupGoalSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    year: { type: Number, required: true },
    metric: { type: String, enum: ['faturamento'], default: 'faturamento' },
    annualTarget: { type: Number, required: true, min: 0 },
    /** Como dividir a meta entre os meses: igual (padrão) ou pela sazonalidade do ano anterior. */
    distribution: { type: String, enum: ['igual', 'sazonal'], default: 'igual' },
    /** Meses ajustados à mão: { '2026-12': 45000 }. */
    monthlyOverrides: { type: Map, of: Number, default: {} },
    updatedByUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

checkupGoalSchema.index({ userId: 1, year: 1, metric: 1 }, { unique: true });

checkupGoalSchema.plugin(organizationScopePlugin);

module.exports = mongoose.model('CheckupGoal', checkupGoalSchema);
