/**
 * Cliente HTTP centralizado do Frontend Doce Luz.
 * Gerencia token de sessao Admin em localStorage ("doceluz_admin_token"),
 * injeta Authorization: Bearer <token> e realiza logout automatico em 401.
 * Sessao do cliente da Loja Online fica isolada em "doceluz_customer_token".
 */

import { prepareHighQualityUpload } from './image-upload.mjs';

export const TOKEN_STORAGE_KEY = 'doceluz_admin_token';
export const ADMIN_USER_STORAGE_KEY = 'doceluz_admin_user';
export const CUSTOMER_TOKEN_STORAGE_KEY = 'doceluz_customer_token';
export const CUSTOMER_PROFILE_STORAGE_KEY = 'doceluz_customer_profile';
export const STORE_CART_STORAGE_KEY = 'doceluz_store_cart';

const memoryFallbackStorage = new Map();
let unauthorizedCallback = null;

function getStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Fallback em memoria caso localStorage esteja bloqueado ou em ambiente Node de teste
  }
  return {
    getItem: (key) => (memoryFallbackStorage.has(key) ? memoryFallbackStorage.get(key) : null),
    setItem: (key, val) => memoryFallbackStorage.set(key, String(val)),
    removeItem: (key) => memoryFallbackStorage.delete(key),
  };
}

export class ApiError extends Error {
  constructor(message, status = 500, payload = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload;
  }
}

export function getToken() {
  return getStorage().getItem(TOKEN_STORAGE_KEY);
}

export function setToken(token) {
  if (!token) {
    getStorage().removeItem(TOKEN_STORAGE_KEY);
    return;
  }
  getStorage().setItem(TOKEN_STORAGE_KEY, token);
}

export function getStoredAdmin() {
  const raw = getStorage().getItem(ADMIN_USER_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setStoredAdmin(admin) {
  if (!admin) {
    getStorage().removeItem(ADMIN_USER_STORAGE_KEY);
    return;
  }
  getStorage().setItem(ADMIN_USER_STORAGE_KEY, JSON.stringify(admin));
}

export function clearSession() {
  const storage = getStorage();
  storage.removeItem(TOKEN_STORAGE_KEY);
  storage.removeItem(ADMIN_USER_STORAGE_KEY);
}

export function onUnauthorized(handler) {
  unauthorizedCallback = typeof handler === 'function' ? handler : null;
}

/* --- Sessao do Cliente da Loja Online (isolada da sessao Admin) --- */

export function getCustomerToken() {
  return getStorage().getItem(CUSTOMER_TOKEN_STORAGE_KEY);
}

export function setCustomerToken(token) {
  if (!token) {
    getStorage().removeItem(CUSTOMER_TOKEN_STORAGE_KEY);
    return;
  }
  getStorage().setItem(CUSTOMER_TOKEN_STORAGE_KEY, token);
}

export function getStoredCustomer() {
  const raw = getStorage().getItem(CUSTOMER_PROFILE_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function setStoredCustomer(customer) {
  if (!customer) {
    getStorage().removeItem(CUSTOMER_PROFILE_STORAGE_KEY);
    return;
  }
  getStorage().setItem(CUSTOMER_PROFILE_STORAGE_KEY, JSON.stringify(customer));
}

export function clearCustomerSession() {
  const storage = getStorage();
  storage.removeItem(CUSTOMER_TOKEN_STORAGE_KEY);
  storage.removeItem(CUSTOMER_PROFILE_STORAGE_KEY);
}

/**
 * Carrinho persistido localmente: { catalogSlug, items: { [productId]: qty } }.
 */
export function getStoredCart() {
  const raw = getStorage().getItem(STORE_CART_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.items && typeof parsed.items === 'object') {
      return parsed;
    }
  } catch {
    // Carrinho corrompido e descartado
  }
  return null;
}

export function setStoredCart(cart) {
  if (!cart || !cart.items || Object.keys(cart.items).length === 0) {
    getStorage().removeItem(STORE_CART_STORAGE_KEY);
    return;
  }
  getStorage().setItem(STORE_CART_STORAGE_KEY, JSON.stringify(cart));
}

function buildQueryString(params = {}) {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      searchParams.set(key, String(value).trim());
    }
  }
  const serialized = searchParams.toString();
  return serialized ? `?${serialized}` : '';
}

async function request(path, { method = 'GET', body, auth = true, customerAuth = false } = {}) {
  const headers = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (customerAuth) {
    const customerToken = getCustomerToken();
    if (customerToken) {
      headers.Authorization = `Bearer ${customerToken}`;
    }
  } else if (auth) {
    const token = getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const response = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  } else {
    const text = await response.text().catch(() => '');
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { message: text };
      }
    }
  }

  if (response.status === 401 && customerAuth) {
    clearCustomerSession();
  } else if (response.status === 401 && auth) {
    clearSession();
    if (unauthorizedCallback) {
      unauthorizedCallback(payload);
    }
  }

  if (!response.ok) {
    const detailedErrors = Array.isArray(payload?.errors) ? payload.errors.join(' ') : '';
    const message =
      payload?.error ||
      payload?.message ||
      detailedErrors ||
      `Falha na requisicao HTTP (${response.status})`;
    throw new ApiError(message, response.status, payload);
  }

  return payload;
}

/* --- Autenticacao --- */

export async function login({ email, password }) {
  const data = await request('/api/auth/login', {
    method: 'POST',
    body: { email, password },
    auth: false,
  });
  if (data?.token) {
    setToken(data.token);
  }
  if (data?.admin) {
    setStoredAdmin(data.admin);
  }
  return data;
}

export async function logout() {
  try {
    await request('/api/auth/logout', { method: 'POST', auth: true });
  } catch {
    // Limpa sessao local mesmo se o servidor ja tiver invalidado o token
  } finally {
    clearSession();
  }
  return { ok: true };
}

export async function getMe() {
  const data = await request('/api/auth/me', { method: 'GET', auth: true });
  if (data?.admin) {
    setStoredAdmin(data.admin);
  }
  return data;
}

/* --- Painel Executivo --- */

export async function getDashboard({ from, to } = {}) {
  const qs = buildQueryString({ from, to });
  return request(`/api/dashboard${qs}`, { method: 'GET', auth: true });
}

export async function getToday(date) {
  const qs = buildQueryString({ date });
  return request(`/api/today${qs}`, { method: 'GET', auth: true });
}

/* --- Controle Financeiro (Entradas, Saidas, Faturamento, Custos) --- */

export async function getFinancialEntries(filters = {}) {
  const qs = buildQueryString(filters);
  return request(`/api/financial-entries${qs}`, { method: 'GET', auth: true });
}

export async function createFinancialEntry(payload) {
  return request('/api/financial-entries', {
    method: 'POST',
    body: payload,
    auth: true,
  });
}

export async function updateFinancialEntry(id, payload) {
  return request(`/api/financial-entries/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
    auth: true,
  });
}

export async function deleteFinancialEntry(id) {
  return request(`/api/financial-entries/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    auth: true,
  });
}

/* --- Pedidos / Vendas Rapidas --- */

export async function getOrders(filters = {}) {
  const qs = buildQueryString(filters);
  return request(`/api/orders${qs}`, { method: 'GET', auth: true });
}

export async function createOrder(payload) {
  return request('/api/orders', {
    method: 'POST',
    body: payload,
    auth: true,
  });
}

export async function cancelOrder(id, payload = {}) {
  return request(`/api/orders/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    body: payload,
    auth: true,
  });
}

export async function getCustomerSummary(id) {
  return request(`/api/customers/${encodeURIComponent(id)}/summary`, {
    method: 'GET',
    auth: true,
  });
}

export async function getDreReport(params = {}) {
  return request(`/api/reports/dre${buildQueryString(params)}`, {
    method: 'GET',
    auth: true,
  });
}

export async function fetchFinancialCsv(params = {}) {
  const token = getToken();
  const headers = { Accept: 'text/csv' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api/reports/financial.csv${buildQueryString(params)}`, {
    method: 'GET',
    headers,
    credentials: 'same-origin',
  });
  if (!res.ok) {
    throw new Error(`Falha ao exportar CSV financeiro (HTTP ${res.status}).`);
  }
  return res.text();
}

/* --- Clientes --- */

export async function getCustomers(filters = {}) {
  const qs = buildQueryString(filters);
  return request(`/api/customers${qs}`, { method: 'GET', auth: true });
}

export async function createCustomer(payload) {
  return request('/api/customers', {
    method: 'POST',
    body: payload,
    auth: true,
  });
}

export async function updateCustomer(id, payload) {
  return request(`/api/customers/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
    auth: true,
  });
}

export async function deleteCustomer(id) {
  return request(`/api/customers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    auth: true,
  });
}

/* --- Produtos --- */

export async function getProducts(filters = {}) {
  const qs = buildQueryString(filters);
  return request(`/api/products${qs}`, { method: 'GET', auth: true });
}

export async function createProduct(payload) {
  return request('/api/products', {
    method: 'POST',
    body: payload,
    auth: true,
  });
}

export async function updateProduct(id, payload) {
  return request(`/api/products/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
    auth: true,
  });
}

export async function deleteProduct(id) {
  return request(`/api/products/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    auth: true,
  });
}

/* --- Catalogos (Admin) --- */

export async function getCatalogs() {
  return request('/api/catalogs', { method: 'GET', auth: true });
}

export async function getCatalog(id) {
  return request(`/api/catalogs/${encodeURIComponent(id)}`, { method: 'GET', auth: true });
}

export async function createCatalog(payload) {
  return request('/api/catalogs', {
    method: 'POST',
    body: payload,
    auth: true,
  });
}

export async function updateCatalog(id, payload) {
  return request(`/api/catalogs/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
    auth: true,
  });
}

export async function deleteCatalog(id) {
  return request(`/api/catalogs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    auth: true,
  });
}

/* --- Vitrine Publica de Catalogos (Sem Login) --- */

export async function getPublicCatalogs() {
  return request('/api/public/catalogs', { method: 'GET', auth: false });
}

export async function sendPublicContact(payload) {
  return request('/api/public/contact', { method: 'POST', body: payload, auth: false });
}

export async function getPublicCatalogBySlug(slug) {
  return request(`/api/public/catalogs/${encodeURIComponent(slug)}`, {
    method: 'GET',
    auth: false,
  });
}

/* --- Loja Online (Conta do Cliente, Pedidos e Pagamento Simulado) --- */

function persistCustomerAuth(data) {
  if (data?.token) {
    setCustomerToken(data.token);
  }
  if (data?.customer) {
    setStoredCustomer(data.customer);
  }
  return data;
}

export async function storeRegister(payload) {
  const data = await request('/api/store/auth/register', {
    method: 'POST',
    body: payload,
    auth: false,
  });
  return persistCustomerAuth(data);
}

export async function storeLogin({ email, password }) {
  const data = await request('/api/store/auth/login', {
    method: 'POST',
    body: { email, password },
    auth: false,
  });
  return persistCustomerAuth(data);
}

export function storeLogout() {
  clearCustomerSession();
  return { ok: true };
}

export async function storeMe() {
  const data = await request('/api/store/me', { method: 'GET', customerAuth: true });
  if (data?.customer) {
    setStoredCustomer(data.customer);
  }
  return data;
}

export async function getStoreConfig() {
  return request('/api/store/config', { method: 'GET', auth: false });
}

export async function getStoreOrders() {
  return request('/api/store/orders', { method: 'GET', customerAuth: true });
}

export async function getStoreOrder(id) {
  return request(`/api/store/orders/${encodeURIComponent(id)}`, {
    method: 'GET',
    customerAuth: true,
  });
}

export async function createStoreOrder(payload) {
  return request('/api/store/orders', {
    method: 'POST',
    body: payload,
    customerAuth: true,
  });
}

export async function getStoreOrderPix(id) {
  return request(`/api/store/orders/${encodeURIComponent(id)}/pix`, {
    method: 'GET',
    customerAuth: true,
  });
}

export async function getAdminPix({ amount, txid, description } = {}) {
  const qs = buildQueryString({ amount, txid: txid || undefined, description: description || undefined });
  return request(`/api/pix${qs}`, { method: 'GET', auth: true });
}

export async function payStoreOrder(id, payload) {
  return request(`/api/store/orders/${encodeURIComponent(id)}/pay`, {
    method: 'POST',
    body: payload,
    customerAuth: true,
  });
}

export async function storeForgotPassword(email) {
  return request('/api/store/auth/forgot-password', {
    method: 'POST',
    body: { email },
    auth: false,
  });
}

export async function adminForgotPassword(email) {
  return request('/api/auth/forgot-password', {
    method: 'POST',
    body: { email },
    auth: false,
  });
}

export async function adminResetPassword(token, password) {
  return request('/api/auth/reset-password', {
    method: 'POST',
    body: { token, password },
    auth: false,
  });
}

export async function getAdminPermissions() {
  return request('/api/admin/permissions', { method: 'GET', auth: true });
}

export async function storeResetPassword({ token, password }) {
  const data = await request('/api/store/auth/reset-password', {
    method: 'POST',
    body: { token, password },
    auth: false,
  });
  return persistCustomerAuth(data);
}

export async function storeExportData() {
  return request('/api/store/me/export', { method: 'GET', customerAuth: true });
}

export async function storeDeleteAccount({ password, confirm }) {
  const data = await request('/api/store/me', {
    method: 'DELETE',
    body: { password, confirm },
    customerAuth: true,
  });
  clearCustomerSession();
  return data;
}

/* --- Gestao de Pedidos da Loja Online (Admin) --- */

export async function getAdminStoreOrders(filters = {}) {
  const qs = buildQueryString(filters);
  return request(`/api/admin/store-orders${qs}`, { method: 'GET', auth: true });
}

export async function updateAdminStoreOrderStatus(id, { status, note }) {
  return request(`/api/admin/store-orders/${encodeURIComponent(id)}/status`, {
    method: 'PUT',
    body: { status, note },
    auth: true,
  });
}

export async function cancelAdminStoreOrder(id, reason) {
  return request(`/api/admin/store-orders/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    body: { reason },
    auth: true,
  });
}

export async function confirmStoreOrderPayment(id, payload) {
  return request(`/api/admin/store-orders/${encodeURIComponent(id)}/confirm-payment`, {
    method: 'POST',
    body: payload,
    auth: true,
  });
}

/* --- Upload de Imagens e Exportacao do Catalogo (Somente Admin) --- */

export async function uploadProductImage(originalFile) {
  let file = originalFile;
  let upload = null;
  try {
    const prepared = await prepareHighQualityUpload(originalFile);
    file = prepared.file;
    upload = {
      width: prepared.width,
      height: prepared.height,
      wasOptimized: prepared.wasOptimized,
      lowResWarning: prepared.lowResWarning,
    };
  } catch (error) {
    console.warn('[WARN] Falha ao otimizar imagem; enviando original.', error);
  }
  const token = getToken();
  const headers = {
    Accept: 'application/json',
    'Content-Type': file?.type || 'application/octet-stream',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch('/api/uploads/images', {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: file,
  });
  const payload = await response.json().catch(() => null);
  if (response.status === 401) {
    clearSession();
    if (unauthorizedCallback) unauthorizedCallback(payload);
  }
  if (!response.ok) {
    const detailed = Array.isArray(payload?.errors) ? payload.errors.join(' ') : '';
    throw new ApiError(payload?.error || detailed || `Falha ao enviar imagem (${response.status})`, response.status, payload);
  }
  if (upload && payload && typeof payload === 'object' && !Array.isArray(payload)) {
    return { ...payload, upload };
  }
  return payload;
}

export async function fetchCatalogExport({ catalogId = null, format = 'html' } = {}) {
  const token = getToken();
  const basePath = catalogId
    ? `/api/catalogs/${encodeURIComponent(catalogId)}/export`
    : '/api/catalogs/export';
  const url = `${basePath}?format=${encodeURIComponent(format)}`;
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(url, {
    method: 'GET',
    headers,
    credentials: 'same-origin',
  });
  if (response.status === 401) {
    clearSession();
    if (unauthorizedCallback) unauthorizedCallback(null);
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(payload?.error || `Falha ao exportar catalogo (${response.status})`, response.status, payload);
  }
  if (format === 'json') {
    return response.json();
  }
  return response.text();
}

/* --- Estoque Dinamico e Central WhatsApp (Admin) --- */

export async function getStockOverview(filters = {}) {
  const qs = buildQueryString(filters);
  return request(`/api/stock/overview${qs}`, { method: 'GET', auth: true });
}

export async function getStockMovements(filters = {}) {
  const qs = buildQueryString(filters);
  return request(`/api/stock/movements${qs}`, { method: 'GET', auth: true });
}

export async function createStockMovement(payload) {
  return request('/api/stock/movements', { method: 'POST', body: payload, auth: true });
}

export async function getWhatsAppConfig() {
  return request('/api/whatsapp/config', { method: 'GET', auth: true });
}

export async function getWhatsAppStatus() {
  return request('/api/whatsapp/status', { method: 'GET', auth: true });
}

export async function getWhatsAppQrCode() {
  return request('/api/whatsapp/qrcode', { method: 'GET', auth: true });
}

export async function getWhatsAppSellers() {
  return request('/api/whatsapp/sellers', { method: 'GET', auth: true });
}

export async function createWhatsAppSeller(payload) {
  return request('/api/whatsapp/sellers', { method: 'POST', body: payload, auth: true });
}

export async function updateWhatsAppSeller(id, payload) {
  return request(`/api/whatsapp/sellers/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
    auth: true,
  });
}

export async function deleteWhatsAppSeller(id) {
  return request(`/api/whatsapp/sellers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    auth: true,
  });
}

export async function getWhatsAppMessages(filters = {}) {
  const qs = buildQueryString(filters);
  return request(`/api/whatsapp/messages${qs}`, { method: 'GET', auth: true });
}

export async function simulateWhatsAppMessage(payload) {
  return request('/api/whatsapp/simulate', { method: 'POST', body: payload, auth: true });
}

/* --- Administradores (Admin) --- */

export async function getAdminUsers() {
  return request('/api/admin-users', { method: 'GET', auth: true });
}

export async function createAdminUser(payload) {
  return request('/api/admin-users', { method: 'POST', body: payload, auth: true });
}

export async function updateAdminUser(id, payload) {
  return request(`/api/admin-users/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: payload,
    auth: true,
  });
}

export async function deleteAdminUser(id) {
  return request(`/api/admin-users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    auth: true,
  });
}

/* --- Notificacoes (Admin) --- */

export async function getNotifications(filters = {}) {
  const qs = buildQueryString(filters);
  return request(`/api/notifications${qs}`, { method: 'GET', auth: true });
}

export const api = {
  TOKEN_STORAGE_KEY,
  getToken,
  setToken,
  getStoredAdmin,
  setStoredAdmin,
  clearSession,
  onUnauthorized,
  login,
  logout,
  getMe,
  getDashboard,
  getToday,
  getFinancialEntries,
  createFinancialEntry,
  updateFinancialEntry,
  deleteFinancialEntry,
  getOrders,
  createOrder,
  cancelOrder,
  getCustomerSummary,
  getDreReport,
  fetchFinancialCsv,
  getCustomers,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  getProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  getCatalogs,
  getCatalog,
  createCatalog,
  updateCatalog,
  deleteCatalog,
  getPublicCatalogs,
  sendPublicContact,
  getPublicCatalogBySlug,
  getCustomerToken,
  getStoredCustomer,
  clearCustomerSession,
  storeRegister,
  storeLogin,
  storeLogout,
  storeMe,
  getStoreConfig,
  getStoreOrders,
  getStoreOrder,
  createStoreOrder,
  payStoreOrder,
  getStoreOrderPix,
  getAdminPix,
  storeForgotPassword,
  adminForgotPassword,
  adminResetPassword,
  getAdminPermissions,
  storeResetPassword,
  storeExportData,
  storeDeleteAccount,
  getAdminStoreOrders,
  updateAdminStoreOrderStatus,
  cancelAdminStoreOrder,
  confirmStoreOrderPayment,
  uploadProductImage,
  fetchCatalogExport,
  getStockOverview,
  getStockMovements,
  createStockMovement,
  getWhatsAppConfig,
  getWhatsAppStatus,
  getWhatsAppQrCode,
  getWhatsAppSellers,
  createWhatsAppSeller,
  updateWhatsAppSeller,
  deleteWhatsAppSeller,
  getWhatsAppMessages,
  simulateWhatsAppMessage,
  getAdminUsers,
  createAdminUser,
  updateAdminUser,
  deleteAdminUser,
  getNotifications,
};
