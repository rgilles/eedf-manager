export function signInPage(clientId, nonce, cookie) {
  return new Response(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>EEDF expense submission probe</title>
<style nonce="${nonce}">
  body { color-scheme: light dark; font: 1rem/1.55 system-ui; margin: 3rem auto; max-width: 34rem; padding: 0 1.25rem; }
  button { font: inherit; padding: .65rem 1rem; margin-top: 1rem; }
  #result { overflow-wrap: anywhere; }
</style>
<main>
  <h1>Expense submission probe</h1>
  <p>Sign in with the Gmail account shared on the test folder. Each attempt uses the same synthetic receipt and expense.</p>
  <div id="sign-in"></div>
  <button id="submit" type="button" disabled>Submit test expense</button>
  <p id="result" role="status" aria-live="polite">Sign in with Google to enable submission.</p>
</main>
<script nonce="${nonce}">
  const button = document.getElementById('submit');
  const status = document.getElementById('result');
  let token;
  window.addEventListener('load', () => {
    if (!window.google?.accounts?.id) {
      status.textContent = 'Google sign-in could not load. Reload to try again.';
      return;
    }
    google.accounts.id.initialize({
      client_id: ${JSON.stringify(clientId)},
      nonce: ${JSON.stringify(nonce)},
      callback: ({ credential }) => {
        token = credential;
        document.getElementById('sign-in').hidden = true;
        button.disabled = false;
        status.textContent = 'Signed in. Submit the test expense to check access.';
      },
    });
    google.accounts.id.renderButton(document.getElementById('sign-in'), { theme: 'outline', size: 'large' });
  });
  button.addEventListener('click', async () => {
    if (!token) return;
    button.disabled = true;
    status.textContent = 'Checking access and submitting…';
    try {
      const response = await fetch('/api/submit', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
      const result = await response.json();
      status.textContent = response.ok
        ? 'Receipt ' + result.photo + '. Expense row ' + result.row + '. Google API requests: ' + result.googleRequests + '.'
        : result.error;
    } catch {
      status.textContent = 'The response could not be read. Retry the same test expense.';
    } finally {
      button.disabled = false;
    }
  });
</script>
<script nonce="${nonce}" src="https://accounts.google.com/gsi/client" async></script>
</html>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}' https://accounts.google.com/gsi/client; style-src 'nonce-${nonce}' https://accounts.google.com/gsi/style; frame-src https://accounts.google.com/gsi/ https://accounts.google.com/o/fedcm/; connect-src 'self' https://accounts.google.com/gsi/ https://accounts.google.com/o/fedcm/; base-uri 'none'; frame-ancestors 'none'`,
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Set-Cookie': cookie,
    },
  });
}
