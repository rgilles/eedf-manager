export function signInPage(clientId, nonce, cookie, signedIn = false) {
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
  <div id="sign-in"${signedIn ? ' hidden' : ''}></div>
  <button id="submit" type="button"${signedIn ? '' : ' disabled'}>Submit test expense</button>
  <button id="repeat" type="button"${signedIn ? '' : ' disabled'}>Run 5 submission checks</button>
  <p id="result" role="status" aria-live="polite">${signedIn ? 'Signed in. Submit the test expense to check access.' : 'Sign in with Google to enable submission.'}</p>
</main>
<script nonce="${nonce}">
  const button = document.getElementById('submit');
  const repeat = document.getElementById('repeat');
  const status = document.getElementById('result');
  let signedIn = ${signedIn};
  window.addEventListener('load', () => {
    if (!window.google?.accounts?.id) {
      if (!signedIn) status.textContent = 'Google sign-in could not load. Reload to try again.';
      return;
    }
    google.accounts.id.initialize({
      client_id: ${JSON.stringify(clientId)},
      nonce: ${JSON.stringify(nonce)},
      callback: async ({ credential }) => {
        status.textContent = 'Verifying Google sign-in…';
        try {
          const response = await fetch('/api/session', { method: 'POST', headers: { Authorization: 'Bearer ' + credential } });
          const result = await response.json();
          if (!response.ok) {
            if (response.status === 401) {
              window.location.reload();
              return;
            }
            status.textContent = result.error;
            return;
          }
          signedIn = true;
          document.getElementById('sign-in').hidden = true;
          button.disabled = false;
          repeat.disabled = false;
          status.textContent = 'Signed in. Submit the test expense to check access.';
        } catch {
          status.textContent = 'The sign-in response could not be read. Please sign in again.';
        }
      },
    });
    google.accounts.id.renderButton(document.getElementById('sign-in'), { theme: 'outline', size: 'large' });
  });
  async function submitExpense(attempts) {
    if (!signedIn) return;
    button.disabled = true;
    repeat.disabled = true;
    status.textContent = 'Checking access and submitting…';
    try {
      let googleRequests = 0;
      for (let attempt = 1; attempt <= attempts; attempt++) {
        const response = await fetch('/api/submit', { method: 'POST' });
        const result = await response.json();
        if (!response.ok) {
          if (response.status === 401) {
            signedIn = false;
            // Reload to obtain a fresh challenge, including after the nonce cookie expires.
            window.location.reload();
            return;
          }
          status.textContent = result.error;
          return;
        }
        googleRequests += result.googleRequests;
        status.textContent = 'Receipt ' + result.photo + '. Expense row ' + result.row + '. Google API requests: ' + result.googleRequests + '.';
        if (attempts > 1) status.textContent = attempt + ' of ' + attempts + ' checks completed. ' + status.textContent;
      }
      if (attempts > 1) status.textContent += ' Total Google API requests: ' + googleRequests + '.';
    } catch {
      status.textContent = 'The response could not be read. Retry the same test expense.';
    } finally {
      button.disabled = !signedIn;
      repeat.disabled = !signedIn;
    }
  }
  button.addEventListener('click', () => submitExpense(1));
  repeat.addEventListener('click', () => submitExpense(5));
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
