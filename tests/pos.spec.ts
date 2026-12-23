import { test, expect, type Page, type WebSocketRoute } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { cashTotals, parseAmount, tableFromQr } from '../src/lib/domain';

const restaurantId = '11111111-1111-4111-8111-111111111111';
const productId = '22222222-2222-4222-8222-222222222222';
const table = { id: '33333333-3333-4333-8333-333333333333', name: 'Mesa 4', code: 'M4', capacity: 4, status: 'available' };
async function setup(page: Page, waiter = false, initialShiftActive = true, kitchenEnabled = true, withRider = false, withTableCall = false, overrides: { tables?: Array<typeof table & { activeVisitId?: string }>; orders?: Array<Record<string, unknown>>; productName?: string; productPrice?: number; groups?: Array<{ id: string; product_id: string; name: string; min_choices: number; max_choices: number; is_required: boolean }>; options?: Array<{ id: string; product_id: string; option_group_id: string; name: string; price_delta: number }>; variants?: Array<{ id: string; product_id: string; name: string; price_delta: number }>; realtime?: (socket: WebSocketRoute) => void } = {}) {
  const calls: Record<string, unknown>[] = [];
  const profile = { id: '44444444-4444-4444-8444-444444444444', full_name: 'Ana Perez' };
  const restaurant = { id: restaurantId, name: 'Restaurante de prueba', slug: 'prueba', role: waiter ? 'waiter' : 'cashier', canManage: !waiter };
  let accepted = false;
  let paid = false;
  let bankGenerated = false;
  let bankOrderType = "table";
  let bankDiscarded = false;
  let shiftActive = initialShiftActive;
  let tableCallAttended = false;
  const snapshot = () => ({
    restaurant, products: [{ id: productId, name: overrides.productName ?? 'Hamburguesa clasica', description: 'Con papas', price: overrides.productPrice ?? 30, image_url: null, category_id: 'food' }],
    categories: [{ id: 'food', name: 'Comidas' }], variants: overrides.variants ?? [], groups: overrides.groups ?? [], options: overrides.options ?? [], tables: overrides.tables ?? [table],
    cashOpen: true, cashSession: waiter ? null : { id: '55555555-5555-4555-8555-555555555555', opening_amount: 100, opened_at: new Date().toISOString() },
    movements: [], settings: { currency: 'BOB', qr_payment_url: null, bankQrAvailable: true, table_orders_enabled: true, kitchen_enabled: kitchenEnabled },
    waiterShift: waiter ? { active: shiftActive, openedAt: shiftActive ? new Date().toISOString() : null } : null,
    orders: overrides.orders ?? [{ id: '66666666-6666-4666-8666-666666666666', table_id: withRider ? null : table.id, order_number: 'M-PRUEBA', order_type: withRider ? 'delivery' : 'table', status: withRider ? 'ready' : accepted || paid ? (kitchenEnabled ? 'accepted' : 'ready') : 'pending', payment_status: paid ? 'paid' : 'pending', payment_method: 'cash', customer_name: 'Cliente prueba', whatsappConversationId: '77777777-7777-4777-8777-777777777777', total: 30, notes: 'Mesa 4 | Mesero: Ana Perez', created_at: new Date().toISOString(), payment_receipt_url: null, payment_receipt_reference: null, eta_adjustment_minutes: 0, order_items: [{ id: 'line', product_name: 'Hamburguesa clasica', quantity: 1, subtotal: 30, prep_minutes: 10, notes: '' }] }],
    deliveryAssignments: withRider ? [{ order_id: '66666666-6666-4666-8666-666666666666', restaurant_rider_id: null, delivery_name: 'Moto prueba', delivery_phone: '70000000', status: 'active', pickup_confirmation_code: '4821', pickup_code_verified_at: null, assigned_at: new Date().toISOString() }] : [],
  });
  const user = { id: profile.id, aud: 'authenticated', role: 'authenticated', email: 'prueba@example.test', user_metadata: {}, app_metadata: { provider: 'email' }, created_at: new Date().toISOString() };
  const token = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ sub: profile.id, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url') + '.test';
  await page.route('**/auth/v1/**', async (route) => {
    const body = route.request().url().includes('/token') ? { access_token: token, refresh_token: 'test-refresh', token_type: 'bearer', expires_in: 3600, user } : user;
    await route.fulfill({ json: body });
  });
  await page.routeWebSocket('**/realtime/**', overrides.realtime ?? ((socket) => socket.close()));
  await page.route('**/api/mobile/pos**', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
    if (route.request().url().includes('/table-service')) {
      if (route.request().method() === 'POST') { calls.push({ action: 'attend-table', ...route.request().postDataJSON() }); tableCallAttended = true; }
      return route.fulfill({ json: {
        calls: withTableCall && !tableCallAttended ? [{ id: '88888888-8888-4888-8888-888888888888', tableName: table.name, createdAt: new Date().toISOString() }] : [],
        reservations: withTableCall ? [{ id: '99999999-9999-4999-8999-999999999999', tableName: table.name, orderNumber: 'QR-ESPERA', total: 50, createdAt: new Date().toISOString() }] : [],
      } });
    }
    if (route.request().url().includes('/bank-qr')) {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        if (body.action === 'discard') { calls.push({ ...body, action: 'bank-discard' }); bankDiscarded = true; return route.fulfill({ json: { abandoned: true } }); }
        if(body.action==='verify'){calls.push({...body,action:'bank-verify'});}else{bankGenerated=true;calls.push({...body,action:'bank-generate'});}
      }
      return route.fulfill({ json: { available: true, status: bankGenerated ? 'pending' : 'not_created', amount: 30,
        orderNumber: 'M-ENVIADO', orderType: bankOrderType, tableId: bankOrderType === 'table' ? table.id : null,
        orderStatus: bankDiscarded ? 'cancelled' : 'pending', paymentStatus: bankDiscarded ? 'cancelled' : 'pending', checkoutHeld: true,
        image: bankGenerated ? 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=' : null } });
    }
    if (route.request().method() === 'POST') {
      const contentType = route.request().headers()['content-type'] || '';
      const form = contentType.includes('multipart/form-data')
        ? await new Request('http://test', { method: 'POST', headers: { 'content-type': contentType }, body: new Uint8Array(route.request().postDataBuffer() || []) }).formData()
        : null;
      const body = form ? JSON.parse(String(form.get('payload'))) : route.request().postDataJSON();
      if (form?.get('receipt')) body.receiptAttached = true;
      calls.push(body);
      if (body.action === 'sale' || body.action === 'table-order') bankOrderType = body.action === 'table-order' ? 'table' : body.orderType ?? 'pos';
      if (body.action === 'accept') accepted = true;
      if (body.action === 'charge') { accepted = true; paid = true; }
      if (body.action === 'open-waiter-shift') shiftActive = true;
      if (body.action === 'close-waiter-shift') shiftActive = false;
      return route.fulfill({ json: { id: '88888888-8888-4888-8888-888888888888', order_number: 'M-ENVIADO' } });
    }
    return route.fulfill({ json: route.request().url().includes('restaurantId=') ? snapshot() : { profile, restaurants: [restaurant] } });
  });
  await page.route('**/api/mobile/whatsapp**', async (route) => {
    const conversation = {
      id: '77777777-7777-4777-8777-777777777777',
      phone: '70000000',
      displayName: 'Cliente WhatsApp',
      state: 'handoff',
      lastMessageAt: new Date().toISOString(),
      lastMessage: { id: 'message-in', messageId: 'message-in', conversationId: '77777777-7777-4777-8777-777777777777', phone: '70000000', direction: 'inbound', type: 'text', text: 'Hola, quiero pedir.', timestamp: new Date().toISOString() },
      needsReply: true,
      tags: [],
      acquisitionSource: 'direct',
      acquisitionDetail: 'Directo / sin atribución de Meta',
      activeOrder: { id: '66666666-6666-4666-8666-666666666666', orderNumber: 'M-PRUEBA', status: 'pending', paymentStatus: 'pending', total: 30, origin: 'phone_whatsapp', createdAt: new Date().toISOString() },
    };
    if (route.request().method() === 'POST') {
      calls.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ json: {
      conversations: [conversation],
      selectedConversation: conversation,
      messages: [conversation.lastMessage],
      quickReplies: [{ id: 'reply-1', title: 'saludo', body: 'Hola, te ayudo con tu pedido.' }],
      whatsappConfigured: true,
    } });
  });
  await page.goto('/');
  await page.getByLabel('Correo electronico').fill('prueba@example.test');
  await page.getByLabel('Contrasena', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Iniciar sesion' }).click();
  await expect(page.getByText('Restaurante de prueba', { exact: true })).toBeVisible();
  return calls;
}

test('QR and cash calculations reject wrong tables and malformed amounts', () => {
  expect(tableFromQr('https://yopido.test/prueba/mesa/M4', 'prueba', [table]).id).toBe(table.id);
  expect(() => tableFromQr('https://yopido.test/otra/mesa/M4', 'prueba', [table])).toThrow();
  expect(() => tableFromQr('M5', 'prueba', [table])).toThrow();
  expect(parseAmount('12,50')).toBe(12.5);
  expect(() => parseAmount('12abc')).toThrow();
  expect(() => parseAmount('-1')).toThrow();
  expect(cashTotals(100, [
    { id: '1', type: 'opening', payment_method: 'cash', amount: 100, description: '', created_at: '' },
    { id: '2', type: 'sale', payment_method: 'cash', amount: 50, description: '', created_at: '' },
    { id: '3', type: 'sale', payment_method: 'qr', amount: 30, description: '', created_at: '' },
    { id: '4', type: 'expense', payment_method: 'cash', amount: 10, description: '', created_at: '' },
  ])).toEqual({ expected: 140, sales: 80, digital: 30 });
});
test('login fits mobile and tablet and shows the real brand', async ({ page }, info) => {
  for (const viewport of [{ width: 360, height: 740 }, { width: 1024, height: 768 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Iniciar sesion' })).toBeVisible();
    await expect(page.locator('img').first()).toHaveJSProperty('complete', true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await page.screenshot({ path: info.outputPath('login-' + viewport.width + '.png'), fullPage: true, animations: 'disabled' });
  }
});
test('waiter scans table code, places order and has no cash controls', async ({ page }, info) => {
  const calls = await setup(page, true);
  await expect(page.getByRole('tab', { name: 'Caja', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'WhatsApp', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Escanear mesa' }).click();
  await page.getByLabel('Codigo de mesa').fill('M4');
  await page.getByRole('button', { name: 'Buscar mesa' }).click();
  await expect(page.getByText('Mesa 4 · M4')).toBeVisible();
  await page.getByRole('button', { name: 'Agregar Hamburguesa clasica' }).click();
  await page.getByRole('button', { name: 'Agregar al pedido' }).click();
  await page.getByRole('button', { name: /Ver pedido/ }).click();
  await page.getByRole('button', { name: 'Datos del cliente (opcional)', exact: true }).click();
  await page.getByLabel('Nombre del cliente (opcional)').fill('Cliente');
  await page.screenshot({ path: info.outputPath('mesero-pedido.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Enviar pedido a caja' }).click();
  await expect(page.getByText('Pedido M-ENVIADO enviado.')).toBeVisible();
  expect(calls[0].action).toBe('table-order');
  expect(calls[0].tableCode).toBe('M4');
  expect(calls[0].items).toEqual([expect.objectContaining({ productId, quantity: 1 })]);
  await page.reload();
  await expect(page.getByText('Restaurante de prueba', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Iniciar sesion' })).toHaveCount(0);
});

test('cashier has the WhatsApp inbox with quick replies and API sends', async ({ page }) => {
  const calls = await setup(page);
  await page.getByRole('tab', { name: 'WhatsApp', exact: true }).click();
  await expect(page.getByText('WhatsApp clientes', { exact: true })).toBeVisible();
  await page.getByLabel('Abrir chat con Cliente WhatsApp').click();
  await expect(page.getByText('DIRECTO', { exact: true })).toBeVisible();
  await expect(page.getByText('PEDIDO VINCULADO', { exact: true })).toBeVisible();
  await page.getByLabel('Aprobar pedido de WhatsApp').click();
  expect(calls.find((call) => call.action === 'accept')).toMatchObject({ action: 'accept', orderId: '66666666-6666-4666-8666-666666666666' });
  await page.getByLabel('Usar respuesta rápida saludo').click();
  await expect(page.getByLabel('Escribe un mensaje de WhatsApp')).toHaveValue('Hola, te ayudo con tu pedido.');
  await page.getByLabel('Enviar mensaje de WhatsApp').click();
  expect(calls.find((call) => call.action === 'send')).toMatchObject({ action: 'send', restaurantId, conversationId: '77777777-7777-4777-8777-777777777777' });
  await page.getByLabel('Abrir pedido en POS').click();
  await expect(page.getByRole('button', { name: 'Chat', exact: true })).toBeVisible();
});

test('cashier opens the linked WhatsApp chat from an order', async ({ page }) => {
  await setup(page);
  await page.getByRole('tab', { name: /Pedidos/ }).click();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(page.getByLabel('Escribe un mensaje de WhatsApp')).toBeVisible();
});
test('waiter opens a shift before accessing table orders', async ({ page }) => {
  const calls = await setup(page, true, false);
  await expect(page.getByText('Turno cerrado')).toBeVisible();
  await page.getByRole('button', { name: 'Abrir turno' }).click();
  await expect(page.getByRole('button', { name: 'Escanear mesa' })).toBeVisible();
  expect(calls[0].action).toBe('open-waiter-shift');
});
test('cashier accepts an order and reviews close without auto-submission', async ({ page }, info) => {
  const calls = await setup(page);
  await page.getByRole('tab', { name: /Pedidos/ }).click();
  await page.getByRole('button', { name: 'Aceptar', exact: true }).click();
  await expect(page.getByText('M-PRUEBA actualizado.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'A cocina' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Abrir', exact: true }).click();
  await expect(page.getByText('Enviado a cocina. Cocina marcará el pedido como listo; caja confirma la entrega.')).toBeVisible();
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  expect(calls[0].action).toBe('accept');
  await page.getByRole('tab', { name: 'Caja', exact: true }).click();
  await page.screenshot({ path: info.outputPath('caja-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Cerrar caja', exact: true }).click();
  await page.getByLabel('Efectivo contado').fill('100');
  await page.getByRole('button', { name: 'Revisar monto' }).click();
  expect(calls.filter((c) => c.action === 'close-cash')).toHaveLength(0);
  await page.getByRole('button', { name: 'Confirmar cierre' }).click();
  await expect(page.getByText(/Caja cerrada. Diferencia/)).toBeVisible();
  expect(calls[1].action).toBe('close-cash');
});

test('cashier approval goes directly to ready when kitchen flow is disabled', async ({ page }) => {
  const calls = await setup(page, false, true, false);
  await page.getByRole('tab', { name: /Pedidos/ }).click();
  await page.getByRole('button', { name: 'Aceptar', exact: true }).click();
  await expect(page.getByText('Listo', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'A cocina' })).toHaveCount(0);
  expect(calls[0].action).toBe('accept');
});

test('cashier can reveal the rider pickup code from the simplified order card', async ({ page }) => {
  await setup(page, false, true, true, true);
  await page.getByRole('tab', { name: /Pedidos/ }).click();
  await expect(page.getByText('Moto prueba aceptó · Yendo al local', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ver código' }).click();
  await expect(page.getByText('Código de retiro', { exact: true })).toBeVisible();
  await expect(page.getByText('4821', { exact: true })).toBeVisible();
});

test('cashier sees the active table account and settles it as one visit', async ({ page }, info) => {
  const calls = await setup(page);
  await page.getByRole('button', { name: 'Mesa', exact: true }).click();
  await page.getByRole('button', { name: 'Escanear mesa' }).click();
  await page.getByLabel('Codigo de mesa').fill('M4');
  await page.getByRole('button', { name: 'Buscar mesa' }).click();
  await expect(page.getByText('Consumo activo de Mesa 4')).toBeVisible();
  await expect(page.getByText('1 comanda')).toBeVisible();
  await page.getByRole('button', { name: 'Cobrar cuenta completa' }).click();
  await page.screenshot({ path: info.outputPath('cobrar-mesa.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Pago exacto' }).click();
  await page.getByRole('button', { name: 'Cobrar todo y liberar mesa' }).click();
  await expect(page.getByText('Mesa 4 cobrada y liberada.')).toBeVisible();
  expect(calls[0]).toMatchObject({ action: 'settle-table', tableId: table.id, paymentMethod: 'cash' });
});
for (const width of [320, 360, 450]) test(`table service inbox fits ${width}px, acknowledges a call and never submits unpaid drafts`, async ({ page }) => {
  await page.setViewportSize({ width, height: 720 });
  const calls = await setup(page, true, true, true, false, true);
  await page.getByRole('button', { name: 'Llamadas y pagos de mesas' }).click();
  await expect(page.getByText('Mesa 4 solicita atención', { exact: true })).toBeVisible();
  await expect(page.getByText('Mesa 4 · QR-ESPERA', { exact: true })).toBeVisible();
  const button = page.getByRole('button', { name: 'Atendida · Mesa 4' });
  await button.scrollIntoViewIfNeeded(); const box = await button.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1); expect(box!.y + box!.height).toBeLessThanOrEqual(720);
  await button.click(); await expect(page.getByText('No hay llamadas pendientes para tu usuario.', { exact: true })).toBeVisible();
  expect(calls).toEqual([{ action: 'attend-table', restaurantId, callId: '88888888-8888-4888-8888-888888888888' }]);
});

test('cashier cancellation requires a reason and stays auditable', async ({ page }) => {
  const calls = await setup(page);
  await page.getByRole('tab', { name: /Pedidos/ }).click();
  await page.getByRole('button', { name: 'Ver pedido M-PRUEBA' }).click();
  const cancel = page.getByRole('button', { name: 'Anular comanda' });
  await expect(cancel).toBeDisabled();
  await page.getByLabel('Motivo de anulacion o correccion').fill('Producto comandado por error');
  await cancel.click();
  await expect(page.getByText('Pedido actualizado.')).toBeVisible();
  expect(calls[0]).toMatchObject({ action: 'cancel-order', reason: 'Producto comandado por error' });
});

test('tablet POS creates an unpaid bank QR sale without a photo or manual approval', async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const calls = await setup(page);
  await expect(page.getByRole('button', { name: 'Agregar Hamburguesa clasica' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  await page.screenshot({ path: info.outputPath('pos-tablet.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Agregar Hamburguesa clasica' }).click();
  await page.getByRole('button', { name: 'Agregar al pedido' }).click();
  await page.getByRole('button', { name: /Ver pedido/ }).click();
  await page.getByRole('radio', { name: 'QR', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Galeria', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Generar QR y esperar pago' }).click();
  await expect(page.getByText(/Pedido M-ENVIADO pendiente de pago/)).toBeVisible();
  await expect(page.getByLabel('QR bancario de uso único')).toBeVisible();
  expect(calls.filter(c => c.action === 'bank-generate')).toHaveLength(1);
  expect(calls[0].action).toBe('sale');
  expect(calls[0].paymentMethod).toBe('qr');
  expect(calls[0].receiptAttached).toBeUndefined();
  expect(calls.filter(c => c.action === 'charge')).toHaveLength(0);
});

test('waiter takes a table order with bank QR and shows it without accessing cashier or uploading proof', async ({ page }) => {
  const calls = await setup(page, true);
  await page.getByRole('button', { name: 'Escanear mesa' }).click();
  await page.getByLabel('Codigo de mesa').fill('M4');
  await page.getByRole('button', { name: 'Buscar mesa' }).click();
  await page.getByRole('button', { name: 'Agregar Hamburguesa clasica' }).click();
  await page.getByRole('button', { name: 'Agregar al pedido' }).click();
  await page.getByRole('button', { name: /Ver pedido/ }).click();
  await expect(page.getByRole('radio', { name: 'Tarjeta', exact: true })).toHaveCount(0);
  await page.getByRole('radio', { name: 'QR', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Galeria', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Generar QR y esperar pago' }).click();
  await expect(page.getByLabel('QR bancario de uso único')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mantener cuenta de mesa', exact: true })).toBeVisible();
  expect(calls[0]).toMatchObject({ action: 'table-order', tableCode: 'M4', paymentMethod: 'qr' });
  expect(calls[0].receiptAttached).toBeUndefined();
  expect(calls.filter(c => c.action === 'bank-generate')).toHaveLength(1);
});

for (const width of [320, 360, 450]) test(`bank QR controls fit ${width}px and recover the same request`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 740 });
  const calls = await setup(page);
  let generated = false, paid = false, generations = 0;
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  await page.route('**/api/mobile/pos/bank-qr**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
    if (route.request().method() === 'POST') { expect(route.request().postDataJSON().restaurantId).toBe(restaurantId); if(route.request().postDataJSON().action==='generate'){generated=true;generations++;} }
    return route.fulfill({ json: { available: true, status: paid ? 'paid' : generated ? 'pending' : 'not_created', orderStatus: paid ? 'accepted' : 'pending', paymentStatus: paid ? 'paid' : 'pending', checkoutHeld: false, amount: 30, image: generated && !paid ? image : null } });
  });
  await page.getByRole('tab', { name: /Pedidos/ }).click();
  await page.getByRole('button', { name: 'Ver pedido M-PRUEBA' }).click();
  await page.getByRole('radio', { name: 'QR', exact: true }).click();
  await page.getByRole('button', { name: 'Generar QR del pedido', exact: true }).click();
  await expect(page.getByLabel('QR bancario de uso único')).toBeVisible();
  const cancel = page.getByRole('button', { name: 'Anular QR', exact: true });
  await cancel.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
  const bounds = await cancel.boundingBox();expect(bounds).toBeTruthy();expect(bounds!.x).toBeGreaterThanOrEqual(0);expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
  await page.screenshot({ path: info.outputPath(`bank-qr-${width}.png`), animations: 'disabled' });
  // Closing and reopening the detail only reads the persisted bank request.
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await page.getByRole('button', { name: 'Ver pedido M-PRUEBA' }).click();
  await page.getByRole('radio', { name: 'QR', exact: true }).click();
  await expect(page.getByLabel('QR bancario de uso único')).toBeVisible();expect(generations).toBe(1);
  paid = true;
  await expect(page.getByText('Pago confirmado por el banco', { exact: true })).toBeVisible({ timeout: 20000 });
  await expect(page.getByLabel('QR bancario de uso único')).toHaveCount(0);
  expect(calls.filter(c => c.action === 'charge' || c.action === 'receipt')).toHaveLength(0);
});


test('QR payment stays received until the server activates the order and can resume after app reload', async ({ page }) => {
  await setup(page);
  let generated = false;
  let bankPaid = false;
  let activated = false;
  let generationCount = 0;
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  await page.route('**/api/mobile/pos/bank-qr**', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' } });
    if (route.request().method() === 'POST') { if(route.request().postDataJSON().action==='generate'){generated=true;generationCount++;} }
    return route.fulfill({ json: { available: true, status: bankPaid ? 'paid' : generated ? 'pending' : 'not_created', amount: 30,
      image: generated && !bankPaid ? image : null, orderNumber: 'POS-RECUPERAR', orderType: 'pos', orderStatus: activated ? 'accepted' : 'pending', paymentStatus: bankPaid ? 'paid' : 'pending', checkoutHeld: !activated } });
  });
  await page.getByRole('button', { name: 'Agregar Hamburguesa clasica' }).click();
  await page.getByRole('button', { name: 'Agregar al pedido' }).click();
  await page.getByRole('button', { name: /Ver pedido/ }).click();
  await page.getByRole('radio', { name: 'QR', exact: true }).click();
  await page.getByRole('button', { name: 'Generar QR y esperar pago' }).click();
  await expect(page.getByLabel('QR bancario de uso único')).toBeVisible();
  expect(generationCount).toBe(1);
  await page.reload();
  await expect(page.getByRole('button', { name: /Retomar cobro QR/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Revisar cobros sin finalizar/ }).click();
  await page.getByRole('button', { name: 'Revisar POS-RECUPERAR', exact: true }).click();
  await expect(page.getByLabel('QR bancario de uso único')).toBeVisible();
  expect(generationCount).toBe(1);
  bankPaid = true;
  await page.getByRole('button', { name: /Verificar pago|Comprobar mi pedido/, exact: false }).click();
  await expect(page.getByText('Pago recibido · Confirmando pedido', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Anular QR', exact: true })).toHaveCount(0);
  await expect(page.getByText('Pago confirmado por el banco', { exact: true })).toHaveCount(0);
  activated = true;
  await page.getByRole('button', { name: /Verificar pago|Comprobar mi pedido/, exact: false }).click();
  await expect(page.getByText('Pago confirmado por el banco', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Volver a caja', exact: true }).click();
  await expect(page.getByRole('button', { name: /Revisar cobros sin finalizar/ })).toHaveCount(0);
  expect(generationCount).toBe(1);
});


for (const width of [320, 390, 1024]) test(`waiter selects tables directly and confirms draft moves at ${width}px without sending an order`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  const second = { ...table, id: '99999999-9999-4999-8999-999999999999', name: 'Mesa 5', code: 'M5' };
  const calls = await setup(page, true, true, true, false, false, { tables: [table, second] });
  await page.getByRole('button', { name: 'Seleccionar Mesa 4', exact: true }).click();
  await expect(page.getByText('Mesa 4 · M4', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sumar uno de Hamburguesa clasica', exact: true }).click();
  await page.getByRole('button', { name: 'Sumar uno de Hamburguesa clasica', exact: true }).click();
  await expect(page.getByRole('button', { name: /Ver pedido \(2\)/ })).toBeVisible();
  await page.getByRole('button', { name: 'Seleccionar Mesa 5', exact: true }).click();
  await expect(page.getByText('Cambiar destino del pedido', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Seguir en Mesa 4', exact: true }).click();
  await expect(page.getByText('Mesa 4 · M4', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Seleccionar Mesa 5', exact: true }).click();
  await page.getByRole('button', { name: 'Mover a Mesa 5', exact: true }).click();
  await expect(page.getByText('Mesa 5 · M5', { exact: true })).toBeVisible();
  expect(calls).toHaveLength(0);
  await page.screenshot({ path: info.outputPath(`mesas-rapidas-${width}.png`), animations: 'disabled' });
  for (const name of ['Seleccionar Mesa 4', 'Seleccionar Mesa 5']) {
    const box = await page.getByRole('button', { name, exact: true }).boundingBox();
    expect(box).not.toBeNull();expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  }
  await page.reload();
  await expect(page.getByText('Mesa 5 · M5', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Ver pedido \(2\)/ })).toBeVisible();
  expect(calls).toHaveLength(0);
});

test('quick add merges a simple product and cash checkout accepts a decimal comma', async ({ page }, info) => {
  const calls = await setup(page);
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Sumar uno de Hamburguesa clasica', exact: true }).click();
  await page.getByRole('button', { name: /Ver pedido \(2\)/ }).click();
  await expect(page.getByLabel('Nombre del cliente (opcional)')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Foto', exact: true })).toHaveCount(0);
  await page.getByLabel('Efectivo recibido', { exact: true }).fill('100,50');
  await expect(page.getByText('Bs 40.50', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('efectivo-con-coma.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'Cobrar y enviar', exact: true }).click();
  await expect.poll(() => calls.find(call => call.action === 'sale')?.cashReceived).toBe(100.5);
  const sale = calls.find(call => call.action === 'sale');
  expect(sale?.items).toEqual([expect.objectContaining({ productId, quantity: 2 })]);
});

test('configured products start at the base price and variants can be selected or cleared', async ({ page }) => {
  await setup(page, false, true, true, false, false, { productPrice: 0.50, variants: [
    { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', product_id: productId, name: 'Agrandado', price_delta: 0.10 },
  ] });
  await expect(page.getByRole('button', { name: 'Sumar uno de Hamburguesa clasica', exact: true })).toHaveCount(0);
  const configure=page.getByRole('button', { name: 'Elegir opciones de Hamburguesa clasica', exact: true });
  await configure.click();
  await expect(page.getByRole('button', {name:'Sin variante · Bs 0.50',exact:true})).toBeVisible();
  await page.getByRole('button', { name: 'Agregar al pedido', exact: true }).click();
  await expect(page.getByRole('button', { name: /Ver pedido \(1\).*0.50/ })).toBeVisible();
  await configure.click();
  await page.getByRole('button', { name: /^Agrandado/ }).click();
  await expect(page.getByText('Bs 0.60',{exact:true})).toBeVisible();
  await page.getByRole('button', { name: 'Sin variante · Bs 0.50', exact: true }).click();
  await expect(page.getByText('Bs 0.50',{exact:true}).last()).toBeVisible();
  await page.getByRole('button', { name: /^Agrandado/ }).click();
  await page.getByRole('button', { name: /^Agrandado/ }).click();
  await page.getByRole('button', { name: 'Agregar al pedido', exact: true }).click();
  await expect(page.getByRole('button', { name: /Ver pedido \(2\).*1.00/ })).toBeVisible();
  await configure.click();
  await page.getByRole('button', { name: /^Agrandado/ }).click();
  await page.getByRole('button', { name: 'Agregar al pedido', exact: true }).click();
  await expect(page.getByRole('button', { name: /Ver pedido \(3\).*1.60/ })).toBeVisible();
});

test('catalog search ignores accents and can be cleared in one tap', async ({ page }) => {
  await setup(page, false, true, true, false, false, { productName: 'Café helado' });
  await page.getByLabel('Buscar producto', { exact: true }).fill('CAFE');
  await expect(page.getByRole('button', { name: 'Agregar Café helado', exact: true })).toBeVisible();
  await page.getByLabel('Buscar producto', { exact: true }).fill('sin coincidencias');
  await expect(page.getByText('No hay coincidencias.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Limpiar búsqueda', exact: true }).click();
  await expect(page.getByLabel('Buscar producto', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Agregar Café helado', exact: true })).toBeVisible();
});


test('cashier cannot silently move a counter basket into table service', async ({ page }) => {
  const calls = await setup(page);
  await page.getByRole('button', { name: 'Sumar uno de Hamburguesa clasica', exact: true }).click();
  await page.getByRole('button', { name: 'Mesa', exact: true }).click();
  await expect(page.getByText('Cambiar destino del pedido', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Seguir en mostrador', exact: true }).click();
  await expect(page.getByText('Mostrador · 1 producto', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mesa', exact: true }).click();
  await page.getByRole('button', { name: 'Mover a otra mesa', exact: true }).click();
  await page.getByRole('button', { name: 'Seleccionar Mesa 4', exact: true }).click();
  await expect(page.getByText('Mesa 4 · M4', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mesa', exact: true }).click();
  await expect(page.getByText('Cambiar destino del pedido', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Ver pedido \(1\)/ })).toBeVisible();
  expect(calls).toHaveLength(0);
});


async function openNewQr(page: Page) {
  await page.getByRole('button', { name: 'Sumar uno de Hamburguesa clasica', exact: true }).click();
  await page.getByRole('button', { name: /Ver pedido/ }).click();
  await page.getByRole('radio', { name: 'QR', exact: true }).click();
  await page.getByRole('button', { name: 'Generar QR y esperar pago', exact: true }).click();
  await expect(page.getByLabel('QR bancario de uso único')).toBeVisible();
}
test('closing an unpaid counter QR discards it through the bank and leaves no resume list', async ({ page }) => {
  const calls = await setup(page);
  await openNewQr(page);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await expect(page.getByText('Cobro descartado. El pedido no se envió a cocina.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Revisar cobros sin finalizar/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Retomar cobro/ })).toHaveCount(0);
  expect(calls.filter(call => call.action === 'bank-discard')).toHaveLength(1);
  expect(calls.filter(call => call.action === 'charge' || call.action === 'receipt')).toHaveLength(0);
});
test('table QR may stay open and its trash discards only after server confirmation', async ({ page }) => {
  const calls = await setup(page, true);
  await page.getByRole('button', { name: 'Seleccionar Mesa 4', exact: true }).click();
  await openNewQr(page);
  await page.getByRole('button', { name: 'Mantener cuenta de mesa', exact: true }).click();
  expect(calls.filter(call => call.action === 'bank-discard')).toHaveLength(0);
  await page.getByRole('button', { name: /Revisar cobros sin finalizar/ }).click();
  await expect(page.getByText('Mesa 4 · M-ENVIADO', { exact: true })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Descartar M-ENVIADO', exact: true }).click();
  await expect(page.getByText('No hay cobros sin finalizar.', { exact: true })).toBeVisible();
  expect(calls.filter(call => call.action === 'bank-discard')).toHaveLength(1);
});
test('a failed or uncertain bank discard keeps the QR available for review', async ({ page }) => {
  await setup(page);
  await openNewQr(page);
  await page.route('**/api/mobile/pos/bank-qr**', async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'discard') return route.fulfill({ status: 409, json: { error: 'bank-operation-busy' } });
    return route.fallback();
  });
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Descartar cobro sin pagar', exact: true }).click();
  await expect(page.getByText(/No se descartó el cobro\./)).toBeVisible();
  await expect(page.getByLabel('QR bancario de uso único')).toBeVisible();
  await page.getByRole('button', { name: 'Salir sin descartar y revisar después', exact: true }).click();
  await expect(page.getByRole('button', { name: /Revisar cobros sin finalizar/ })).toBeVisible();
});

test('cashier can review and discard a table reservation even if another device created it', async ({ page }) => {
  const calls = await setup(page, false, true, true, false, true);
  await page.getByRole('button', { name: 'Llamadas y pagos de mesas', exact: true }).click();
  await page.getByRole('button', { name: 'Revisar cobro QR-ESPERA', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Descartar cobro sin pagar', exact: true })).toBeVisible();
  expect(calls.filter(call => call.action === 'bank-generate')).toHaveLength(0);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Descartar cobro sin pagar', exact: true }).click();
  await expect(page.getByText('Cobro descartado. El pedido no se envió a cocina.', { exact: true })).toBeVisible();
  expect(calls.filter(call => call.action === 'bank-discard')).toHaveLength(1);
});

for (const required of [false,true]) test(`product options stay ${required?'required':'optional'} independently of variants`,async({page})=>{
  const groupId='cccccccc-cccc-4ccc-8ccc-cccccccccccc', optionId='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  await setup(page,false,true,true,false,false,{productPrice:.50,
    variants:[{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',product_id:productId,name:'Agrandado',price_delta:.10}],
    groups:[{id:groupId,product_id:productId,name:'Bebida',min_choices:0,max_choices:1,is_required:required}],
    options:[{id:optionId,product_id:productId,option_group_id:groupId,name:'Refresco',price_delta:.20}]});
  await page.getByRole('button',{name:'Elegir opciones de Hamburguesa clasica',exact:true}).click();
  if(required){
    await page.getByRole('button',{name:'Agregar al pedido',exact:true}).click();
    await expect(page.getByText('Revisa las opciones de Bebida.',{exact:true})).toBeVisible();
    await page.getByRole('checkbox',{name:/Refresco/}).click();
    await page.getByRole('button',{name:'Agregar al pedido',exact:true}).click();
    await expect(page.getByRole('button',{name:/Ver pedido \(1\).*0.70/})).toBeVisible();
  }else{
    await page.getByRole('checkbox',{name:/Refresco/}).click();
    await page.getByRole('checkbox',{name:/Refresco/}).click();
    await page.getByRole('button',{name:'Agregar al pedido',exact:true}).click();
    await expect(page.getByRole('button',{name:/Ver pedido \(1\).*0.50/})).toBeVisible();
  }
});

for(const viewport of [{width:320,height:568},{width:390,height:844},{width:844,height:390}]) test(`product modal keeps close and add controls reachable at ${viewport.width}x${viewport.height}`,async({page})=>{
  await page.setViewportSize(viewport.width>viewport.height?{width:390,height:844}:viewport);
  await setup(page,false,true,true,false,false,{variants:[{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',product_id:productId,name:'Agrandado',price_delta:.1}]});
  await page.getByRole('button',{name:'Elegir opciones de Hamburguesa clasica',exact:true}).click();
  await page.setViewportSize(viewport);
  const panel=page.getByTestId('pos-modal-panel').last(), close=page.getByRole('button',{name:'Cerrar',exact:true}).last(), add=page.getByRole('button',{name:'Agregar al pedido',exact:true});
  await expect(async()=>{for(const control of [panel,close,add]){
    const box=await control.boundingBox();expect(box).not.toBeNull();expect(box!.y).toBeGreaterThanOrEqual(11);expect(box!.x).toBeGreaterThanOrEqual(11);expect(box!.y+box!.height).toBeLessThanOrEqual(viewport.height-11);expect(box!.x+box!.width).toBeLessThanOrEqual(viewport.width-11);
  }}).toPass({timeout:5000});
  const body=page.getByTestId('pos-sheet-body').last();await body.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(close).toBeVisible();await expect(add).toBeVisible();await close.click();await expect(panel).toHaveCount(0);
});

for (const width of [320, 390, 1280]) test(`served table account shows authors, paid amount and outstanding balance at ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({width,height:844});
  const visitId='12121212-1212-4212-8212-121212121212';
  const make=(id:string,paid:boolean,origin:string,open=true)=>({id,table_id:table.id,table_visit_id:open?visitId:'old-visit',table_account_open:open,order_number:id,order_type:'table',order_origin:origin,status:'delivered',payment_status:paid?'paid':'pending',payment_method:paid?'qr':'cash',customer_name:'Cliente Julia',taken_by:'Mesero · Ana Perez',total:paid?30:20,notes:'Mesa 4 | Mesero: Ana Perez',created_at:new Date().toISOString(),order_items:[{id:'line-'+id,product_name:paid?'Jugo natural':'Hamburguesa clasica',quantity:1,subtotal:paid?30:20,notes:'Sin hielo'}]});
  const calls=await setup(page,false,true,true,false,false,{tables:[{...table,status:'occupied',activeVisitId:visitId}],orders:[make('M-MESERO',false,'pos_counter'),make('M-CLIENTE',true,'table_qr'),make('M-ANTIGUA',true,'table_qr',false)]});
  await page.getByRole('button',{name:'Mesa',exact:true}).click();
  await page.getByRole('button',{name:'Escanear mesa'}).click();
  await page.getByLabel('Codigo de mesa').fill('M4');
  await page.getByRole('button',{name:'Buscar mesa'}).click();
  await expect(page.getByText('2 comandas',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Ver cuenta de Mesa 4',exact:true}).click();
  await expect(page.getByText('Mesero · Ana Perez',{exact:true})).toBeVisible();
  await expect(page.getByText('Cliente por QR · Cliente Julia',{exact:true})).toBeVisible();
  await expect(page.getByText('M-ANTIGUA',{exact:true})).toHaveCount(0);
  await expect(page.getByTestId('pos-sheet-body').getByText(/Pendiente:.*20/)).toBeVisible();
  await expect(page.getByTestId('pos-sheet-body').getByText(/Pagado:.*30/)).toBeVisible();
  const close=page.getByRole('button',{name:'Cerrar',exact:true});
  const box=await close.boundingBox();expect(box!.y).toBeGreaterThanOrEqual(12);expect(box!.x+box!.width).toBeLessThanOrEqual(width);
  await page.screenshot({path:info.outputPath(`cuenta-mesa-${width}.png`),animations:'disabled'});
  await page.getByRole('button',{name:'Cobrar saldo y cerrar mesa',exact:true}).click();
  await page.getByRole('button',{name:'Pago exacto',exact:true}).click();
  await page.getByRole('button',{name:'Cobrar todo y liberar mesa',exact:true}).click();
  expect(calls.find(call=>call.action==='settle-table')).toMatchObject({visitId,cashReceived:20});
});

for(const width of [320,390,1024])test(`shared printer setup offers 58mm and Wi-Fi at ${width}px`,async({page},info)=>{
 await page.setViewportSize({width,height:844});await setup(page);
 await page.getByRole('button',{name:'Configurar impresora',exact:true}).click();
 await expect(page.getByText('Impresora de pedidos',{exact:true})).toBeVisible();
 await expect(page.getByText(/QR: imprime al confirmar el pago/)).toBeVisible();
 await expect(page.getByText('Wi-Fi / red local · Android e iOS',{exact:true})).toBeVisible();
 await page.getByLabel('IP de la impresora',{exact:true}).fill('192.168.1.44');
 await page.getByRole('button',{name:'Guardar impresora de red',exact:true}).click();
 await expect(page.getByRole('button',{name:'Papel 58 mm',exact:true})).toBeVisible();
 await expect(page.getByRole('switch',{name:'Impresion automatica'})).toBeChecked();
 const close=page.getByRole('button',{name:'Cerrar',exact:true});const box=await close.boundingBox();expect(box!.y).toBeGreaterThanOrEqual(12);expect(box!.x+box!.width).toBeLessThanOrEqual(width);
 await page.screenshot({path:info.outputPath(`impresora-${width}.png`),animations:'disabled'});
});


for (const openTable of [false, true]) test(`cash handoff ${openTable ? 'serves an open table without collecting' : 'blocks unpaid counter delivery'}`, async ({ page }) => {
  const id='66666666-6666-4666-8666-666666666666';
  const calls=await setup(page,false,true,true,false,false,{orders:[{
    id,order_number:'EFECTIVO-PRUEBA',order_type:openTable?'table':'pos',table_id:openTable?table.id:null,
    table_account_open:openTable,status:'ready',payment_method:'cash',payment_status:'pending',total:30,
    customer_name:'Cliente de prueba',created_at:new Date().toISOString(),order_items:[{id:'line',product_name:'Hamburguesa',quantity:1,subtotal:30,prep_minutes:10}]
  }]});
  await page.getByRole('tab',{name:/Pedidos/}).click();
  const dialogs:string[]=[];
  page.on('dialog',async dialog=>{dialogs.push(dialog.message());await dialog.accept();});
  await page.getByRole('button',{name:openTable?'Servir en mesa':'Entregado',exact:true}).click();
  await expect.poll(()=>dialogs.length).toBe(1);
  if(openTable){
    await expect.poll(()=>calls.find(call=>call.action==='status')?.next).toBe('delivered');
    expect(dialogs[0]).toContain('cuenta abierta');
    expect(calls.some(call=>call.action==='charge'||call.action==='settle-table')).toBe(false);
  } else {
    await expect(page.getByText('EFECTIVO PENDIENTE · Cobrar antes de entregar.')).toBeVisible();
    expect(dialogs[0]).toContain('antes de marcarlo entregado');
    expect(calls.some(call=>call.action==='status'||call.action==='charge')).toBe(false);
  }
});

test('WhatsApp realtime coalesces notifications and preserves the selected conversation and draft', async ({ page }) => {
  let notify: (() => void) | undefined;
  let privateChannel = false;
  await setup(page, false, true, true, false, false, {
    realtime: (socket) => {
      socket.onMessage((message) => {
        if (typeof message !== 'string') return;
        const [joinRef, ref, topic, event, payload] = JSON.parse(message);
        if (event === 'phx_join') {
          socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', {
            status: 'ok', response: { postgres_changes: payload.config?.postgres_changes ?? [] },
          }]));
          if (topic === 'realtime:whatsapp-crm:' + restaurantId) {
            privateChannel = payload.config.private === true;
            notify = () => socket.send(JSON.stringify([joinRef, null, topic, 'broadcast', { type: 'broadcast', event: 'changed', payload: { changed: true } }]));
          }
        } else if (event === 'heartbeat' || event === 'phx_leave') {
          socket.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status: 'ok', response: {} }]));
        }
      });
    },
  });
  const firstId = '77777777-7777-4777-8777-777777777777';
  const secondId = '88888888-8888-4888-8888-888888888888';
  const timestamp = new Date().toISOString();
  let secondText = 'Mensaje del segundo chat';
  let reads = 0;
  let activeReads = 0;
  let maxActiveReads = 0;
  let holdFirst: (() => void) | undefined;
  let holdNext = false;
  const makeConversation = (id: string, displayName: string, text: string) => ({
    id, displayName, phone: id === firstId ? '70000001' : '70000002', state: 'handoff',
    lastMessageAt: timestamp, needsReply: true, tags: [], acquisitionSource: 'direct',
    acquisitionDetail: 'Directo', lastMessage: { id: id + text, messageId: id + text, conversationId: id,
      direction: 'inbound', type: 'text', text, timestamp },
  });
  await page.route('**/api/mobile/whatsapp**', async (route) => {
    reads++;
    activeReads++;
    maxActiveReads = Math.max(maxActiveReads, activeReads);
    try {
      const id = new URL(route.request().url()).searchParams.get('conversation') ?? firstId;
      const conversations = [makeConversation(firstId, 'Cliente uno', 'Mensaje del primer chat'), makeConversation(secondId, 'Cliente dos', secondText)];
      const selected = conversations.find((conversation) => conversation.id === id)!;
      if (holdNext && id === firstId) {
        holdNext = false;
        await new Promise<void>((resolve) => { holdFirst = resolve; });
      }
      await route.fulfill({ json: { conversations, selectedConversation: selected, messages: [selected.lastMessage], quickReplies: [], whatsappConfigured: true } });
    } finally {
      activeReads--;
    }
  });
  await page.getByRole('tab', { name: 'WhatsApp', exact: true }).click();
  await expect(page.getByLabel('Abrir chat con Cliente dos')).toBeVisible();
  await expect.poll(() => privateChannel).toBe(true);
  await expect.poll(() => activeReads).toBe(0);

  holdNext = true;
  notify!();
  await expect.poll(() => Boolean(holdFirst)).toBe(true);
  await page.getByLabel('Abrir chat con Cliente dos').click();
  await expect(page.getByText('Cliente dos', { exact: true })).toBeVisible();
  await expect(page.getByText('Mensaje del primer chat', { exact: true })).toHaveCount(0);
  holdFirst!();
  await expect(page.getByText(secondText, { exact: true })).toBeVisible();
  await page.getByLabel('Escribe un mensaje de WhatsApp').fill('Borrador sin enviar');
  await expect.poll(() => activeReads).toBe(0);
  const readsBefore = reads;
  secondText = 'Respuesta nueva por realtime';
  notify!();
  notify!();
  notify!();
  await expect(page.getByText(secondText, { exact: true })).toBeVisible();
  await expect(page.getByLabel('Escribe un mensaje de WhatsApp')).toHaveValue('Borrador sin enviar');
  expect(reads - readsBefore).toBe(1);
  expect(maxActiveReads).toBe(1);
  const durations: number[] = [];
  for (let index = 0; index < 30; index++) {
    secondText = `Respuesta de prueba ${index + 1}`;
    const started = performance.now();
    notify!();
    await expect(page.getByText(secondText, { exact: true })).toBeVisible();
    durations.push(performance.now() - started);
    await expect.poll(() => activeReads).toBe(0);
  }
  durations.sort((a, b) => a - b);
  console.log('WhatsApp realtime local timing (ms)', {
    samples: durations.length,
    median: Math.round((durations[14] + durations[15]) / 2),
    p95: Math.round(durations[28]),
    max: Math.round(durations[29]),
  });
});
