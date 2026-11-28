// Loads the Google and Facebook sign-in SDKs on demand. The client ids come from the server
// (GET /auth/oauth/config), so nothing is hard-coded in the app. The server verifies every token.

const loadScript = (src, id) => new Promise((resolve, reject) => {
  if (document.getElementById(id)) { resolve(); return; }
  const el = document.createElement('script');
  el.id = id;
  el.src = src;
  el.async = true;
  el.onload = () => resolve();
  el.onerror = () => reject(new Error('Could not load the sign-in service. Check your connection.'));
  document.head.appendChild(el);
});

/** Draws Google's own sign-in button into `container`; `onCredential` receives the ID token to send to the server. */
export async function renderGoogleButton(container, clientId, onCredential, onError) {
  await loadScript('https://accounts.google.com/gsi/client', 'google-gsi');
  window.google.accounts.id.initialize({
    client_id: clientId,
    callback: (response) => {
      if (response?.credential) onCredential(response.credential);
      else onError(new Error('Google did not return a sign-in token.'));
    },
    ux_mode: 'popup',
  });
  container.innerHTML = '';
  window.google.accounts.id.renderButton(container, {
    type: 'standard', theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill',
    width: Math.max(220, Math.min(380, container.clientWidth || 320)),
  });
}

/** Opens Facebook's login dialog and resolves with an access token for the server to verify. */
export async function facebookAccessToken(appId) {
  await loadScript('https://connect.facebook.net/en_US/sdk.js', 'facebook-jssdk');
  window.FB.init({ appId, cookie: false, xfbml: false, version: 'v19.0' });
  return new Promise((resolve, reject) => {
    window.FB.login((response) => {
      const token = response?.authResponse?.accessToken;
      if (token) resolve(token);
      else reject(new Error('Facebook sign-in was cancelled.'));
    }, { scope: 'public_profile,email' });
  });
}
