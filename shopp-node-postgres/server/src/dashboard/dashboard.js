'use strict';

const byId = id => document.getElementById(id);
const write = (id, value) => { byId(id).textContent = value ?? '—'; };
const number = new Intl.NumberFormat('es-ES');
const timestamp = new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'medium' });
const dayFormat = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const login = byId('login');
const loginFields = byId('login-fields');
const resetPanel = byId('password-reset');
const requestResetForm = byId('request-reset');
const confirmResetForm = byId('confirm-reset');
const resetEmail = byId('reset-email');
const backToShopp = byId('back-to-shopp');
if (['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) {
  const shopp = new URL(window.location.origin);
  shopp.port = '8081';
  shopp.searchParams.set('shoppScreen', 'settings');
  backToShopp.href = shopp.href;
  backToShopp.hidden = false;
}
const refreshButton = byId('refresh');
const signOutButton = byId('sign-out');
let token = null;
let signedInUserId = null;
let refreshing = false;
const usersPath = '/api/v1/admin/users';
const userPanel = byId('user-management');
const userPicker = byId('user-picker');
const userFields = byId('user-fields');
const userSearch = byId('user-search');
const userSelect = byId('user-select');
const reloadUsers = byId('reload-users');
const userRole = byId('user-role');
const userRoleLabels = new Map(Array.from(userRole.options, option => [option.value, option.textContent]));
const toggleUserStatus = byId('toggle-user-status');
const editUser = byId('edit-user');
const deleteUserButton = byId('delete-user');
const deleteUserHelp = byId('delete-user-help');
const deleteUserDialog = byId('confirm-delete-user');
let pendingUserDeletion = null;
const permissionsField = byId('user-permissions');
const permissions = [
  ['scanner', 'Escáner'], ['stores', 'Tiendas'], ['chat', 'Chat'], ['parking', 'Aparcamiento'],
  ['englishTutor', 'Tutor de inglés'], ['library', 'Biblioteca'], ['musicPlaylist', 'Música'],
  ['classicalMusic', 'Música clásica'], ['tutorials', 'Tutoriales'], ['news', 'Noticias'],
  ['shoppLive', 'Shopp en directo'], ['p2pPlaylistExchange', 'Intercambio P2P'],
  ['fireAlarm', 'Alarma de incendios'], ['investments', 'Inversiones'],
];
const permissionInputs = new Map();
let users = [];

function feedback(id, message) {
  const item = byId(id);
  item.textContent = message;
  item.hidden = !message;
}

async function request(path, { method = 'GET', authorization, body } = {}) {
  const headers = new Headers({ Accept: 'application/json' });
  if (authorization) headers.set('Authorization', 'Bearer ' + authorization);
  if (body) headers.set('Content-Type', 'application/json');
  let response;
  try {
    response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error('No se pudo conectar con el servidor.');
  }
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload === null) {
    const error = new Error(payload?.error?.message || 'No se pudo consultar el servidor.');
    error.status = response.status;
    error.code = payload?.error?.code;
    throw error;
  }
  return payload;
}

function uptimeText(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  if (days) return days + ' d ' + hours + ' h';
  if (hours) return hours + ' h ' + minutes + ' min';
  return minutes ? minutes + ' min' : seconds + ' s';
}

function showStatus(stale) {
  for (const [id, label] of [['api-status', 'Disponible'], ['db-status', 'Conectado']]) {
    const badge = byId(id);
    badge.textContent = stale ? 'Sin actualizar' : label;
    badge.dataset.state = stale ? 'stale' : 'online';
  }
}

function renderActivity(activity) {
  const maximum = Math.max(1, ...activity.map(item => item.lists));
  const rows = activity.map(item => {
    const row = document.createElement('li');
    const day = document.createElement('time');
    day.dateTime = item.day;
    day.textContent = dayFormat.format(new Date(item.day + 'T00:00:00Z'));
    const bar = document.createElement('progress');
    bar.value = item.lists;
    bar.max = maximum;
    bar.setAttribute('aria-hidden', 'true');
    const count = document.createElement('span');
    count.className = 'activity-count';
    count.textContent = number.format(item.lists);
    row.append(day, bar, count);
    return row;
  });
  byId('activity').replaceChildren(...rows);
}

function render(snapshot) {
  const { api, database, counts, sampledAt, activity } = snapshot;
  write('updated-at', 'Actualizado el ' + timestamp.format(new Date(sampledAt)));
  write('node-version', api.nodeVersion);
  write('uptime', uptimeText(api.uptimeSeconds));
  write('memory', number.format(Math.round(api.rssBytes / 1048576)) + ' MiB');
  write('db-version', database.version);
  write('db-ping', number.format(database.pingMs) + ' ms');
  write('db-pool', database.openConnections + ' · ' + database.idleConnections + ' libres · ' + database.waitingRequests + ' en espera');
  write('migration-count', number.format(database.migrations));
  write('latest-migration', database.latestMigration);
  for (const name of ['users', 'sessions', 'lists', 'rooms', 'messages']) write(name, number.format(counts[name]));
  write('playlists', number.format(counts.music + counts.classical));
  write('playlist-detail', number.format(counts.music) + ' de Música · ' + number.format(counts.classical) + ' de Clásica');
  write('pending-stores', number.format(counts.pendingStores));
  write('pending-products', number.format(counts.pendingProducts));
  renderActivity(activity);
  showStatus(false);
  feedback('dashboard-feedback', '');
}

function showLogin(message = '') {
  byId('traffic-rows').replaceChildren();
  write('traffic-status','');
  byId('traffic').open=false;
  byId('dashboard').hidden = true;
  signOutButton.hidden = true;
  byId('sign-in').hidden = false;
  feedback('login-feedback', message);
  byId('email').focus();
}

async function closeSession(message) {
  const current = token;
  token = null;
  signedInUserId = null;
  pendingUserDeletion = null;
  if (deleteUserDialog.open) deleteUserDialog.close();
  clearProductReviews();
  clearStoreRequests();
  users = [];
  userSearch.value = '';
  userSelect.replaceChildren();
  editUser.hidden = true;
  userPanel.hidden = true;
  setUsersBusy(false);
  feedback('users-feedback', '');
  showLogin(message);
  if (current) await request('/api/v1/auth/logout', { method: 'POST', authorization: current }).catch(() => {});
}

async function refresh() {
  if (!token || refreshing) return;
  const authorization = token;
  refreshing = true;
  refreshButton.disabled = true;
  try {
    const snapshot = await request('/api/v1/admin/dashboard', { authorization });
    if (authorization === token) { render(snapshot); void refreshTraffic(); }
  } catch (error) {
    if (authorization !== token) return;
    if (error.status === 401 || ['forbidden', 'account_blocked'].includes(error.code)) {
      void closeSession(error.message);
      return;
    }
    showStatus(true);
    feedback('dashboard-feedback', 'No se pudieron actualizar las métricas. ' + error.message);
  } finally {
    refreshing = false;
    refreshButton.disabled = false;
  }
}

login.addEventListener('submit', async event => {
  event.preventDefault();
  if (loginFields.disabled) return;

  const body = { email: byId('email').value.trim(), password: byId('password').value };
  byId('password').value = '';
  loginFields.disabled = true;
  write('login-button', 'Entrando…');
  feedback('login-feedback', '');
  let authorization;
  try {
    const result = await request('/api/v1/auth/login', { method: 'POST', body });
    authorization = result.token;
    if (result.user?.role !== 'admin') throw new Error('El panel requiere una cuenta de administrador.');
    token = authorization;
    signedInUserId = result.user.id;
    byId('sign-in').hidden = true;
    byId('dashboard').hidden = false;
    signOutButton.hidden = false;
    refreshButton.focus();
    void refresh();
  } catch (error) {
    if (authorization) void request('/api/v1/auth/logout', { method: 'POST', authorization }).catch(() => {});
    feedback('login-feedback', error.message || 'No se pudo iniciar sesión.');
  } finally {
    loginFields.disabled = false;
    write('login-button', 'Entrar');
  }
});

refreshButton.addEventListener('click', refresh);

for (const [key, title] of permissions) {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  label.append(input, title);
  byId('permission-options').append(label);
  permissionInputs.set(key, input);
}

function permissionEnabled(user, key) {
  return (user.permissions?.[key] ?? (key === 'chat' || key === 'classicalMusic')) === true;
}

function selectedUser() {
  return users.find(user => user.id === userSelect.value);
}

function canDeleteUser(user) {
  return user && user.id !== signedInUserId && user.role !== 'admin' &&
    (user.status === 'blocked' || user.emailVerified === false);
}

function renderUserEditor() {
  const user = selectedUser();
  editUser.hidden = !user;
  if (!user) return;

  write('user-email', user.email);
  const ownAccount = user.id === signedInUserId;
  const blocked = user.status === 'blocked';
  const accountStatus = blocked ? 'Cuenta bloqueada' : 'Cuenta activa';
  const emailStatus = user.emailVerified ? 'correo verificado' : 'correo pendiente de verificar';
  write('user-status', accountStatus + ' · ' + emailStatus + (ownAccount ? ' · Tu cuenta' : ''));
  userRole.value = user.role;
  userRole.disabled = ownAccount;
  byId('save-role').disabled = ownAccount;
  toggleUserStatus.disabled = ownAccount;
  toggleUserStatus.textContent = blocked ? 'Desbloquear cuenta' : 'Bloquear cuenta';
  deleteUserButton.disabled = !canDeleteUser(user);
  deleteUserHelp.hidden = !deleteUserButton.disabled;
  deleteUserHelp.textContent = user.role === 'admin'
    ? 'Las cuentas de administrador están protegidas.'
    : 'Para eliminar una cuenta con correo verificado, bloquéala primero.';
  permissionsField.hidden = user.role === 'admin';
  for (const [key, input] of permissionInputs) {
    input.checked = permissionEnabled(user, key);
  }
}

function renderUserPicker(preferredId = userSelect.value) {
  const query = userSearch.value.trim().toLocaleLowerCase('es');
  const matches = users.filter(user =>
    [user.email, user.name, user.alias].some(value => value?.toLocaleLowerCase('es').includes(query))
  );
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = matches.length ? 'Selecciona una cuenta' : 'No hay cuentas que coincidan';
  const options = matches.map(user => {
    const option = document.createElement('option');
    option.value = user.id;
    const role = userRoleLabels.get(user.role) ?? user.role;
    option.textContent = [user.email, role, user.name].filter(Boolean).join(' · ');
    return option;
  });
  userSelect.replaceChildren(placeholder, ...options);
  userSelect.value = matches.some(user => user.id === preferredId) ? preferredId : '';
  renderUserEditor();
}

function setUsersBusy(busy) {
  userPicker.disabled = busy;
  userFields.disabled = busy;
  reloadUsers.disabled = busy;
}

async function runUserRequest(load, applyResult) {
  if (!token || userPicker.disabled) return;
  const authorization = token;
  setUsersBusy(true);
  feedback('users-feedback', '');
  try {
    const result = await load(authorization);
    if (token === authorization) applyResult(result);
  } catch (error) {
    if (token !== authorization) return;
    if (error.status === 401 || ['forbidden', 'account_blocked'].includes(error.code)) {
      void closeSession(error.message);
      return;
    }
    feedback('users-feedback', error.message);
  } finally {
    if (token === authorization) setUsersBusy(false);
  }
}

function loadUsers() {
  return runUserRequest(
    authorization => request(usersPath, { authorization }),
    result => {
      const preferredId = userSelect.value || result.users[0]?.id;
      users = result.users;
      renderUserPicker(preferredId);
      userSearch.focus();
    },
  );
}

function updateUser(user, field, value) {
  return runUserRequest(
    authorization => request(usersPath + '/' + encodeURIComponent(user.id) + '/' + field, {
      method: 'PATCH', authorization, body: { [field]: value },
    }),
    result => {
      users = users.map(current => current.id === user.id ? { ...current, ...result.user } : current);
      renderUserPicker(user.id);
      feedback('users-feedback', 'Cambios guardados.');
    },
  );
}

byId('open-users').addEventListener('click', () => {
  userPanel.hidden = false;
  userPanel.scrollIntoView({ block: 'nearest' });
  void loadUsers();
});
reloadUsers.addEventListener('click', () => void loadUsers());
userSearch.addEventListener('input', () => renderUserPicker());
userSelect.addEventListener('change', () => {
  feedback('users-feedback', '');
  renderUserEditor();
});
byId('save-role').addEventListener('click', () => {
  const user = selectedUser();
  if (user && user.id !== signedInUserId && user.role !== userRole.value) {
    void updateUser(user, 'role', userRole.value);
  }
});
toggleUserStatus.addEventListener('click', () => {
  const user = selectedUser();
  if (user && user.id !== signedInUserId) {
    void updateUser(user, 'status', user.status === 'blocked' ? 'active' : 'blocked');
  }
});
deleteUserButton.addEventListener('click', () => {
  const user = selectedUser();
  if (!canDeleteUser(user)) return;
  pendingUserDeletion = { id: user.id, email: user.email };
  write('confirm-delete-user-copy',
    '¿Eliminar la cuenta ' + user.email + '? También se borrarán sus datos asociados en el servidor. Esta acción es irreversible.');
  deleteUserDialog.returnValue = '';
  deleteUserDialog.showModal();
});
deleteUserDialog.addEventListener('close', () => {
  const user = pendingUserDeletion;
  pendingUserDeletion = null;
  if (deleteUserDialog.returnValue !== 'confirm' || !user) return;
  void runUserRequest(
    authorization => request(usersPath + '/' + encodeURIComponent(user.id), {
      method: 'DELETE', authorization, body: { email: user.email },
    }),
    () => {
      users = users.filter(current => current.id !== user.id);
      renderUserPicker('');
      feedback('users-feedback', 'Cuenta eliminada.');
    },
  );
});
editUser.addEventListener('submit', event => {
  event.preventDefault();
  const user = selectedUser();
  if (user && user.role !== 'admin') {
    const changes = Object.fromEntries(
      [...permissionInputs]
        .filter(([key, input]) => input.checked !== permissionEnabled(user, key))
        .map(([key, input]) => [key, input.checked]),
    );
    if (Object.keys(changes).length) void updateUser(user, 'permissions', changes);
  }
});
setUsersBusy(false);

function showResetRequest() {
  confirmResetForm.reset();
  confirmResetForm.hidden = true;
  requestResetForm.hidden = false;
  feedback('reset-feedback', '');
  resetEmail.focus();
}

function returnFromReset(message) {
  byId('email').value = resetEmail.value.trim();
  confirmResetForm.reset();
  requestResetForm.reset();
  resetPanel.hidden = true;
  showLogin(message);
}

byId('open-reset').addEventListener('click', () => {
  resetEmail.value = byId('email').value.trim();
  byId('password').value = '';
  byId('sign-in').hidden = true;
  resetPanel.hidden = false;
  showResetRequest();
});
byId('cancel-reset').addEventListener('click', () => returnFromReset());
byId('request-another-code').addEventListener('click', showResetRequest);

requestResetForm.addEventListener('submit', async event => {
  event.preventDefault();
  const fields = byId('request-reset-fields');
  if (fields.disabled) return;
  const email = resetEmail.value.trim();
  fields.disabled = true;
  feedback('reset-feedback', 'Solicitando código…');
  try {
    await request(requestResetForm.action, { method: 'POST', body: { email } });
    write('reset-instructions', 'Si la cuenta puede recibir un código, lo enviaremos a ' + email + '.');
    requestResetForm.hidden = true;
    confirmResetForm.hidden = false;
    feedback('reset-feedback', '');
    byId('reset-code').focus();
  } catch (error) {
    feedback('reset-feedback', error.message);
  } finally {
    fields.disabled = false;
  }
});

confirmResetForm.addEventListener('submit', async event => {
  event.preventDefault();
  const fields = byId('confirm-reset-fields');
  if (fields.disabled) return;
  const password = byId('reset-password').value;
  if (password !== byId('confirm-password').value) {
    feedback('reset-feedback', 'Las contraseñas no coinciden.');
    byId('confirm-password').focus();
    return;
  }

  const body = { email: resetEmail.value.trim(), code: byId('reset-code').value, password };
  fields.disabled = true;
  feedback('reset-feedback', 'Guardando contraseña…');
  try {
    await request(confirmResetForm.action, { method: 'POST', body });
    returnFromReset('Contraseña actualizada. Entra con tu nueva contraseña.');
  } catch (error) {
    feedback('reset-feedback', error.message);
  } finally {
    fields.disabled = false;
  }
});

signOutButton.addEventListener('click', () => void closeSession());
setInterval(() => { if (!document.hidden) void refresh(); }, 30_000);
loginFields.disabled = false;

const reviewPath = '/api/v1/product-reviews';
const reviewPanel = byId('product-reviews');
const reviewList = byId('review-list');
const reviewDialog = byId('confirm-review');
const reloadReviews = byId('reload-reviews');
let reviewBusy = false;
let pendingReviewAction = null;

function clearProductReviews() {
  pendingReviewAction = null;
  if (reviewDialog.open) reviewDialog.close();
  reviewPanel.hidden = true;
  reviewList.replaceChildren();
  reviewBusy = false;
  reloadReviews.disabled = false;
  feedback('reviews-feedback', '');
}

const reviewFields = [
  ['barcode', 'Código de barras *'], ['name', 'Nombre del producto *'],
  ['brand', 'Marca'], ['productType', 'Tipo de producto'],
  ['category', 'Categoría'], ['subcategory', 'Subcategoría'],
  ['imageUrl', 'URL de la imagen', true], ['thumbnailUri', 'URL o URI de la miniatura', true],
  ['productUrl', 'URL del producto', true], ['notes', 'Notas del producto', true],
];
const reviewDetailGroups = [
  ['Alimentos y supermercado', ['Alimentos', 'Supermercado'], [
    ['quantity', 'Cantidad o formato'], ['manufacturer', 'Fabricante'], ['countryOfOrigin', 'País de origen'],
    ['ingredients', 'Ingredientes', true], ['allergens', 'Alérgenos', true],
  ]],
  ['Libros', ['Libros'], [
    ['authors', 'Autor o autores'], ['isbn13', 'ISBN-13'], ['publisher', 'Editorial'],
    ['publicationYear', 'Año de publicación'], ['language', 'Idioma'], ['pageCount', 'Número de páginas'],
    ['format', 'Formato'], ['synopsis', 'Sinopsis breve', true],
  ]],
  ['Música', ['Música'], [
    ['artist', 'Artista principal'], ['composer', 'Compositor'], ['format', 'Soporte'],
    ['discCount', 'Número de discos'], ['label', 'Discográfica'], ['releaseYear', 'Año'],
  ]],
];
const detailKeys = new Set(reviewDetailGroups.flatMap(([, , fields]) => fields.map(([key]) => key)));

function reviewInput(container, label, value, { multiline = false, wide = false } = {}) {
  const wrapper = document.createElement('label');
  wrapper.className = 'review-field' + (wide || multiline ? ' review-field-wide' : '');
  const caption = document.createElement('span');
  caption.textContent = label;
  const input = document.createElement(multiline ? 'textarea' : 'input');
  if (multiline) input.rows = 3;
  else input.type = 'text';
  input.value = value ?? '';
  input.autocomplete = 'off';
  wrapper.append(caption, input);
  container.append(wrapper);
  return input;
}

function renderProductReviewCard(item) {
  const card = document.createElement('article');
  card.className = 'review-card';
  const title = document.createElement('h2');
  title.textContent = item.name || 'Producto sin nombre';
  const meta = document.createElement('p');
  meta.className = 'muted';
  const sourceNames = { user_review: 'Propuesta de usuario', manual: 'Manual', scanner: 'Escáner', internet: 'Internet' };
  const submissionDate = item.createdAt && timestamp.format(new Date(item.createdAt));
  const updatedDate = item.updatedAt && timestamp.format(new Date(item.updatedAt));
  meta.textContent = [
    item.submitterEmail || item.submittedBy, sourceNames[item.source] || item.source,
    submissionDate && 'Envío: ' + submissionDate,
    updatedDate && 'Actualización: ' + updatedDate, 'Pendiente de revisión',
  ].filter(Boolean).join(' · ');
  const fields = document.createElement('div');
  fields.className = 'review-grid';
  const inputs = new Map(reviewFields.map(([key, label, wide]) => [
    key, reviewInput(fields, label, item[key], { wide, multiline: key === 'notes' }),
  ]));
  inputs.get('barcode').inputMode = 'numeric';
  inputs.get('barcode').maxLength = 14;
  inputs.get('barcode').required = true;
  inputs.get('barcode').pattern = '[0-9]{8,14}';
  inputs.get('name').required = true;
  const types = document.createElement('datalist');
  types.id = 'review-types-' + item.id;
  for (const type of ['Alimentos', 'Supermercado', 'Libros', 'Música']) {
    const option = document.createElement('option');
    option.value = type;
    types.append(option);
  }
  inputs.get('productType').setAttribute('list', types.id);
  card.append(title, meta, fields, types);

  const original = item.details && typeof item.details === 'object' && !Array.isArray(item.details) ? item.details : {};
  const detailInputs = new Map();
  const detailSections = [];
  for (const [label, typesForGroup, definitions] of reviewDetailGroups) {
    const section = document.createElement('details');
    section.className = 'review-details';
    const summary = document.createElement('summary');
    summary.textContent = 'Detalles · ' + label;
    const grid = document.createElement('div');
    grid.className = 'review-grid';
    for (const [key, caption, multiline] of definitions) {
      // 'format' is shared by books and music. Keep its two controls synchronized.
      const current = Object.hasOwn(original, key) ? original[key] : '';
      const input = reviewInput(grid, caption, typeof current === 'object' && current !== null ? JSON.stringify(current) : current, { multiline });
      const entry = detailInputs.get(key) || { initial: input.value, inputs: [], value: input.value };
      entry.inputs.push(input);
      detailInputs.set(key, entry);
      input.addEventListener('input', () => {
        entry.value = input.value;
        for (const other of entry.inputs) if (other !== input) other.value = entry.value;
      });
    }
    section.append(summary, grid);
    section.open = typesForGroup.includes(item.productType) || definitions.some(([key]) => Object.hasOwn(original, key));
    detailSections.push([section, typesForGroup]);
    card.append(section);
  }
  inputs.get('productType').addEventListener('input', () => {
    for (const [section, typesForGroup] of detailSections) if (typesForGroup.includes(inputs.get('productType').value.trim())) section.open = true;
  });
  const extras = Object.fromEntries(Object.entries(original).filter(([key]) => !detailKeys.has(key)));
  const extraSection = document.createElement('details');
  extraSection.className = 'review-details';
  const extraHeading = document.createElement('summary');
  extraHeading.textContent = 'Otros datos (JSON)';
  extraSection.append(extraHeading);
  const extraInput = reviewInput(extraSection, 'Campos adicionales de la ficha (objeto JSON)', JSON.stringify(extras, null, 2), { multiline: true });
  extraInput.rows = 5;
  extraInput.classList.add('review-json');
  extraSection.open = Object.keys(extras).length > 0;
  card.append(extraSection);
  const note = reviewInput(card, 'Observaciones del administrador (no se publican)', item.reviewNote, { multiline: true });
  const error = document.createElement('p');
  error.className = 'review-error';
  error.setAttribute('role', 'alert');
  error.hidden = true;
  card.append(error);

  function getChanges() {
    const changes = Object.fromEntries([...inputs].map(([key, input]) => [key, input.value.trim()]));
    if (!/^\d{8,14}$/.test(changes.barcode)) {
      inputs.get('barcode').focus();
      throw new Error('El código debe contener entre 8 y 14 dígitos.');
    }
    if (!changes.name) {
      inputs.get('name').focus();
      throw new Error('El nombre del producto es obligatorio.');
    }
    let details;
    try {
      details = JSON.parse(extraInput.value || '{}');
      if (!details || typeof details !== 'object' || Array.isArray(details)) throw new Error();
      if (Object.keys(details).some(key => detailKeys.has(key))) throw new Error('Los campos específicos deben editarse en su sección.');
    } catch (cause) {
      extraSection.open = true;
      extraInput.focus();
      throw new Error(cause.message === 'Los campos específicos deben editarse en su sección.' ? cause.message : 'Los datos adicionales deben ser un objeto JSON válido.');
    }
    for (const [key, entry] of detailInputs) {
      if (entry.value === entry.initial && Object.hasOwn(original, key)) {
        Object.defineProperty(details, key, { value: original[key], enumerable: true, writable: true, configurable: true });
      } else if (entry.value.trim()) {
        Object.defineProperty(details, key, { value: entry.value.trim(), enumerable: true, writable: true, configurable: true });
      }
    }
    changes.details = Object.keys(details).length ? details : (item.details == null ? null : {});
    changes.reviewNote = note.value.trim();
    return changes;
  }

  const actions = document.createElement('div');
  actions.className = 'user-actions review-actions';
  for (const [action, label, style] of [
    ['save', 'Guardar cambios', 'button-secondary'],
    ['reject', 'Rechazar', 'button-danger'],
    ['approve', 'Guardar y aprobar', 'button-primary'],
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button ' + style;
    button.textContent = label;
    button.addEventListener('click', () => {
      if (reviewBusy || reviewDialog.open) return;
      error.hidden = true;
      let changes;
      try {
        changes = action === 'reject' ? { reviewNote: note.value.trim() } : getChanges();
      } catch (cause) {
        error.textContent = cause.message;
        error.hidden = false;
        return;
      }
      const selected = { item, action, changes, card, error };
      if (action === 'save') {
        void runReviewRequest(selected);
        return;
      }
      pendingReviewAction = selected;
      write('confirm-review-title', action === 'approve' ? 'Aprobar propuesta' : 'Rechazar propuesta');
      write('confirm-review-copy', action === 'approve'
        ? 'Se guardarán los cambios y se publicará «' + changes.name + '» en el catálogo compartido.'
        : 'Se rechazará «' + title.textContent + '». Solo se guardarán las observaciones del administrador.');
      write('confirm-review-action', action === 'approve' ? 'Aprobar' : 'Rechazar');
      reviewDialog.returnValue = 'cancel';
      reviewDialog.showModal();
    });
    actions.append(button);
  }
  card.append(actions);
  return card;
}

function renderProductReviews(submissions) {
  const cards = submissions.map(renderProductReviewCard);
  if (!cards.length) {
    const empty = document.createElement('p');
    empty.textContent = 'No hay propuestas pendientes.';
    cards.push(empty);
  }
  reviewList.replaceChildren(...cards);
}

async function runReviewRequest(action) {
  if (!token || reviewBusy) return;
  const authorization = token;
  reviewBusy = true;
  reloadReviews.disabled = true;
  for (const input of reviewList.querySelectorAll('button, input, textarea')) input.disabled = true;
  feedback('reviews-feedback', action ? 'Guardando revisión…' : 'Consultando propuestas…');
  try {
    if (action) {
      const { item, changes, card } = action;
      const path = reviewPath + '/' + encodeURIComponent(item.id);
      if (action.action === 'save') {
        const result = await request(path, { method: 'PATCH', authorization, body: changes });
        if (authorization !== token) return;
        card.replaceWith(renderProductReviewCard(result.submission));
        feedback('reviews-feedback', 'Cambios guardados. La propuesta sigue pendiente.');
      } else {
        const body = action.action === 'approve' ? { changes } : changes;
        await request(path + '/' + action.action, { method: 'POST', authorization, body });
        if (authorization !== token) return;
        card.remove();
        if (!reviewList.children.length) renderProductReviews([]);
        feedback('reviews-feedback', action.action === 'approve' ? 'Producto aprobado y publicado.' : 'Propuesta rechazada.');
        void refresh();
      }
    } else {
      const result = await request(reviewPath + '?status=pending_review&limit=300', { authorization });
      if (authorization !== token) return;
      renderProductReviews(result.submissions);
      feedback('reviews-feedback', '');
    }
  } catch (error) {
    if (authorization !== token) return;
    if (error.status === 401 || error.status === 403) {
      void closeSession('Vuelve a entrar con una cuenta de administrador.');
      return;
    }
    feedback('reviews-feedback', error.message);
    if (action) {
      action.error.textContent = error.message;
      action.error.hidden = false;
    }
  } finally {
    if (authorization === token) {
      reviewBusy = false;
      reloadReviews.disabled = false;
      for (const input of reviewList.querySelectorAll('button, input, textarea')) input.disabled = false;
    }
  }
}

byId('open-reviews').addEventListener('click', () => {
  reviewPanel.hidden = false;
  reviewPanel.scrollIntoView({ block: 'nearest' });
  void runReviewRequest();
});
reloadReviews.addEventListener('click', () => void runReviewRequest());
reviewDialog.addEventListener('close', () => {
  const action = pendingReviewAction;
  pendingReviewAction = null;
  if (reviewDialog.returnValue === 'confirm' && action) void runReviewRequest(action);
});

const storeRequestsPath = '/api/v1/stores/requests';
const storeRequestsPanel = byId('store-requests');
const storeRequestList = byId('store-request-list');
const storeRequestControls = byId('store-request-controls');
const reloadStoreRequests = byId('reload-store-requests');

function setStoreRequestsBusy(busy) {
  storeRequestControls.disabled = busy;
  reloadStoreRequests.disabled = busy;
}

function clearStoreRequests() {
  storeRequestsPanel.hidden = true;
  storeRequestList.replaceChildren();
  feedback('store-requests-feedback', '');
  setStoreRequestsBusy(false);
}

function renderStoreRequests(items) {
  const cards = items.map(item => {
    const form = document.createElement('form');
    form.className = 'review-card';
    const title = document.createElement('h3');
    title.textContent = item.name;
    const address = document.createElement('p');
    address.className = 'muted';
    address.textContent = [item.address, item.city, item.provincia, item.zipcode].filter(Boolean).join(' · ');
    const coordinates = document.createElement('div');
    coordinates.className = 'store-coordinates';
    for (const [name, labelText, bound] of [['latitude', 'Latitud', 90], ['longitude', 'Longitud', 180]]) {
      const label = document.createElement('label');
      label.textContent = labelText;
      const input = document.createElement('input');
      input.name = name;
      input.type = 'number';
      input.step = 'any';
      input.min = String(-bound);
      input.max = String(bound);
      input.required = true;
      input.value = item[name] ?? '';
      label.append(input);
      coordinates.append(label);
    }
    const actions = document.createElement('div');
    actions.className = 'user-actions';
    const approve = document.createElement('button');
    approve.type = 'submit';
    approve.className = 'button button-primary';
    approve.textContent = 'Validar y publicar';
    const reject = document.createElement('button');
    reject.type = 'button';
    reject.className = 'button button-secondary';
    reject.textContent = 'Rechazar propuesta';
    actions.append(approve, reject);
    form.append(title, address, coordinates, actions);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const { latitude, longitude } = form.elements;
      if (!form.reportValidity()) return;
      void runStoreRequests({
        id: item.id, action: 'approve', body: { latitude: latitude.valueAsNumber, longitude: longitude.valueAsNumber }, form,
      });
    });
    reject.addEventListener('click', () => {
      void runStoreRequests({ id: item.id, action: 'reject', body: {}, form });
    });
    return form;
  });
  if (!cards.length) {
    const empty = document.createElement('p');
    empty.textContent = 'No hay propuestas pendientes.';
    cards.push(empty);
  }
  storeRequestList.replaceChildren(...cards);
}

async function runStoreRequests(decision) {
  if (!token || storeRequestControls.disabled) return;
  const authorization = token;
  setStoreRequestsBusy(true);
  feedback('store-requests-feedback', 'Consultando solicitudes…');
  try {
    if (decision) {
      const path = storeRequestsPath + '/' + encodeURIComponent(decision.id) + '/' + decision.action;
      await request(path, { method: 'POST', authorization, body: decision.body });
      if (token !== authorization) return;
      decision.form.remove();
      if (!storeRequestList.childElementCount) renderStoreRequests([]);
      feedback('store-requests-feedback', decision.action === 'approve' ? 'Tienda publicada.' : 'Solicitud rechazada.');
      void refresh();
    } else {
      const result = await request(storeRequestsPath + '/pending', { authorization });
      if (token !== authorization) return;
      renderStoreRequests(result.requests);
      feedback('store-requests-feedback', '');
    }
  } catch (error) {
    if (token !== authorization) return;
    if (error.status === 401 || ['forbidden', 'account_blocked'].includes(error.code)) {
      void closeSession(error.message);
      return;
    }
    if (decision && error.code === 'not_pending') {
      decision.form.remove();
      if (!storeRequestList.childElementCount) renderStoreRequests([]);
      void refresh();
    }
    feedback('store-requests-feedback', error.message);
  } finally {
    if (token === authorization) setStoreRequestsBusy(false);
  }
}

byId('open-store-requests').addEventListener('click', () => {
  storeRequestsPanel.hidden = false;
  storeRequestsPanel.scrollIntoView({ block: 'nearest' });
  void runStoreRequests();
});
reloadStoreRequests.addEventListener('click', () => void runStoreRequests());

let trafficVersion=0;
function trafficSize(n) {
  const unit = n>=1073741824 ? 3 : n>=1048576 ? 2 : n>=1024 ? 1 : 0;
  return (n/1024**unit).toLocaleString('es-ES',{maximumFractionDigits:2})+' '+['B','KiB','MiB','GiB'][unit];
}
async function refreshTraffic() {
  const authorization=token;
  if (!authorization || !byId('traffic').open) return;
  const version=++trafficVersion;
  const target=byId('traffic-rows');
  const mode=byId('traffic-group').value;
  write('traffic-status','Consultando…');
  try {
    const {rows}=await request('/api/v1/admin/dashboard/traffic?days='+byId('traffic-days').value,{authorization});
    if (version!==trafficVersion || token!==authorization) return;
    const groups=new Map();
    let total=0, count=0;
    for(const row of rows) {
      const user=row.email || row.account || 'Sin identificar';
      const label=mode==='account'?user:mode==='service'?row.service:user+' · '+row.service;
      const key=JSON.stringify([mode==='service'?null:row.account,mode==='account'?null:row.service]);
      const g=groups.get(key)||{label,requests:0,received:0,sent:0,errors:0};
      for(const field of ['requests','received','sent','errors']) g[field]+=Number(row[field]);
      groups.set(key,g);
      count+=Number(row.requests);
      total+=Number(row.received)+Number(row.sent);
    }
    target.replaceChildren();
    for(const g of [...groups.values()].sort((a,b)=>b.received+b.sent-a.received-a.sent)) {
      const tr=target.insertRow();
      for(const value of [g.label,number.format(g.requests),trafficSize(g.received),trafficSize(g.sent),trafficSize(g.received+g.sent),number.format(g.errors)])
        tr.insertCell().textContent=value;
    }
    write('traffic-status',count?trafficSize(total)+' · '+number.format(count)+' peticiones':'Sin tráfico registrado en este periodo.');
  } catch {
    if(version===trafficVersion && token===authorization) {
      target.replaceChildren();
      write('traffic-status','No se pudo consultar el tráfico. Comprueba la migración 030 y la sesión.');
    }
  }
}
byId('traffic').addEventListener('toggle',refreshTraffic);
byId('traffic-refresh').addEventListener('click',refreshTraffic);
for(const id of ['traffic-group','traffic-days']) byId(id).addEventListener('change',refreshTraffic);
