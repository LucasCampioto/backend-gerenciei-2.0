const mongoose = require('mongoose');
const { organizationScopePlugin } = require('./plugins/organizationScope');

const expenseSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  description: {
    type: String,
    required: true,
    trim: true
  },
  value: {
    type: Number,
    required: true,
    min: 0
  },
  category: {
    type: String,
    required: true,
    trim: true
  },
  /** once = lançamento único; until = parcelado; always = todo mês, sem fim. */
  recurrence: {
    type: String,
    enum: ['once', 'until', 'always'],
    default: 'once'
  },
  recurrenceStart: {
    type: Date,
    default: null
  },
  recurrenceEnd: {
    type: Date,
    default: null
  }
}, {
  timestamps: true
});

expenseSchema.index({ createdAt: 1 });

expenseSchema.plugin(organizationScopePlugin);

module.exports = mongoose.model('Expense', expenseSchema);

