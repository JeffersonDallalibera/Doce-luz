/**
 * Controle de acesso administrativo por perfil (RBAC) do Doce Luz.
 *
 * Perfis (CHECK em admin_users.role, migration 001):
 *  - ADMIN    : acesso total, inclusive gestao da equipe e permissoes.
 *  - MANAGER  : gerente; opera tudo exceto a gestao da equipe.
 *  - OPERATOR : operador do dia a dia (vendas, pedidos, estoque, clientes); sem financeiro,
 *               sem cadastro de produtos/catalogos e sem configuracoes.
 *
 * Regra fail-closed: rota administrativa sem regra explicita exige perfil ADMIN.
 */

export const ADMIN_ROLES = Object.freeze(['ADMIN', 'MANAGER', 'OPERATOR']);

export const ROLE_LABELS = Object.freeze({
  ADMIN: 'Administrador',
  MANAGER: 'Gerente',
  OPERATOR: 'Operador',
});

/** Aliases aceitos na entrada (compatibilidade com telas antigas em portugues). */
const ROLE_ALIASES = Object.freeze({
  ADMINISTRADOR: 'ADMIN',
  GERENTE: 'MANAGER',
  OPERADOR: 'OPERATOR',
});

export function normalizeAdminRole(value) {
  const raw = typeof value === 'string' ? value.trim().toUpperCase() : '';
  const role = ROLE_ALIASES[raw] || raw;
  return ADMIN_ROLES.includes(role) ? role : null;
}

const ALL = ['ADMIN', 'MANAGER', 'OPERATOR'];
const MANAGEMENT = ['ADMIN', 'MANAGER'];
const ADMIN_ONLY = ['ADMIN'];

/** Permissao -> perfis autorizados, com descricao para a tela de administracao. */
export const PERMISSIONS = Object.freeze({
  'today.view': { roles: ALL, label: 'Tela Hoje (pendencias do dia; valores financeiros so para gestao)' },
  'dashboard.view': { roles: MANAGEMENT, label: 'Painel executivo e indicadores' },
  'financial.manage': { roles: MANAGEMENT, label: 'Lancamentos financeiros (entradas, saidas, custos)' },
  'sales.manage': { roles: ALL, label: 'Registrar e consultar vendas' },
  'customers.view': { roles: ALL, label: 'Consultar e cadastrar clientes' },
  'customers.delete': { roles: MANAGEMENT, label: 'Excluir clientes' },
  'products.view': { roles: ALL, label: 'Consultar produtos' },
  'products.manage': { roles: MANAGEMENT, label: 'Cadastrar, editar e excluir produtos e imagens' },
  'catalogs.view': { roles: ALL, label: 'Consultar e exportar catalogos' },
  'catalogs.manage': { roles: MANAGEMENT, label: 'Criar, editar, ativar e excluir catalogos' },
  'stock.view': { roles: ALL, label: 'Consultar estoque' },
  'stock.move': { roles: ALL, label: 'Registrar movimentacoes de estoque' },
  'store_orders.view': { roles: ALL, label: 'Consultar pedidos da loja online' },
  'store_orders.update': { roles: ALL, label: 'Atualizar status de pedidos da loja' },
  'store_orders.cancel': { roles: MANAGEMENT, label: 'Cancelar pedidos da loja' },
  'notifications.view': { roles: MANAGEMENT, label: 'Consultar fila de e-mails' },
  'whatsapp.manage': { roles: MANAGEMENT, label: 'Central WhatsApp (vendedores, historico, simulador)' },
  'users.manage': { roles: ADMIN_ONLY, label: 'Gerenciar equipe, perfis e acessos' },
});

/** View do painel (hash) -> permissao necessaria para exibir no menu. */
export const VIEW_PERMISSIONS = Object.freeze({
  hoje: 'today.view',
  painel: 'dashboard.view',
  financeiro: 'financial.manage',
  produtos: 'products.view',
  clientes: 'customers.view',
  catalogos: 'catalogs.view',
  'pedidos-online': 'store_orders.view',
  estoque: 'stock.view',
  whatsapp: 'whatsapp.manage',
  usuarios: 'users.manage',
});

/**
 * Regras por rota administrativa. Primeira regra que casar vence.
 * method '*' casa qualquer metodo. Rotas publicas, da loja e webhooks nao passam por aqui.
 */
const ROUTE_RULES = [
  { method: 'GET', pattern: /^\/api\/auth\/me$/, permission: null },
  { method: 'GET', pattern: /^\/api\/admin\/permissions$/, permission: null },
  { method: 'GET', pattern: /^\/api\/today$/, permission: 'today.view' },
  { method: 'GET', pattern: /^\/api\/dashboard$/, permission: 'dashboard.view' },
  { method: 'GET', pattern: /^\/api\/reports\//, permission: 'dashboard.view' },
  { method: '*', pattern: /^\/api\/financial-entries(\/|$)/, permission: 'financial.manage' },
  { method: 'POST', pattern: /^\/api\/orders\/[^/]+\/cancel$/, permission: 'financial.manage' },
  { method: '*', pattern: /^\/api\/orders$/, permission: 'sales.manage' },
  { method: 'GET', pattern: /^\/api\/pix$/, permission: 'sales.manage' },
  { method: 'DELETE', pattern: /^\/api\/customers\/[^/]+$/, permission: 'customers.delete' },
  { method: '*', pattern: /^\/api\/customers(\/|$)/, permission: 'customers.view' },
  { method: 'GET', pattern: /^\/api\/products(\/|$)/, permission: 'products.view' },
  { method: '*', pattern: /^\/api\/products(\/|$)/, permission: 'products.manage' },
  { method: 'POST', pattern: /^\/api\/uploads\/images$/, permission: 'products.manage' },
  { method: 'GET', pattern: /^\/api\/catalogs(\/|$)/, permission: 'catalogs.view' },
  { method: '*', pattern: /^\/api\/catalogs(\/|$)/, permission: 'catalogs.manage' },
  { method: 'GET', pattern: /^\/api\/stock\//, permission: 'stock.view' },
  { method: 'POST', pattern: /^\/api\/stock\/movements$/, permission: 'stock.move' },
  { method: 'GET', pattern: /^\/api\/admin\/store-orders$/, permission: 'store_orders.view' },
  { method: 'PUT', pattern: /^\/api\/admin\/store-orders\/[^/]+\/status$/, permission: 'store_orders.update' },
  { method: 'POST', pattern: /^\/api\/admin\/store-orders\/[^/]+\/cancel$/, permission: 'store_orders.cancel' },
  { method: 'GET', pattern: /^\/api\/notifications$/, permission: 'notifications.view' },
  { method: '*', pattern: /^\/api\/whatsapp\//, permission: 'whatsapp.manage' },
  { method: '*', pattern: /^\/api\/admin-users(\/|$)/, permission: 'users.manage' },
];

export function roleHasPermission(role, permission) {
  if (permission === null) return true;
  const def = PERMISSIONS[permission];
  return Boolean(def && def.roles.includes(role));
}

/**
 * Resolve a permissao exigida por metodo + caminho.
 * @returns {string|null|undefined} permissao, null (qualquer perfil) ou undefined (sem regra -> ADMIN).
 */
export function resolveRoutePermission(method, pathname) {
  const m = String(method || '').toUpperCase();
  for (const rule of ROUTE_RULES) {
    if ((rule.method === '*' || rule.method === m) && rule.pattern.test(pathname)) {
      return rule.permission;
    }
  }
  return undefined;
}

export function canAccessRoute(role, method, pathname) {
  const permission = resolveRoutePermission(method, pathname);
  if (permission === undefined) return role === 'ADMIN';
  return roleHasPermission(role, permission);
}

export function listRolePermissions(role) {
  return Object.keys(PERMISSIONS).filter((p) => roleHasPermission(role, p));
}

export function listRoleViews(role) {
  return Object.entries(VIEW_PERMISSIONS)
    .filter(([, permission]) => roleHasPermission(role, permission))
    .map(([view]) => view);
}

/** Matriz completa para a tela de administracao (somente leitura). */
export function buildPermissionMatrix() {
  return {
    roles: ADMIN_ROLES.map((role) => ({ role, label: ROLE_LABELS[role] })),
    permissions: Object.entries(PERMISSIONS).map(([key, def]) => ({
      key,
      label: def.label,
      roles: [...def.roles],
    })),
  };
}
