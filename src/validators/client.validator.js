const Joi = require('joi');

const clientSchema = Joi.object({
  name: Joi.string().min(2).required().messages({
    'string.min': 'Nome deve ter no mínimo 2 caracteres',
    'any.required': 'Nome é obrigatório'
  }),
  phone: Joi.string().min(8).required().messages({
    'string.min': 'Telefone deve ter no mínimo 8 caracteres',
    'any.required': 'Telefone é obrigatório'
  }),
  category: Joi.string().valid('lead', 'cliente').default('lead'),
  isNewClient: Joi.boolean().default(true),
  clientGroup: Joi.string()
    .valid('lead_quente', 'lead_morno', 'lead_frio', 'cliente_ativa', 'cliente_inativa')
    .default('lead_frio'),
  noReturnReason: Joi.string().allow('').optional(),
  leadSource: Joi.string()
    .valid('redes_sociais', 'google', 'indicacao', 'outros')
    .allow(null, '')
    .optional(),
  leadSourceOther: Joi.string().allow('').optional(),
  birthDate: Joi.string()
    .pattern(/^\d{4}-\d{2}-\d{2}$/)
    .allow('', null)
    .optional()
    .messages({ 'string.pattern.base': 'Data de nascimento inválida' }),
}).custom((value, helpers) => {
  if (value.leadSource === 'outros' && !value.leadSourceOther?.trim()) {
    return helpers.error('any.custom', {
      message: 'Informe o meio de origem quando selecionar Outros',
    });
  }
  return value;
});

module.exports = {
  clientSchema
};
