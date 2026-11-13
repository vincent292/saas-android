import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const exports = {};
  if(path==='pos-printer.ts')mocks={'./print-policy':load('print-policy.ts'),'./printer-transport':{},'./printer-logo':load('printer-logo.ts'),...mocks};
  const source = ts.transpileModule(readFileSync(new URL('../src/lib/' + path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInNewContext(source, { exports, require: name => name in mocks ? mocks[name] : require(name), console, setTimeout, clearTimeout });
  return exports;
}
const states = load('bank-payment.ts');
test('bank confirmation is separate from operational activation, held or reviewed payments never complete', () => {
  for (const orderStatus of ['pending', 'cancelled', undefined]) assert.equal(states.isBankPaymentSettled({ status: 'paid', orderStatus }), false);
  for (const patch of [{ checkoutHeld: true }, { scheduleHeld: true }, { applicationState: 'review' }, ...['pending', 'refunded', 'cancelled', undefined].map(paymentStatus => ({ paymentStatus }))]) assert.equal(states.isBankPaymentSettled({ status: 'paid', orderStatus: 'accepted', ...patch }), false);
  for (const orderStatus of ['accepted', 'preparing', 'ready', 'delivered']) assert.equal(states.isBankPaymentSettled({ status: 'paid', orderStatus, paymentStatus: 'paid' }), true);
  assert.equal(states.bankPaymentTitle({ status: 'paid', orderStatus: 'pending' }), 'Pago recibido · Confirmando pedido');
});
test('automatic QR generation requires explicit server availability and no existing request', () => {
  assert.equal(states.canGenerateBankQr({ available: true, status: 'not_created' }), true);
  for (const payment of [null, { available: false, status: 'not_created' }, { available: true, status: 'unavailable' }, { available: true, status: 'pending' }, { available: true, status: 'paid' }]) assert.equal(states.canGenerateBankQr(payment), false);
});
function recoveryFixture() {
  const values = new Map(); let failing = false;
  const storage = { getItem: async key => values.get(key) ?? null, setItem: async (key, value) => { if (failing) throw Error('disk full'); values.set(key, value); } };
  return { ...load('bank-payment-recovery.ts', { '@react-native-async-storage/async-storage': storage }), values, fail: () => { failing = true; } };
}
const first = '11111111-1111-4111-8111-111111111111', second = '22222222-2222-4222-8222-222222222222';
test('simultaneous saved bank payments survive reload and remain isolated by user and restaurant', async () => {
  const f = recoveryFixture();
  await Promise.all([f.rememberBankPayment('cashier', 'local', first), f.rememberBankPayment('cashier', 'local', second), f.rememberBankPayment('cashier', 'local', first)]);
  assert.deepEqual(Array.from(await f.readSavedBankPayments('cashier', 'local')), [first, second]);
  assert.equal((await f.readSavedBankPayments('waiter', 'local')).length, 0);
  assert.equal((await f.readSavedBankPayments('cashier', 'other')).length, 0);
  await f.forgetBankPayment('cashier', 'local', first);
  assert.deepEqual(Array.from(await f.readSavedBankPayments('cashier', 'local')), [second]);
  for (const value of f.values.values()) assert.deepEqual(Object.keys(JSON.parse(value)), ['0']);
});
test('a failed recovery write prevents treating the QR checkout as safely saved', async () => {
  const f = recoveryFixture(); f.fail();
  await assert.rejects(f.rememberBankPayment('user', 'local', first), /disk full/);
  await assert.rejects(f.rememberBankPayment('user', 'local', 'invalid-id'), /No se pudo guardar/);
});
test('corrupt saved state is reported and duplicates or untrusted values are excluded', () => {
  const f = recoveryFixture();
  assert.throws(() => f.parseSavedBankPayments('{broken'));
  assert.throws(() => f.parseSavedBankPayments('{}'));
  assert.deepEqual(Array.from(f.parseSavedBankPayments(JSON.stringify([first, first, 'https://untrusted.test', null]))), [first]);
});
test('AirPrint tickets escape customer-controlled HTML while retaining payment and item details', () => {
  const f = load('pos-printer.ts', { '@react-native-async-storage/async-storage': {}, 'react-native': { Platform: { OS: 'ios' }, PermissionsAndroid: {} } });
  const html = f.buildAirPrintTicket({ order_number: 'POS-42', order_type: 'pos', customer_name: '<script>bad</script>', notes: 'Sin <picante>', total: 30, payment_status: 'paid', order_items: [{ product_name: 'Pizza & queso', quantity: 1, subtotal: 30, notes: 'Extra "queso"' }] }, 'Local', 'BOB');
  assert.doesNotMatch(html, /<script>/); assert.match(html, /&lt;script&gt;/); assert.match(html, /Pizza &amp; queso/); assert.match(html, /PAGADO/); assert.match(html, /30.00/);
});

test('the trash is limited to unpaid private drafts and only terminal references can be pruned', () => {
  const draft = { status: 'pending', paymentStatus: 'pending', orderStatus: 'pending', checkoutHeld: true };
  assert.equal(states.canDiscardBankPayment(draft), true);
  for (const patch of [{ status: 'paid' }, { paymentStatus: 'paid' }, { orderStatus: 'accepted' }, { checkoutHeld: false }]) assert.equal(states.canDiscardBankPayment({ ...draft, ...patch }), false);
  assert.equal(states.bankPaymentIsFinished({ status: 'unavailable', paymentStatus: 'cancelled', orderStatus: 'cancelled' }), true);
  assert.equal(states.bankPaymentIsFinished({ status: 'paid', paymentStatus: 'cancelled', orderStatus: 'cancelled' }), false);
  assert.equal(states.bankPaymentIsFinished(draft), false);
});

test('visible pending QR verifies automatically with bounded frequency and stops after activation',()=>{
 const bank=load('bank-payment.ts'),pending={available:true,status:'pending',paymentStatus:'pending',orderStatus:'pending',checkoutHeld:true};
 assert.equal(bank.shouldAutoVerifyBankPayment(pending,0,10000),true);assert.equal(bank.shouldAutoVerifyBankPayment(pending,3000,10000),false);
 assert.equal(Boolean(bank.shouldAutoVerifyBankPayment({...pending,status:'paid',paymentStatus:'paid',applicationState:'applied'},0,10000)),true);
 for(const payment of [null,{...pending,orderStatus:'cancelled'},{...pending,status:'paid',paymentStatus:'paid',applicationState:'applied',orderStatus:'accepted',checkoutHeld:false},{...pending,status:'paid',applicationState:'review'},{...pending,scheduleHeld:true}])assert.equal(Boolean(bank.shouldAutoVerifyBankPayment(payment,0,10000)),false);
});
