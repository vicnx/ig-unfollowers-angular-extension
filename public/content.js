(() => {
  'use strict';

  // Prevent multiple injections
  if (document.getElementById('ig-unfollowers-floating-btn')) {
    return;
  }

  // 1. Create Backdrop
  const backdrop = document.createElement('div');
  backdrop.id = 'ig-unfollowers-backdrop';
  document.body.appendChild(backdrop);

  // 2. Create Drawer Iframe
  const iframe = document.createElement('iframe');
  iframe.id = 'ig-unfollowers-drawer';
  iframe.src = chrome.runtime.getURL('index.html');
  iframe.allow = 'clipboard-write';
  iframe.referrerPolicy = 'no-referrer';
  document.body.appendChild(iframe);

  // 3. Create Floating Trigger Button
  const btn = document.createElement('button');
  btn.id = 'ig-unfollowers-floating-btn';
  btn.title = '¿Quién me dejó de seguir?';
  btn.innerHTML = `
    <svg viewBox="0 0 24 24">
      <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
      <circle cx="8.5" cy="7" r="4"></circle>
      <line x1="18" y1="8" x2="23" y2="13"></line>
      <line x1="23" y1="8" x2="18" y2="13"></line>
    </svg>
  `;
  document.body.appendChild(btn);

  let isOpen = false;

  const toggleDrawer = (open) => {
    isOpen = typeof open === 'boolean' ? open : !isOpen;
    if (isOpen) {
      iframe.classList.add('open');
      backdrop.classList.add('active');
      btn.style.display = 'none';
    } else {
      iframe.classList.remove('open');
      backdrop.classList.remove('active');
      btn.style.display = 'flex';
    }
  };

  btn.addEventListener('click', () => toggleDrawer());
  backdrop.addEventListener('click', () => toggleDrawer(false));

  // Helper: Read cookie
  const getCookie = (name) => {
    const value = `; ${document.cookie}`;
    const parts = value.split(`; ${name}=`);
    if (parts.length === 2) {
      return parts.pop().split(';').shift();
    }
    return null;
  };

  function readSession(html) {
    const token = /"(?:DTSGInitialData",\[\],\{|dtsg":\{)"token":"([^"]+)"/.exec(html)?.[1];
    const revision = /"client_revision":(\d+)/.exec(html)?.[1];
    return { token, revision };
  }

  async function unfollow(userId) {
    if (!/^[1-9]\d*$/.test(userId)) throw new Error('Identificador de cuenta inválido.');
    const viewer = getCookie('ds_user_id');
    if (!viewer || !getCookie('csrftoken')) throw new Error('Inicia sesión y recarga Instagram.');

    const signal = AbortSignal.timeout(20000);
    let session = readSession(document.documentElement.innerHTML);
    if (!session.token) {
      // The isolated content script cannot access Instagram's JS modules.
      const page = await fetch('https://www.instagram.com/', { credentials: 'same-origin', signal });
      if (!page.ok) throw new Error('No se pudo validar la sesión (HTTP ' + page.status + ').');
      session = readSession(await page.text());
    }
    const csrf = getCookie('csrftoken');
    if (!session.token || !csrf || viewer !== getCookie('ds_user_id')) {
      throw new Error('Sesión no válida. Recarga Instagram y vuelve a escanear.');
    }

    let checksum = 0;
    for (const char of session.token) checksum += char.charCodeAt(0);
    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-CSRFToken': csrf,
      'X-IG-App-ID': '936619743392459',
      'X-ASBD-ID': '359341',
      'X-IG-WWW-Claim': sessionStorage.getItem('www-claim-v2') || '0',
      'X-Requested-With': 'XMLHttpRequest',
    };
    if (session.revision) headers['X-Instagram-AJAX'] = session.revision;
    const response = await fetch('https://www.instagram.com/api/v1/friendships/destroy/' + userId + '/', {
      method: 'POST',
      credentials: 'same-origin',
      signal,
      headers,
      body: new URLSearchParams({
        container_module: 'profile',
        nav_chain: 'PolarisProfilePostsTabRoot:profilePage:1:via_cold_start',
        user_id: userId,
        fb_dtsg: session.token,
        jazoest: '2' + checksum,
      }).toString(),
    });
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text.replace(/^for \(;;\);/, ''));
    } catch {
      // Login redirects and error pages may return HTML, even with HTTP 200.
    }
    const code = ' (HTTP ' + response.status + ').';
    const reason = JSON.stringify([data?.message, data?.error, data?.errors, data?.errorSummary]);
    if (response.status === 429 || data?.spam || /feedback_required|action_blocked|try again later|rate limit/i.test(reason)) {
      throw new Error('Instagram ha limitado la acción. Espera antes de reintentar' + code);
    }
    if ([401, 403].includes(response.status) || response.redirected || /login_required|checkpoint|challenge_required|csrf/i.test(reason)) {
      throw new Error('Revisa tu sesión y los avisos de Instagram' + code);
    }
    const friendship = data?.friendship_status ?? data?.data?.friendship_status ?? data;
    if (!response.ok || data?.status !== 'ok' || data.error || data.errors ||
        friendship?.following === true || friendship?.outgoing_request === true) {
      throw new Error('Instagram no confirmó la baja. Comprueba el perfil' + code);
    }
  }

  // 4. Message Bridge between Host Page and Angular Iframe
  window.addEventListener('message', async (event) => {
    // Only accept messages from our extension iframe
    if (event.source !== iframe.contentWindow || event.origin !== chrome.runtime.getURL('').slice(0, -1)) {
      return;
    }

    const { type, action, requestId, payload } = event.data || {};

    if (type === 'IU_CLOSE_DRAWER') {
      toggleDrawer(false);
      return;
    }

    if (type === 'IU_API_REQUEST') {
      const sendResponse = (success, data, error) => {
        iframe.contentWindow?.postMessage(
          {
            type: 'IU_API_RESPONSE',
            requestId,
            success,
            data,
            error,
          },
          event.origin
        );
      };

      try {
        if (action === 'IU_GET_SESSION') {
          const viewerId = getCookie('ds_user_id');
          const csrfToken = getCookie('csrftoken');
          sendResponse(true, { viewerId, csrfToken });
          return;
        }

        if (action === 'IU_FETCH_FRIENDSHIPS') {
          const { kind, maxId, count } = payload;
          const viewerId = getCookie('ds_user_id');
          if (!viewerId) {
            sendResponse(false, null, 'No hay sesión activa en Instagram.');
            return;
          }

          let url = `https://www.instagram.com/api/v1/friendships/${viewerId}/${kind}/?count=${count || 50}`;
          if (maxId) {
            url += `&max_id=${encodeURIComponent(maxId)}`;
          }

          const response = await fetch(url, {
            credentials: 'same-origin',
            headers: {
              'X-IG-App-ID': '936619743392459',
            },
          });

          if (!response.ok) {
            sendResponse(false, null, `HTTP ${response.status}: Error al obtener ${kind}`);
            return;
          }

          const data = await response.json();
          sendResponse(true, data);
          return;
        }

        if (action === 'IU_UNFOLLOW_USER') {
          await unfollow(payload.userId);
          sendResponse(true, { success: true });
          return;
        }
      } catch (err) {
        sendResponse(false, null, err.message || 'Error desconocido');
      }
    }
  });

  // 5. Listen to messages from background service worker (e.g. extension icon click)
  chrome.runtime?.onMessage?.addListener((message, _sender, sendResponse) => {
    if (message && message.type === 'TOGGLE_UNFOLLOWERS_DRAWER') {
      toggleDrawer();
      sendResponse({ status: 'ok', isOpen });
    }
  });
})();
