const Expense = require('../models/Expense');
const mongoose = require('mongoose');
const { tenantFilter, tenantCreateFields, andFilters } = require('../utils/tenantScope');
const { dateKey, countOccurrences, isRecurring, RECURRING } = require('../utils/expenseRecurrence');

function asObject(expense) {
  return typeof expense.toObject === 'function' ? expense.toObject() : expense;
}

function formatExpense(expense, period) {
  const obj = asObject(expense);
  const recurrence = obj.recurrence || 'once';
  let periodValue = obj.value;
  if (period && isRecurring(obj)) {
    const end = recurrence === 'always' ? null : obj.recurrenceEnd;
    periodValue = Number(obj.value || 0) * countOccurrences(
      obj.recurrenceStart,
      end,
      period.start,
      period.end
    );
  }
  return {
    id: obj._id.toString(),
    description: obj.description,
    value: obj.value,
    category: obj.category,
    recurrence,
    recurrenceStart: dateKey(obj.recurrenceStart),
    recurrenceEnd: recurrence === 'until' ? dateKey(obj.recurrenceEnd) : null,
    periodValue,
    createdAt: obj.createdAt
  };
}

function recurrencePayload(body) {
  const recurrence = body.recurrence || 'once';
  if (recurrence === 'once') {
    return { recurrence: 'once', recurrenceStart: null, recurrenceEnd: null };
  }
  return {
    recurrence,
    recurrenceStart: body.recurrenceStart || null,
    recurrenceEnd: recurrence === 'until' ? body.recurrenceEnd || null : null
  };
}

function endOfDay(endDate) {
  const parsedEndDate = new Date(endDate);
  if (typeof endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDate.trim())) {
    parsedEndDate.setUTCHours(23, 59, 59, 999);
  }
  return parsedEndDate;
}

async function getAllExpenses(req, res, next) {
  try {
    const { startDate, endDate, category, page = 1, limit = 10 } = req.query;
    
    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 10;
    const skip = (pageNum - 1) * limitNum;
    const categoryFilter = category ? { category } : {};
    const tenant = andFilters(tenantFilter(req), categoryFilter);

    let total = 0;
    let expenses = [];
    let period = null;

    if (startDate || endDate) {
      const range = {};
      if (startDate) range.$gte = new Date(startDate);
      if (endDate) range.$lte = endOfDay(endDate);
      period = {
        start: range.$gte || new Date('2000-01-01T00:00:00.000Z'),
        end: range.$lte || new Date()
      };

      const oneTimeQuery = andFilters(tenant, {
        recurrence: { $nin: RECURRING },
        createdAt: range
      });
      const recurringQuery = andFilters(tenant, {
        recurrence: { $in: RECURRING },
        recurrenceStart: { $lte: period.end },
        $or: [
          { recurrence: 'always' },
          { recurrenceEnd: { $gte: period.start } }
        ]
      });

      const [oneTimeDocs, recurringDocs] = await Promise.all([
        Expense.find(oneTimeQuery).sort({ createdAt: -1 }).limit(10000),
        Expense.find(recurringQuery).limit(10000)
      ]);

      const combined = [
        ...oneTimeDocs.map((doc) => ({
          doc,
          sort: new Date(doc.createdAt).getTime(),
          periodValue: doc.value
        })),
        ...recurringDocs
          .map((doc) => {
            const occurrences = countOccurrences(
              doc.recurrenceStart,
              doc.recurrence === 'always' ? null : doc.recurrenceEnd,
              period.start,
              period.end
            );
            return {
              doc,
              sort: new Date(doc.recurrenceStart || doc.createdAt).getTime(),
              occurrences
            };
          })
          .filter((item) => item.occurrences > 0)
      ].sort((a, b) => b.sort - a.sort);

      total = combined.length;
      expenses = combined.slice(skip, skip + limitNum).map((item) => item.doc);
    } else {
      const query = tenant;
      total = await Expense.countDocuments(query);
      expenses = await Expense.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum);
    }
    
    // Calcular informações de paginação
    const totalPages = Math.ceil(total / limitNum);
    const hasNextPage = pageNum < totalPages;
    const hasPrevPage = pageNum > 1;
    
    res.json({
      success: true,
      data: expenses.map((expense) => formatExpense(expense, period)),
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages,
        hasNextPage,
        hasPrevPage,
        success: true
      }
    });
  } catch (error) {
    next(error);
  }
}

async function createExpense(req, res, next) {
  try {
    const { description, value, category } = req.body;
    
    const expense = new Expense({
      ...tenantCreateFields(req),
      description,
      value,
      category,
      ...recurrencePayload(req.body)
    });
    
    await expense.save();
    
    res.status(201).json({
      success: true,
      data: formatExpense(expense),
      message: 'Gasto criado com sucesso'
    });
  } catch (error) {
    next(error);
  }
}

async function updateExpense(req, res, next) {
  try {
    const { id } = req.params;
    const { description, value, category } = req.body;
    const recurrence = recurrencePayload(req.body);
    
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        error: 'ID inválido'
      });
    }
    
    const expense = await Expense.findOneAndUpdate(
      { _id: id, ...tenantFilter(req) },
      { description, value, category, ...recurrence },
      { new: true, runValidators: true }
    );
    
    if (!expense) {
      return res.status(404).json({
        success: false,
        error: 'Gasto não encontrado'
      });
    }
    
    res.json({
      success: true,
      data: formatExpense(expense),
      message: 'Gasto atualizado com sucesso'
    });
  } catch (error) {
    next(error);
  }
}

async function deleteExpense(req, res, next) {
  try {
    const { id } = req.params;
    
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        error: 'ID inválido'
      });
    }
    
    const expense = await Expense.findOneAndDelete({
      _id: id, ...tenantFilter(req)
    });
    
    if (!expense) {
      return res.status(404).json({
        success: false,
        error: 'Gasto não encontrado'
      });
    }
    
    res.json({
      success: true,
      message: 'Gasto removido com sucesso'
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getAllExpenses,
  createExpense,
  updateExpense,
  deleteExpense
};

