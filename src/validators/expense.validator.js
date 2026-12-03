const Joi = require('joi');

const expenseSchema = Joi.object({
  description: Joi.string().min(3).required().messages({
    'string.min': 'Descrição deve ter no mínimo 3 caracteres',
    'any.required': 'Descrição é obrigatória'
  }),
  value: Joi.number().min(0).required().messages({
    'number.min': 'Valor deve ser positivo',
    'any.required': 'Valor é obrigatório'
  }),
  category: Joi.string().required().messages({
    'any.required': 'Categoria é obrigatória'
  }),
  recurrence: Joi.string().valid('once', 'until', 'always').default('once'),
  recurrenceStart: Joi.when('recurrence', {
    is: Joi.valid('until', 'always'),
    then: Joi.date().iso().required().messages({
      'any.required': 'Data inicial é obrigatória',
      'date.base': 'Data inicial inválida'
    }),
    otherwise: Joi.date().iso().allow(null, '')
  }),
  recurrenceEnd: Joi.when('recurrence', {
    is: 'until',
    then: Joi.date().iso().min(Joi.ref('recurrenceStart')).required().messages({
      'any.required': 'Data final é obrigatória',
      'date.min': 'Data final não pode ser anterior à data inicial',
      'date.base': 'Data final inválida'
    }),
    otherwise: Joi.date().iso().allow(null, '')
  })
});

module.exports = {
  expenseSchema
};

