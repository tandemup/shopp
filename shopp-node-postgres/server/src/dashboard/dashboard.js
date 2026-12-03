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
let signedInAlias = null;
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
  signedInAlias = null;
  clearDashboardChat();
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
    if (authorization === token) render(snapshot);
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
    signedInAlias = result.user.alias || result.user.name;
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
  deleteUserButton.hidden = !canDeleteUser(user);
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

function renderProductReviews(submissions) {
  const cards = submissions.map(item => {
    const card = document.createElement('article');
    card.className = 'review-card';
    const title = document.createElement('h2');
    title.textContent = item.name || 'Producto sin nombre';
    const details = document.createElement('p');
    details.className = 'muted';
    details.textContent = [
      'Código ' + item.barcode, item.brand, item.category,
      item.submitterEmail || item.submittedBy,
      item.createdAt && timestamp.format(new Date(item.createdAt)),
    ].filter(Boolean).join(' · ');
    card.append(title, details);
    if (item.notes) {
      const notes = document.createElement('p');
      notes.textContent = item.notes;
      card.append(notes);
    }
    const actions = document.createElement('div');
    actions.className = 'user-actions';
    for (const [action, label] of [['reject', 'Rechazar'], ['approve', 'Aprobar']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button ' + (action === 'approve' ? 'button-primary' : 'button-secondary');
      button.textContent = label;
      button.addEventListener('click', () => {
        if (reviewBusy || reviewDialog.open) return;
        pendingReviewAction = { item, action };
        write('confirm-review-title', label + ' propuesta');
        write('confirm-review-copy', action === 'approve'
          ? 'Se publicará «' + title.textContent + '» en el catálogo compartido.'
          : 'Se marcará como rechazada la propuesta «' + title.textContent + '».');
        write('confirm-review-action', label);
        reviewDialog.returnValue = 'cancel';
        reviewDialog.showModal();
      });
      actions.append(button);
    }
    card.append(actions);
    return card;
  });
  if (cards.length === 0) {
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
  feedback('reviews-feedback', 'Consultando propuestas…');
  try {
    if (action) {
      const path = reviewPath + '/' + encodeURIComponent(action.item.id) + '/' + action.action;
      await request(path, { method: 'POST', authorization, body: {} });
    }
    const result = await request(reviewPath + '?status=pending_review&limit=300', { authorization });
    if (authorization !== token) return;
    renderProductReviews(result.submissions);
    feedback('reviews-feedback', action ? 'Revisión guardada.' : '');
    if (action) void refresh();
  } catch (error) {
    if (authorization !== token) return;
    if (error.status === 401 || error.status === 403) {
      void closeSession('Vuelve a entrar con una cuenta de administrador.');
      return;
    }
    if (action) reviewList.replaceChildren();
    feedback('reviews-feedback', error.message);
  } finally {
    if (authorization === token) {
      reviewBusy = false;
      reloadReviews.disabled = false;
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

const dashboardChatPath = '/api/v1/chat';
const chatPanel = byId('dashboard-chat');
const chatControls = byId('chat-controls');
const chatRoom = byId('chat-room');
const chatHistory = byId('chat-history');
const chatCompose = byId('chat-compose');
const chatText = byId('chat-text');
const reloadChat = byId('reload-chat');

function clearDashboardChat() {
  chatPanel.hidden = true;
  chatControls.disabled = true;
  reloadChat.disabled = false;
  chatRoom.replaceChildren();
  chatHistory.replaceChildren();
  chatCompose.reset();
  feedback('dashboard-chat-feedback', '');
}

async function runDashboardChat(action) {
  if (!token || reloadChat.disabled) return;
  const authorization = token;
  reloadChat.disabled = true;
  chatControls.disabled = true;
  feedback('dashboard-chat-feedback', '');
  try {
    await action(authorization);
  } catch (error) {
    if (token !== authorization) return;
    if (error.status === 401 || error.status === 403) {
      void closeSession(error.message);
      return;
    }
    feedback('dashboard-chat-feedback', error.message);
  } finally {
    if (token === authorization) {
      reloadChat.disabled = false;
      chatControls.disabled = !chatRoom.value;
    }
  }
}

async function loadDashboardChatHistory(authorization) {
  const room = chatRoom.value;
  chatHistory.replaceChildren();
  if (!room) return;
  chatText.maxLength = room === 'youtube' ? 2048 : 280;
  const params = new URLSearchParams({ room, limit: '100' });
  const result = await request(dashboardChatPath + '/messages?' + params, { authorization });
  if (token !== authorization) return;
  const messages = result.messages.map(message => {
    const item = document.createElement('li');
    item.classList.toggle('chat-message-own', message.isOwnMessage === true);
    const title = document.createElement('strong');
    title.textContent = message.username;
    const time = document.createElement('time');
    time.dateTime = new Date(message.createdAt).toISOString();
    time.textContent = timestamp.format(new Date(message.createdAt));
    const text = document.createElement('p');
    text.textContent = message.isDeletedByUser ? 'Mensaje retirado' : message.text || 'Mensaje con adjuntos';
    item.append(title, time, text);
    return item;
  });
  if (!messages.length) {
    const empty = document.createElement('li');
    empty.textContent = 'Todavía no hay mensajes en esta sala.';
    messages.push(empty);
  }
  chatHistory.replaceChildren(...messages);
  chatHistory.scrollTop = chatHistory.scrollHeight;
}

function reloadDashboardChat() {
  return runDashboardChat(async authorization => {
    const selected = chatRoom.value;
    const { rooms } = await request(dashboardChatPath + '/rooms', { authorization });
    if (token !== authorization) return;
    chatRoom.replaceChildren(...rooms.map(room => new Option(room.label, room.id)));
    if (rooms.some(room => room.id === selected)) chatRoom.value = selected;
    await loadDashboardChatHistory(authorization);
  });
}

byId('open-chat').addEventListener('click', () => {
  chatPanel.hidden = false;
  chatPanel.scrollIntoView({ block: 'nearest' });
  void reloadDashboardChat();
});
reloadChat.addEventListener('click', () => void reloadDashboardChat());
chatRoom.addEventListener('change', () => {
  chatCompose.reset();
  void runDashboardChat(loadDashboardChatHistory);
});
chatCompose.addEventListener('submit', event => {
  event.preventDefault();
  const room = chatRoom.value;
  const text = chatText.value.trim();
  if (!room || !text) return;
  void runDashboardChat(async authorization => {
    await request(dashboardChatPath + '/messages', {
      method: 'POST', authorization, body: { room, text, username: signedInAlias },
    });
    if (token !== authorization) return;
    chatCompose.reset();
    await loadDashboardChatHistory(authorization);
  });
});
