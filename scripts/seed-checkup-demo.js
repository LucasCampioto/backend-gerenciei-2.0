/**
 * Cria uma clínica demo com ~18 meses de vendas e gastos para testar o Check-up.
 *
 * SÓ roda contra Mongo local (recusa qualquer URI remota):
 *   MONGODB_URI=mongodb://localhost:27017/gerenciei-dev node scripts/seed-checkup-demo.js
 *
 * Login: demo-checkup@example.com / demo1234
 * Rodar de novo apaga e recria os dados da clínica demo.
 */
require('dotenv').config();
const mongoose = require('mongoose');

const uri = process.env.MONGODB_URI || '';
if (!/^mongodb:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(uri)) {
  console.error('Recusado: este seed só roda com MONGODB_URI local (mongodb://localhost:27017/...).');
  process.exit(1);
}

const User = require('../src/models/User');
const Procedure = require('../src/models/Procedure');
const Employee = require('../src/models/Employee');
const Client = require('../src/models/Client');
const Sale = require('../src/models/Sale');
const Expense = require('../src/models/Expense');
const CheckupAnalysis = require('../src/models/CheckupAnalysis');
const CheckupGoal = require('../src/models/CheckupGoal');
const { spMonthKey } = require('../src/utils/checkupPeriod');

const EMAIL = 'demo-checkup@example.com';
const MONTHS = 18;

// PRNG determinístico (mulberry32) para o seed dar sempre o mesmo resultado.
function rng(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(42);
const pick = (list) => list[Math.floor(rand() * list.length)];
const round2 = (n) => Math.round(n * 100) / 100;

const PROCEDURES = [
  { name: 'Limpeza de pele', value: 180, category: 'estetica', weight: 30 },
  { name: 'Design de sobrancelha', value: 60, category: 'estetica', weight: 35 },
  { name: 'Toxina botulínica', value: 1200, category: 'estetica_avancada', weight: 8 },
  { name: 'Preenchimento labial', value: 1500, category: 'estetica_avancada', weight: 5 },
  { name: 'Peeling químico', value: 350, category: 'estetica', weight: 12 },
  { name: 'Microagulhamento', value: 450, category: 'estetica_avancada', weight: 10 },
];
const PAYMENTS = [
  { method: 'pix', fee: 0, weight: 40 },
  { method: 'crédito', fee: 4.5, weight: 35 },
  { method: 'débito', fee: 1.8, weight: 15 },
  { method: 'dinheiro', fee: 0, weight: 7 },
  { method: 'link de pagamento', fee: 5, weight: 3 },
];
// Sazonalidade por mês (jan..dez): dezembro forte, fevereiro fraco.
const SEASON = [0.85, 0.75, 0.95, 1, 1, 0.95, 0.9, 1, 1, 1.05, 1.15, 1.3];

function weighted(list) {
  const total = list.reduce((a, b) => a + b.weight, 0);
  let r = rand() * total;
  for (const item of list) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return list[list.length - 1];
}

/** Instante aleatório dentro do dia (horário comercial em SP = UTC-3). */
function spInstant(year, month, day) {
  const hour = 9 + Math.floor(rand() * 10);
  return new Date(Date.UTC(year, month - 1, day, hour + 3, Math.floor(rand() * 60)));
}

async function main() {
  await mongoose.connect(uri);
  console.log('Conectado em', uri);

  const existing = await User.findOne({ email: EMAIL });
  if (existing) {
    const userId = existing._id;
    await Promise.all([
      Procedure.deleteMany({ userId }), Employee.deleteMany({ userId }), Client.deleteMany({ userId }),
      Sale.deleteMany({ userId }), Expense.deleteMany({ userId }), CheckupAnalysis.deleteMany({ userId }),
      CheckupGoal.deleteMany({ userId }),
    ]);
    await User.deleteOne({ _id: userId });
    console.log('Dados demo anteriores removidos.');
  }

  const now = new Date();
  const user = await User.create({
    name: 'Clínica Demo Check-up',
    email: EMAIL,
    password: 'demo1234',
    planTier: 'profissional',
    subscriptionStatus: 'active',
    stripeSubscriptionId: 'sub_demo_local_checkup', // fictício: só destrava a demo local
    termsAcceptedAt: now,
    privacyAcceptedAt: now,
    patientDataResponsibilityAckAt: now,
  });
  const userId = user._id;

  const procedures = await Procedure.insertMany(
    PROCEDURES.map((p) => ({ userId, name: p.name, value: p.value, category: p.category, returnAfterDays: 30 }))
  );
  const procByName = Object.fromEntries(procedures.map((p) => [p.name, p]));
  const employees = await Employee.insertMany([
    { userId, name: 'Ana', generalCommission: 30 },
    { userId, name: 'Bia', generalCommission: 25 },
  ]);
  const clients = await Client.insertMany(
    Array.from({ length: 160 }, (_, i) => ({ userId, name: `Cliente ${i + 1}`, phone: `1199999${String(i).padStart(4, '0')}`, category: 'cliente' }))
  );

  // Mês atual em SP e os MONTHS-1 anteriores.
  const spNow = new Date(now.getTime() - 3 * 3600 * 1000);
  const months = [];
  for (let i = MONTHS - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(spNow.getUTCFullYear(), spNow.getUTCMonth() - i, 1));
    months.push({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, isCurrent: i === 0 });
  }

  const sales = [];
  months.forEach(({ year, month, isCurrent }, idx) => {
    const growth = 1 + idx * 0.02;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const lastDay = isCurrent ? spNow.getUTCDate() : daysInMonth;
    const count = Math.round(70 * growth * SEASON[month - 1] * (lastDay / daysInMonth));
    // Base de clientes cresce com o tempo: novos + recorrentes.
    const pool = clients.slice(0, Math.min(clients.length, 40 + idx * 7));
    for (let s = 0; s < count; s += 1) {
      const proc = procByName[weighted(PROCEDURES).name];
      const pay = weighted(PAYMENTS);
      const employee = pick(employees);
      const client = rand() < 0.85 ? pick(pool) : null;
      const gross = proc.value;
      const hasDiscount = rand() < 0.15;
      const discount = hasDiscount ? round2(gross * (rand() < 0.5 ? 0.1 : 0.15)) : 0;
      const totalValue = round2(gross - discount);
      const commissionValue = round2(totalValue * (employee.generalCommission / 100));
      const paymentFeeValue = round2(totalValue * (pay.fee / 100));
      const createdAt = spInstant(year, month, 1 + Math.floor(rand() * lastDay));
      if (createdAt > now) continue;
      sales.push({
        userId,
        items: [{ procedureId: proc._id, procedureName: proc.name, quantity: 1, unitValue: gross, totalValue: gross }],
        totalValue,
        commissionValue,
        netValue: round2(Math.max(0, totalValue - commissionValue - paymentFeeValue)),
        paymentMethod: pay.method,
        paymentFeePercentage: pay.fee,
        paymentFeeValue,
        installments: 1,
        discount,
        couponId: hasDiscount && rand() < 0.5 ? new mongoose.Types.ObjectId() : null,
        couponCode: null,
        employeeId: employee._id,
        employeeName: employee.name,
        clientId: client?._id ?? null,
        clientName: client?.name ?? null,
        createdAt,
        updatedAt: createdAt,
      });
    }
  });
  // Insert cru: preserva o createdAt histórico.
  await Sale.collection.insertMany(sales);

  const first = months[0];
  const recurringStart = new Date(Date.UTC(first.year, first.month - 1, 5));
  const expenses = [
    { description: 'Aluguel da sala', value: 4500, category: 'Aluguel', recurrence: 'always', recurrenceStart: recurringStart },
    { description: 'Recepcionista', value: 3200, category: 'Salário', recurrence: 'always', recurrenceStart: recurringStart },
    { description: 'Internet fibra', value: 150, category: 'Internet', recurrence: 'always', recurrenceStart: recurringStart },
  ];
  months.forEach(({ year, month, isCurrent }, idx) => {
    const day = isCurrent ? Math.min(3, spNow.getUTCDate()) : 10;
    const at = spInstant(year, month, day);
    if (at > now) return;
    const spike = idx >= MONTHS - 2 ? 2.2 : 1; // pico de material nos 2 últimos meses
    expenses.push(
      { description: 'Conta de luz', value: round2(380 + rand() * 120), category: 'Energia', recurrence: 'once', createdAt: at },
      { description: 'Insumos do mês', value: round2((1400 + rand() * 400) * spike), category: 'Material', recurrence: 'once', createdAt: at },
      { description: 'Anúncios', value: round2(500 + rand() * 300), category: 'Marketing', recurrence: 'once', createdAt: at },
    );
  });
  await Expense.collection.insertMany(
    expenses.map((e) => ({
      userId,
      recurrenceStart: null,
      recurrenceEnd: null,
      createdAt: e.createdAt || recurringStart,
      updatedAt: e.createdAt || recurringStart,
      ...e,
    }))
  );

  // Meta do ano atual: ~12% acima do ano anterior, com dezembro ajustado à mão.
  const goalYear = Number(spMonthKey(now).slice(0, 4));
  const prevSales = sales.filter((s) => spMonthKey(s.createdAt).startsWith(`${goalYear - 1}-`));
  const prevMonths = new Set(prevSales.map((s) => spMonthKey(s.createdAt))).size;
  // O seed cobre só parte do ano anterior: anualiza antes de aplicar os 12%.
  const prevRevenue = prevMonths
    ? (prevSales.reduce((acc, s) => acc + (s.totalValue || 0), 0) * 12) / prevMonths
    : 0;
  if (prevRevenue > 0) {
    const annualTarget = Math.round((prevRevenue * 1.12) / 1000) * 1000;
    await CheckupGoal.create({
      userId,
      year: goalYear,
      annualTarget,
      monthlyOverrides: { [`${goalYear}-12`]: Math.round((annualTarget * 0.11) / 100) * 100 },
    });
    console.log(`Meta ${goalYear}: R$ ${annualTarget} (ano anterior anualizado R$ ${Math.round(prevRevenue)}).`);
  }

  console.log(`Clínica demo criada: ${sales.length} vendas, ${expenses.length} gastos, ${clients.length} clientes.`);
  console.log(`Login: ${EMAIL} / demo1234  (userId ${userId})`);
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
