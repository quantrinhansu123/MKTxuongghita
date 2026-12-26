(() => {
  const CONTROL_SOURCE = 'streal-facebook-content';
  const CAPTURE_SOURCE = 'streal-facebook-main';
  const START_TYPE = 'STREAL_FACEBOOK_POST_CAPTURE_START';
  const STOP_TYPE = 'STREAL_FACEBOOK_POST_CAPTURE_STOP';
  const RESULT_TYPE = 'STREAL_FACEBOOK_POST_REFERENCE_CAPTURED';
  const GRAPHQL_PATH = /\/(?:api\/)?graphql(?:batch)?\/?/i;

  function cleanFacebookUrl(value) {
    const raw = String(value || '')
      .replace(/\\u0025/gi, '%')
      .replace(/\\u0026/gi, '&')
      .replace(/\\\//g, '/')
      .trim();
    if (!raw) return '';
    try {
      const parsed = new URL(raw, 'https://www.facebook.com/');
      if (parsed.protocol !== 'https:' || (parsed.hostname !== 'facebook.com' && !parsed.hostname.endsWith('.facebook.com'))) return '';
      if (!(/\/posts\//i.test(parsed.pathname)
        || /\/(?:permalink|story)\.php$/i.test(parsed.pathname)
        || /\/(?:permalink|multi_permalinks|share\/[pvr]|reel|videos)\//i.test(parsed.pathname)
        || parsed.searchParams.has('story_fbid')
        || parsed.searchParams.has('fbid')
        || parsed.searchParams.has('multi_permalinks'))) return '';
      parsed.hash = '';
      for (const key of ['__cft__', '__tn__', 'mibextid', 'ref', 'refid']) parsed.searchParams.delete(key);
      return parsed.href;
    } catch {
      return '';
    }
  }

  function normalizePostId(value) {
    let raw = String(value || '').trim();
    if (!raw) return '';
    if (raw.includes('_')) raw = raw.split('_').filter(Boolean).at(-1) || '';
    if (/^(?:pfbid[a-z0-9]+|\d{6,})$/i.test(raw)) return raw;
    try {
      const decoded = typeof atob === 'function' ? atob(raw) : '';
      const match = decoded.match(/(?:Post|Story|Feedback):(?:\d+_)?(\d{6,})/i)
        || decoded.match(/(?:^|\D)(\d{8,})(?:\D|$)/);
      return match?.[1] || '';
    } catch {
      return '';
    }
  }

  function postIdFromUrl(value) {
    const raw = String(value || '');
    return normalizePostId(
      raw.match(/\/posts\/(pfbid[a-z0-9]+|\d+)/i)?.[1]
      || raw.match(/[?&](?:story_fbid|fbid|multi_permalinks)=(pfbid[a-z0-9]+|\d+)/i)?.[1]
      || raw.match(/\/(?:permalink|multi_permalinks)\/(pfbid[a-z0-9]+|\d+)/i)?.[1]
      || '',
    );
  }

  function requestBodyText(body) {
    if (typeof body === 'string') return body;
    if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return body.toString();
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const values = [];
      for (const [key, value] of body.entries()) {
        if (typeof value === 'string') values.push(`${key}=${value}`);
      }
      return values.join('&');
    }
    return '';
  }

  function isCreatePostGraphqlRequest(url, body = '') {
    let path = '';
    try { path = new URL(String(url || ''), 'https://www.facebook.com/').pathname; } catch {}
    if (!GRAPHQL_PATH.test(path)) return false;
    const requestText = requestBodyText(body);
    if (!requestText) return false;
    let decoded = requestText;
    try { decoded = decodeURIComponent(requestText.replace(/\+/g, ' ')); } catch {}
    const friendlyName = (() => {
      try {
        return new URLSearchParams(requestText).get('fb_api_req_friendly_name') || '';
      } catch {
        return '';
      }
    })();
    const candidate = friendlyName || decoded.match(/fb_api_req_friendly_name["'=:\s]+([a-z0-9_]+)/i)?.[1] || '';
    if (!candidate || /(?:Edit|Delete|Comment|Reply|Share)/i.test(candidate)) return false;
    return /(?:Composer.*(?:Story)?Create|StoryCreate|CreateStory).*Mutation$/i.test(candidate)
      || /^useCometComposerSubmitMutation$/i.test(candidate);
  }

  function parseJsonPayloads(rawText) {
    const raw = String(rawText || '').trim();
    if (!raw) return [];
    const payloads = [];
    const attempts = [raw.replace(/^for\s*\(;;\);?/, '').trim()];
    attempts.push(...raw.split(/\r?\n/).map((line) => line.replace(/^for\s*\(;;\);?/, '').trim()).filter(Boolean));
    for (const text of attempts) {
      try {
        const parsed = JSON.parse(text);
        if (!payloads.includes(parsed)) payloads.push(parsed);
      } catch {}
    }
    return payloads;
  }

  function extractGraphqlPostReference(rawText, context = {}) {
    const urlCandidates = [];
    const idCandidates = [];
    let isPending = false;
    const addUrl = (value, score = 0) => {
      const postUrl = cleanFacebookUrl(value);
      if (!postUrl) return;
      const targetId = String(context.targetId || '').trim();
      if (context.targetType !== 'page' && targetId) {
        const linkedGroupId = postUrl.match(/\/groups\/([^/?#]+)/i)?.[1] || '';
        let decodedGroupId = '';
        try { decodedGroupId = decodeURIComponent(linkedGroupId); } catch {}
        if (!linkedGroupId || decodedGroupId !== targetId) return;
      }
      const targetBonus = targetId && postUrl.includes(`/${targetId}/`) ? 20 : 0;
      urlCandidates.push({ postUrl, postId: postIdFromUrl(postUrl), score: score + targetBonus });
    };
    const addId = (value, score = 0) => {
      const postId = normalizePostId(value);
      if (postId && postId !== String(context.targetId || '')) idCandidates.push({ postId, score });
    };

    const walk = (node, path = []) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        node.forEach((item, index) => walk(item, [...path, String(index)]));
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        const nextPath = [...path, key];
        const contextPath = nextPath.join('_');
        const isCreateContext = /(?:story.?create|create.?story|post.?create|create.?post|composer.*create)/i.test(contextPath);
        const isPostContext = isCreateContext && /(?:story|post|composer)/i.test(contextPath)
          && !/(?:attachment|shared|quoted)/i.test(contextPath);
        if (isCreateContext) {
          const pendingKey = /(?:pending|awaiting|approval|moderation|review|preapproval)/i.test(key);
          const pendingValue = value === true
            || (typeof value === 'string' && /(?:pending|awaiting|needs?.*approval|requires?.*approval|moderation|review)/i.test(value));
          if (pendingKey && pendingValue) isPending = true;
        }
        if (typeof value === 'string' || typeof value === 'number') {
          if (isPostContext && /permalink/i.test(key)) addUrl(value, 190);
          else if (isPostContext && /(?:wwwurl|post_url|story_url|^url$)/i.test(key)) addUrl(value, 150);
          if (isPostContext && /^(?:post_?id|story_fbid)$/i.test(key)) addId(value, 190);
          if (/^legacy_fbid$/i.test(key) && isPostContext) addId(value, 180);
          if (isPostContext && /^id$/i.test(key) && /(?:^|_)(?:post|story)(?:_|$)/i.test(String(path.at(-1) || ''))) addId(value, 130);
        } else {
          walk(value, nextPath);
        }
      }
    };
    parseJsonPayloads(rawText).forEach((payload) => walk(payload));

    if (isPending) return { postId: '', postUrl: '', score: 1000, isPending: true };

    const bestUrl = urlCandidates.sort((a, b) => b.score - a.score)[0];
    const bestId = idCandidates.sort((a, b) => b.score - a.score)[0];
    if (bestUrl && (!bestId || !bestUrl.postId || bestUrl.postId === bestId.postId)) return bestUrl;
    if (!bestId) return null;
    const targetId = encodeURIComponent(String(context.targetId || '').trim());
    const postId = encodeURIComponent(bestId.postId);
    if (!targetId) return null;
    const postUrl = context.targetType === 'page'
      ? `https://www.facebook.com/${targetId}/posts/${postId}/`
      : `https://www.facebook.com/groups/${targetId}/posts/${postId}/`;
    return { ...bestId, postUrl };
  }

  globalThis.STREALFacebookNetworkCapture = Object.freeze({
    cleanFacebookUrl,
    normalizePostId,
    postIdFromUrl,
    isCreatePostGraphqlRequest,
    extractGraphqlPostReference,
  });

  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  let activeCapture = null;
  const commentAuthorById = new Map();
  const commentAuthorByPair = new Map();
  const commentAuthorByName = new Map();
  let scannedSsrScripts = new WeakSet();

  function normalizeAuthorKey(value) {
    return String(value || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function cleanAuthorProfileUrl(rawUrl, uid = '') {
    const cleanedUid = String(uid || '').trim();
    try {
      if (rawUrl) {
        const parsed = new URL(String(rawUrl).replace(/\\\//g, '/'), 'https://www.facebook.com/');
        if (/(^|\.)facebook\.com$/i.test(parsed.hostname)) {
          parsed.protocol = 'https:';
          if (/^\/profile\.php$/i.test(parsed.pathname) && parsed.searchParams.get('id')) {
            return `https://www.facebook.com/profile.php?id=${encodeURIComponent(parsed.searchParams.get('id'))}`;
          }
          const groupUser = parsed.pathname.match(/^\/groups\/[^/]+\/user\/(\d+)/i);
          if (groupUser) return `https://www.facebook.com/profile.php?id=${encodeURIComponent(groupUser[1])}`;
          const peopleMatch = parsed.pathname.match(/^\/people\/[^/]+\/(\d+|pfbid[a-z0-9]+)/i);
          if (peopleMatch) return `https://www.facebook.com/profile.php?id=${encodeURIComponent(peopleMatch[1])}`;
          const parts = parsed.pathname.split('/').filter(Boolean);
          if (parts.length === 1 && !/^(groups|pages|photo|watch|reel|share|permalink|permalink\.php|story\.php|events|login|marketplace|stories|profile\.php)$/i.test(parts[0])) {
            return `https://www.facebook.com/${encodeURIComponent(parts[0])}`;
          }
          if (parts.length >= 2 && (parts[0] === 'p' || parts[0] === 'people')) {
            return `https://www.facebook.com${parsed.pathname.replace(/\/+$/, '')}`;
          }
        }
      }
    } catch {}
    if (cleanedUid) {
      return /^\d+$/.test(cleanedUid)
        ? `https://www.facebook.com/profile.php?id=${encodeURIComponent(cleanedUid)}`
        : `https://www.facebook.com/${encodeURIComponent(cleanedUid)}`;
    }
    return '';
  }

  function decodeNumericUid(raw) {
    const str = String(raw || '').trim();
    if (/^\d{5,}$/.test(str)) return str;
    if (!str || str.length > 160) return '';
    try {
      const decoded = atob(str);
      const match = decoded.match(/(?:User|Actor|Profile|Page):(\d{5,})/i);
      return match?.[1] || '';
    } catch {
      return '';
    }
  }

  function recordCommentAuthorEntry(commentId, bodyText, authorObj) {
    if (!authorObj || typeof authorObj !== 'object') return;
    const rawUid = authorObj.id || authorObj.user_id || authorObj.actor_id || '';
    const rawUrl = authorObj.url || authorObj.profile_url || authorObj.uri || '';
    const uidFromUrl = String(rawUrl || '').match(/[?&]id=(\d{5,})|\/user\/(\d{5,})|\/people\/[^/]+\/(\d{5,})/i);
    const uid = decodeNumericUid(rawUid) || uidFromUrl?.[1] || uidFromUrl?.[2] || uidFromUrl?.[3] || '';
    const name = String(authorObj.name || authorObj.short_name || '').trim();
    const url = cleanAuthorProfileUrl(rawUrl, uid);
    if (!uid && !url) return;
    const entry = { uid, name, url };
    const cleanCommentId = String(commentId || '').trim();
    if (cleanCommentId) {
      const prev = commentAuthorById.get(cleanCommentId);
      if (!prev || (!prev.uid && entry.uid) || (!prev.url && entry.url)) commentAuthorById.set(cleanCommentId, entry);
    }
    const nameKey = normalizeAuthorKey(name);
    if (nameKey) {
      const prev = commentAuthorByName.get(nameKey);
      if (!prev || (!prev.uid && entry.uid) || (!prev.url && entry.url)) commentAuthorByName.set(nameKey, entry);
      const textKey = normalizeAuthorKey(bodyText).slice(0, 60);
      if (textKey) {
        const pairKey = `${nameKey}|${textKey}`;
        const prevPair = commentAuthorByPair.get(pairKey);
        if (!prevPair || (!prevPair.uid && entry.uid) || (!prevPair.url && entry.url)) commentAuthorByPair.set(pairKey, entry);
      }
    }
  }

  function indexCommentAuthorsFromObject(root) {
    const visited = new WeakSet();
    const stack = [root];
    let steps = 0;
    while (stack.length && steps < 35000) {
      const node = stack.pop();
      steps += 1;
      if (!node || typeof node !== 'object') continue;
      if (visited.has(node)) continue;
      visited.add(node);
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i += 1) stack.push(node[i]);
        continue;
      }
      if (node.author && typeof node.author === 'object' && (node.body || node.legacy_fbid || node.comment_id || node.__typename === 'Comment')) {
        const bodyText = typeof node.body === 'string' ? node.body : String(node.body?.text || '');
        const cId = node.legacy_fbid || node.comment_id || '';
        recordCommentAuthorEntry(cId, bodyText, node.author);
        if (node.id && typeof node.id === 'string') {
          try {
            const decoded = atob(node.id);
            const m = decoded.match(/(\d{6,})$/);
            if (m) recordCommentAuthorEntry(m[1], bodyText, node.author);
          } catch {}
        }
      }
      for (const value of Object.values(node)) {
        if (value && typeof value === 'object') stack.push(value);
      }
    }
  }

  function indexCommentAuthorsFromRawText(rawText) {
    if (!rawText || typeof rawText !== 'string') return;
    if (!rawText.includes('"author"') && !rawText.includes('"legacy_fbid"')) return;
    parseJsonPayloads(rawText).forEach((payload) => indexCommentAuthorsFromObject(payload));
  }

  function scanPageSsrAndFiberCommentAuthors() {
    try {
      const scripts = document.querySelectorAll('script[type="application/json"]');
      for (const script of scripts) {
        if (scannedSsrScripts.has(script)) continue;
        scannedSsrScripts.add(script);
        const raw = script.textContent || '';
        if (raw.length > 200 && (raw.includes('"author"') || raw.includes('"legacy_fbid"'))) {
          indexCommentAuthorsFromRawText(raw);
        }
      }
    } catch {}
    try {
      const articles = document.querySelectorAll('[role="article"]');
      for (const article of articles) {
        const fiberKey = Object.keys(article).find((key) => key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$'));
        if (!fiberKey) continue;
        let fiber = article[fiberKey];
        for (let hop = 0; hop < 18 && fiber; hop += 1, fiber = fiber.return) {
          const props = fiber.memoizedProps;
          if (!props || typeof props !== 'object') continue;
          const commentObj = props.comment || props.node || props.data || props.feedback;
          if (commentObj && typeof commentObj === 'object' && commentObj.author) {
            const bodyText = typeof commentObj.body === 'string' ? commentObj.body : String(commentObj.body?.text || '');
            recordCommentAuthorEntry(commentObj.legacy_fbid || commentObj.comment_id || '', bodyText, commentObj.author);
          }
          if (props.author && typeof props.author === 'object') {
            recordCommentAuthorEntry(props.legacy_fbid || props.comment_id || '', '', props.author);
          }
        }
      }
    } catch {}
  }

  function currentCapture() {
    if (!activeCapture) return null;
    if (Date.now() > activeCapture.expiresAt) activeCapture = null;
    return activeCapture;
  }

  function publishReference(rawText, method) {
    const capture = currentCapture();
    if (!capture) return;
    const reference = extractGraphqlPostReference(rawText, capture);
    if (!reference || (!reference.postUrl && !reference.isPending)) return;
    window.postMessage({
      source: CAPTURE_SOURCE,
      type: RESULT_TYPE,
      requestId: capture.requestId,
      taskId: capture.taskId,
      method,
      isPending: reference.isPending === true,
      postId: reference.postId || '',
      postUrl: reference.postUrl,
    }, window.location.origin);
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data || {};
    if (data.source !== CONTROL_SOURCE) return;
    if (data.type === START_TYPE) {
      activeCapture = {
        requestId: String(data.requestId || ''),
        taskId: String(data.taskId || ''),
        targetType: data.targetType === 'page' ? 'page' : 'group',
        targetId: String(data.targetId || ''),
        expiresAt: Date.now() + 60_000,
      };
    } else if (data.type === STOP_TYPE) {
      activeCapture = null;
    } else if (data.type === 'STREAL_FACEBOOK_RESOLVE_COMMENT_AUTHORS_REQUEST') {
      scanPageSsrAndFiberCommentAuthors();
      window.postMessage({
        source: CAPTURE_SOURCE,
        type: 'STREAL_FACEBOOK_RESOLVE_COMMENT_AUTHORS_RESPONSE',
        requestId: String(data.requestId || ''),
        byCommentId: Object.fromEntries(commentAuthorById),
        byPair: Object.fromEntries(commentAuthorByPair),
        byName: Object.fromEntries(commentAuthorByName),
      }, window.location.origin);
    }
  });

  const originalFetch = window.fetch;
  window.fetch = async function strealFacebookFetch(...args) {
    const response = await originalFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' || args[0] instanceof URL ? String(args[0]) : String(args[0]?.url || '');
      const body = args[1]?.body || args[0]?.body || '';
      const isGraphql = GRAPHQL_PATH.test(new URL(url || '', window.location.href).pathname);
      if (isGraphql) {
        const shouldCapturePost = currentCapture() && isCreatePostGraphqlRequest(url, body);
        response.clone().text().then((text) => {
          if (shouldCapturePost) publishReference(text, 'graphql_fetch');
          indexCommentAuthorsFromRawText(text);
        }).catch(() => {});
      }
    } catch {}
    return response;
  };

  if (typeof XMLHttpRequest === 'function') {
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function strealFacebookXhrOpen(method, url, ...args) {
      this.__strealGraphqlUrl = String(url || '');
      return originalOpen.call(this, method, url, ...args);
    };
    XMLHttpRequest.prototype.send = function strealFacebookXhrSend(body) {
      try {
        let isGraphql = false;
        try { isGraphql = GRAPHQL_PATH.test(new URL(this.__strealGraphqlUrl || '', window.location.href).pathname); } catch {}
        if (isGraphql) {
          const shouldCapturePost = currentCapture() && isCreatePostGraphqlRequest(this.__strealGraphqlUrl, body);
          this.addEventListener('load', () => {
            try {
              const raw = this.responseType === 'json' ? JSON.stringify(this.response) : String(this.responseText || '');
              if (shouldCapturePost) publishReference(raw, 'graphql_xhr');
              indexCommentAuthorsFromRawText(raw);
            } catch {}
          }, { once: true });
        }
      } catch {}
      return originalSend.call(this, body);
    };
  }
})();
