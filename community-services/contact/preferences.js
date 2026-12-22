'use strict';

const form = document.querySelector('#preferences');
const confirmation = document.querySelector('#confirm');
const status = document.querySelector('#status');
const email = document.querySelector('#email');
const confirmButton = document.querySelector('#confirm-button');
let verification;

function readVerification() {
  if (!location.hash.startsWith('#verify=')) return;
  verification = /^#verify=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1];
  history.replaceState(null, '', location.pathname);
  form.hidden = Boolean(verification);
  confirmation.hidden = !verification;
  status.textContent = verification ? '' : 'This confirmation link is invalid. Request a new email below.';
}
addEventListener('hashchange', readVerification);
readVerification();

function post(path, body) {
  return fetch(path, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'error',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  const qaOutreach = document.querySelector('#qa-outreach').checked;
  const announcements = document.querySelector('#announcements').checked;
  if (!email.value.trim() && (qaOutreach || announcements)) {
    status.textContent = 'Enter an email address to confirm your choices.';
    email.focus();
    return;
  }
  button.disabled = true;
  status.textContent = '';
  try {
    const response = await post('/contact/preferences', {email: email.value, qaOutreach, announcements});
    if (response.status === 204) {
      status.textContent = 'You skipped email preferences.';
    } else if (response.status === 202) {
      status.textContent = 'Check your inbox for a confirmation link. Your choices take effect after you confirm.';
    } else {
      status.textContent = response.status === 400 ? 'Check your email address and try again.' :
        'The request could not be completed. Try again later.';
      return;
    }
    form.reset();
  } catch {
    status.textContent = 'The request could not be completed. Try again later.';
  } finally {
    button.disabled = false;
  }
});

confirmButton.addEventListener('click', async () => {
  if (!verification) return;
  const token = verification;
  confirmButton.disabled = true;
  try {
    const response = await post('/contact/confirm', {token});
    if (verification !== token) return;
    if (response.status === 204 || response.status === 409) {
      verification = undefined;
      confirmation.hidden = true;
      form.hidden = false;
      status.textContent = response.status === 204 ? 'Your email preferences are saved.' :
        'This confirmation link has expired or has already been used. You can request a new one below.';
      return;
    }
    if (verification === token) status.textContent = 'The request could not be completed. Try again later.';
  } catch {
    if (verification === token) status.textContent = 'The request could not be completed. Try again later.';
  } finally {
    confirmButton.disabled = false;
  }
});
