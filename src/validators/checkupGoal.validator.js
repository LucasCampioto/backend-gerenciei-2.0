const Joi = require('joi');

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

const goalSchema = Joi.object({
  year: Joi.number().integer().min(2000).max(2100),
  annualTarget: Joi.number().greater(0).max(1e10).required().messages({
    'number.greater': 'Informe uma meta anual maior que zero',
    'any.required': 'Informe a meta anual',
  }),
  distribution: Joi.string().valid('igual', 'sazonal').default('igual'),
  monthlyOverrides: Joi.object()
    .pattern(Joi.string().pattern(MONTH_KEY), Joi.number().min(0).max(1e10))
    .default({})
    .messages({ 'object.unknown': 'Mês inválido nos ajustes (use AAAA-MM)' }),
});

module.exports = { goalSchema, MONTH_KEY };
