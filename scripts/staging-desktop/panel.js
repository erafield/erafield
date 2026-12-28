'use strict';

const stage = window.erafieldStage;
const byId = (id) => document.getElementById(id);
const codeInput = byId('code');
const feedback = byId('feedback');
const pairing = byId('pairing');
const workspace = byId('workspace');
const connectionState = byId('connection-state');
const closedPanel = byId('closed');
const accountName = byId('account-name');
const usage = byId('cloud-usage');
const controls = {
  open: byId('open'),
  connect: byId('connect'),
  list: byId('refresh'),
  seed: byId('seed'),
  logout: byId('logout'),
};
const collections = {
  local: { list: byId('local-list'), empty: byId('local-empty'), buttons: new Map() },
  cloud: { list: byId('cloud-list'), empty: byId('cloud-empty'), buttons: new Map() },
};

const actionProgress = {
  status: 'Checking the staging desktop…',
  open: 'Opening staging in your browser…',
  connect: 'Linking this desktop…',
  list: 'Refreshing saves…',
  seed: 'Creating a sample campaign…',
  save: 'Backing up the campaign…',
  restore: 'Restoring the campaign…',
  logout: 'Signing out…',
};
const actionSuccess = {
  connect: 'Desktop linked.',
  list: 'Saves refreshed.',
  seed: 'Sample campaign created.',
  save: 'Campaign backed up.',
  restore: 'Campaign restored as a local copy.',
  logout: 'Signed out of this desktop.',
};
const refreshIfMissing = new Set(['status', 'connect', 'seed', 'save', 'restore']);
const sizeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

let pending = false;
let connected = false;
let closed = false;

function showFeedback(message, state = '') {
  feedback.textContent = message;
  feedback.dataset.state = state;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${sizeFormat.format(bytes)} B`;
  if (bytes < 1024 ** 2) return `${sizeFormat.format(bytes / 1024)} KiB`;
  if (bytes < 1024 ** 3) return `${sizeFormat.format(bytes / 1024 ** 2)} MiB`;
  return `${sizeFormat.format(bytes / 1024 ** 3)} GiB`;
}

function renderSaves(kind, items) {
  const { list, empty, buttons } = collections[kind];
  const cloud = kind === 'cloud';
  const fragment = document.createDocumentFragment();
  buttons.clear();

  for (const item of items) {
    const id = cloud ? item?.revisionId : item?.id;
    if (typeof id !== 'string' || id.length === 0) continue;

    const row = document.createElement('li');
    row.className = 'save-item';
    const details = document.createElement('div');
    const name = document.createElement('p');
    name.className = 'save-name';
    name.textContent = item.name || 'Untitled campaign';
    details.append(name);

    const metadata = [
      cloud && item.scenario,
      // Campaign dates use the game calendar, including signed years before AD 1.
      typeof item.date === 'string' && item.date,
      cloud && formatBytes(item.bytes),
    ].filter(Boolean);
    if (metadata.length) {
      const meta = document.createElement('p');
      meta.className = 'save-meta';
      meta.textContent = metadata.join(' · ');
      details.append(meta);
    }
    if (cloud && item.current === true) {
      const current = document.createElement('p');
      current.className = 'current-revision';
      current.textContent = 'Current revision';
      details.append(current);
    }

    const button = document.createElement('button');
    button.type = 'button';
    button.className = cloud ? 'secondary restore-action' : 'secondary save-action';
    button.textContent = cloud ? 'Restore copy' : 'Back up';
    button.setAttribute('aria-label', `${button.textContent} ${name.textContent}`);
    button.disabled = pending;
    button.addEventListener('click', () => runAction(cloud ? 'restore' : 'save', id));
    buttons.set(id, button);
    row.append(details, button);
    fragment.append(row);
  }

  list.replaceChildren(fragment);
  list.hidden = buttons.size === 0;
  empty.hidden = !list.hidden;
}

function updateControls() {
  const unavailable = pending || closed;
  codeInput.disabled = unavailable;
  for (const button of Object.values(controls)) button.disabled = unavailable;
  for (const { buttons } of Object.values(collections)) {
    for (const button of buttons.values()) button.disabled = unavailable;
  }
}

function applyResult(result) {
  if (typeof result?.ok !== 'boolean' || typeof result.connected !== 'boolean') {
    throw new TypeError('Invalid staging reply.');
  }

  const wasConnected = connected;
  closed ||= result.closed === true;
  connected = !closed && result.connected;
  pairing.hidden = connected || closed;
  workspace.hidden = !connected;
  closedPanel.hidden = !closed;
  connectionState.dataset.state = closed ? 'closed' : connected ? 'connected' : 'disconnected';
  connectionState.textContent = closed ? 'Session closed' : connected ? 'Desktop linked' : 'Desktop unlinked';

  if (connected) {
    if (typeof result.name === 'string') accountName.textContent = result.name;
    if (Array.isArray(result.local)) renderSaves('local', result.local);
    if (Array.isArray(result.cloud)) renderSaves('cloud', result.cloud);
    if (Number.isFinite(result.used)) {
      const used = formatBytes(result.used);
      usage.textContent = used ? `${used} used` : '';
      usage.hidden = !used;
    }
  } else if (wasConnected || closed) {
    accountName.textContent = '';
    usage.textContent = '';
    usage.hidden = true;
    renderSaves('local', []);
    renderSaves('cloud', []);
    codeInput.value = '';
  }
}

function restoreFocus(action, value, wasConnected, ok) {
  if (closed) {
    byId('closed-title').focus();
  } else if (connected !== wasConnected) {
    (connected ? byId('account-title') : controls.open).focus();
  } else if (action === 'connect' || (action === 'open' && ok)) {
    codeInput.focus();
  } else if (action === 'save' || action === 'restore') {
    const { buttons } = collections[action === 'save' ? 'local' : 'cloud'];
    (buttons.get(value) ?? controls.list).focus();
  } else {
    controls[action]?.focus();
  }
}

async function runAction(action, value) {
  if (pending || closed) return;
  const wasConnected = connected;
  let ok = false;
  let message = '';
  pending = true;
  updateControls();
  showFeedback(actionProgress[action]);

  try {
    const result = await (value === undefined ? stage[action]() : stage[action](value));
    applyResult(result);
    ok = result.ok;
    if (!ok) {
      showFeedback(result.error || 'The staging desktop could not complete this action.', 'error');
      return;
    }
    message = result.message || actionSuccess[action] || '';
    if (connected && refreshIfMissing.has(action) && (!Array.isArray(result.local) || !Array.isArray(result.cloud))) {
      const saves = await stage.list();
      applyResult(saves);
      if (!saves.ok) {
        showFeedback([message, saves.error || 'Saves could not be refreshed.'].filter(Boolean).join(' '), 'error');
        return;
      }
    }
    showFeedback(message);
  } catch {
    const failure = ok ? 'Saves could not be refreshed.' : 'The staging desktop did not respond. Try again.';
    showFeedback([message, failure].filter(Boolean).join(' '), 'error');
  } finally {
    pending = false;
    updateControls();
    if (action !== 'status' || closed) restoreFocus(action, value, wasConnected, ok);
  }
}

byId('connect-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (pending || closed) return;
  const code = codeInput.value.trim();
  codeInput.value = '';
  if (!/^[A-Za-z0-9_-]{32}$/.test(code)) {
    showFeedback('Enter the 32-character link code from your browser.', 'error');
    codeInput.focus();
    return;
  }
  runAction('connect', code);
});

for (const action of ['open', 'list', 'seed', 'logout']) {
  controls[action].addEventListener('click', () => runAction(action));
}

window.addEventListener('pagehide', () => { codeInput.value = ''; }, { once: true });
runAction('status');
