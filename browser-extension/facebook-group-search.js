(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HimotoFacebookGroupSearch = api;
})(globalThis, () => {
  const aliasCache = new WeakMap();

  function groupPath(value) {
    try {
      const url = new URL(value, 'https://www.facebook.com/');
      if (url.protocol !== 'https:' || !['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'mbasic.facebook.com'].includes(url.hostname)) return '';
      const path = url.pathname.replace(/\/$/, '').toLowerCase();
      return /^\/groups\/[a-zA-Z0-9._-]+$/.test(path) && !/^\/groups\/(feed|discover|create|joins)$/.test(path) ? path : '';
    } catch { return ''; }
  }

  function searchScope(doc) {
    return doc.querySelector('[role="main"]') || doc.querySelector('main') || doc;
  }

  function visibleGroupAnchors(doc) {
    return [...searchScope(doc).querySelectorAll('a[href*="/groups/"]')].filter((anchor) =>
      !anchor.getClientRects || anchor.getClientRects().length > 0);
  }

  function groupAliases(doc) {
    let cache = aliasCache.get(doc);
    if (!cache) { cache = { seen: new WeakSet(), ids: new Map(), bytes: 0 }; aliasCache.set(doc, cache); }
    for (const script of doc.querySelectorAll('script[type="application/json"]')) {
      if (script.tagName !== 'SCRIPT' || cache.seen.has(script)) continue;
      cache.seen.add(script);
      const text = script.textContent || '';
      cache.bytes += text.length;
      if (cache.bytes > 4 * 1024 * 1024) break;
      let nodes;
      try { nodes = [JSON.parse(text)]; } catch { continue; }
      let visited = 0;
      while (nodes.length && visited++ < 50000) {
        const node = nodes.pop();
        if (!node || typeof node !== 'object') continue;
        if (node.__typename === 'Group' && /^\d{10,20}$/.test(String(node.id || ''))) {
          const path = groupPath(node.url || node.group_url || '');
          if (path && cache.ids.size < 3000) cache.ids.set(path, String(node.id));
        }
        for (const value of Array.isArray(node) ? node : Object.values(node)) {
          if (value && typeof value === 'object') nodes.push(value);
          if (nodes.length >= 50000) break;
        }
      }
    }
    return cache.ids;
  }

  function resolveGroupAnchor(anchor, aliases) {
    const href = anchor.href || anchor.getAttribute('href');
    const direct = groupLink(href);
    if (direct) return direct;
    const path = groupPath(href);
    if (!path) return null;
    const hovercard = String(anchor.getAttribute('data-hovercard') || '');
    const hoverId = /\/group\.php\?[^#]*\bid=(\d{10,20})(?:&|$)/.exec(hovercard)?.[1];
    const id = aliases.get(path) || hoverId;
    return id ? { id, url: `https://www.facebook.com/groups/${id}/` } : null;
  }

  function groupLink(value) {
    try {
      const url = new URL(value, 'https://www.facebook.com/');
      if (url.protocol !== 'https:' || !['facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'mbasic.facebook.com'].includes(url.hostname)) return null;
      const match = url.pathname.match(/^\/groups\/(\d{10,20})\/?$/);
      return match ? { id: match[1], url: `https://www.facebook.com/groups/${match[1]}/` } : null;
    } catch { return null; }
  }

  function parseGroupCount(value) {
    let raw = String(value ?? '').toLowerCase().replace(/[\s+\u00a0\u202f]/g, '');
    const suffix = raw.match(/(nghìn|ngàn|ngan|triệu|trieu|k|m)$/i)?.[0];
    const multiplier = /^(triệu|trieu|m)$/.test(suffix || '') ? 1000000 : suffix ? 1000 : 1;
    if (suffix) raw = raw.slice(0, -suffix.length);
    if (!/^\d[\d.,]*$/.test(raw)) return null;
    if (multiplier > 1) {
      const point = Math.max(raw.lastIndexOf(','), raw.lastIndexOf('.'));
      raw = point < 0 ? raw : `${raw.slice(0, point).replace(/[.,]/g, '')}.${raw.slice(point + 1)}`;
    } else raw = raw.replace(/[.,]/g, '');
    const count = Number(raw) * multiplier;
    return Number.isFinite(count) && count >= 0 ? Math.round(count) : null;
  }

  function extractGroupStats(metadata) {
    const count = '(\\d[\\d.,]*\\s*(?:nghìn|ngàn|ngan|triệu|trieu|k|m)?)\\s*\\+?';
    const members = String(metadata).match(new RegExp(`${count}\\s*(?:members|thành viên)`, 'i'));
    const posts = String(metadata).match(new RegExp(`${count}\\s*(?:(?:new\\s+)?posts?\\s*(?:(?:a|per|each)\\s+day|/\\s*day)|bài(?:\\s+viết)?(?:\\s+mới)?\\s*(?:(?:mỗi|một)\\s+ngày|/\\s*ngày))`, 'i'));
    return { member_count: members ? parseGroupCount(members[1]) : null, members_text: members?.[0] || '',
      posts_per_day: posts ? parseGroupCount(posts[1]) : null, posts_per_day_text: posts?.[0] || '' };
  }

  function normalizeGroupFilters(value = {}) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Điều kiện lọc không hợp lệ.');
    const result = { include_unknown: value.include_unknown === true, exclude_ids: [] };
    if (value.exclude_ids != null && (!Array.isArray(value.exclude_ids) || value.exclude_ids.length > 2000)) throw new Error('Danh sách nhóm loại trừ không hợp lệ (tối đa 2000 ID).');
    result.exclude_ids = [...new Set((value.exclude_ids || []).map(String).filter((id) => /^\d{10,20}$/.test(id)))];
    for (const key of ['min_members', 'max_members', 'min_posts_per_day']) {
      const number = value[key];
      if (number == null || number === '') result[key] = null;
      else if (typeof number === 'number' && Number.isFinite(number) && number >= 0 && number <= 1000000000000) result[key] = number;
      else throw new Error('Số thành viên và bài/ngày phải là số không âm.');
    }
    if (result.min_members != null && result.max_members != null && result.min_members > result.max_members) throw new Error('Số thành viên tối đa phải lớn hơn hoặc bằng tối thiểu.');
    return result;
  }

  function matchesGroupFilters(group, filters) {
    if (filters.exclude_ids.includes(group.id)) return false;
    if (filters.min_members != null || filters.max_members != null) {
      if (group.member_count == null) { if (!filters.include_unknown) return false; }
      else if ((filters.min_members != null && group.member_count < filters.min_members)
        || (filters.max_members != null && group.member_count > filters.max_members)) return false;
    }
    if (filters.min_posts_per_day != null) {
      if (group.posts_per_day == null) { if (!filters.include_unknown) return false; }
      else if (group.posts_per_day < filters.min_posts_per_day) return false;
    }
    return true;
  }

  function readVisibleGroups(doc, pageUrl, limit = 20) {
    const page = new URL(pageUrl);
    if (!['www.facebook.com', 'm.facebook.com', 'web.facebook.com', 'facebook.com'].includes(page.hostname)) {
      return { ok: false, groups: [], error: 'Trang hiện tại không phải Facebook.' };
    }
    if (/\/(?:login|checkpoint|two_step_verification)(?:[/.]|$)/i.test(page.pathname)
      || doc.querySelector('input[name="pass"], form[action*="/login/"]')) {
      return { ok: false, groups: [], error: 'Facebook yêu cầu đăng nhập hoặc xác minh. Xử lý trên tab Facebook rồi tìm lại.' };
    }
    if (!/^\/search\/groups\/?$/.test(page.pathname)) {
      return { ok: false, groups: [], error: 'Facebook chưa mở đúng trang tìm nhóm. Kiểm tra tab Facebook rồi thử lại.' };
    }
    const groups = new Map();
    const unresolved = new Set();
    const aliases = groupAliases(doc);
    for (const anchor of visibleGroupAnchors(doc)) {
      const link = resolveGroupAnchor(anchor, aliases);
      if (!link && groupPath(anchor.href || anchor.getAttribute('href'))) unresolved.add(groupPath(anchor.href || anchor.getAttribute('href')));
      if (!link) continue;
      const text = String(anchor.innerText || anchor.textContent || '').replace(/\s+/g, ' ').trim();
      const rawName = text || String(anchor.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      const imageLabel = /^(?:ảnh đại diện|ảnh bìa|profile picture|cover photo|group profile picture)\b/i.test(rawName);
      const name = rawName.replace(/^(?:ảnh đại diện(?: nhóm)?(?: của)?|ảnh bìa(?: của)?|group profile picture(?: of| for)?|profile picture(?: of| for)?|cover photo(?: of| for)?)\s*[:\-–]?\s*/i, '').trim();
      if (!name || /^(join(?: group)?|visit|view group|tham gia(?: nhóm)?|xem nhóm)$/i.test(name)) continue;
      const quality = imageLabel ? 1 : text ? 3 : 2;
      const previous = groups.get(link.id);
      if (!previous && groups.size >= limit) continue;
      const card = anchor.closest('[role="article"], [role="listitem"]') || anchor.parentElement?.parentElement;
      const metadata = String(card?.innerText || '').slice(0, 1000);
      const stats = extractGroupStats(metadata);
      const privacy = /public group|nhóm công khai/i.test(metadata) ? 'PUBLIC'
        : /private group|nhóm riêng tư/i.test(metadata) ? 'PRIVATE' : '';
      groups.set(link.id, {
        quality: Math.max(quality, previous?.quality || 0),
        group: { ...link, name: previous && previous.quality >= quality ? previous.group.name : name.slice(0, 160),
          member_count: stats.member_count ?? previous?.group.member_count ?? null,
          members_text: stats.members_text || previous?.group.members_text || '',
          posts_per_day: stats.posts_per_day ?? previous?.group.posts_per_day ?? null,
          posts_per_day_text: stats.posts_per_day_text || previous?.group.posts_per_day_text || '',
          privacy: privacy || previous?.group.privacy || '' },
      });
    }
    return { ok: true, groups: [...groups.values()].map((item) => item.group), unresolved_group_links: unresolved.size, source: 'chrome-extension',
      warning: groups.size ? '' : 'Chưa đọc được group trên trang tìm kiếm. Kiểm tra tab Facebook, phiên đăng nhập hoặc thử từ khóa khác.' };
  }

  function scrollSearchResults(doc, view) {
    const scope = searchScope(doc);
    const anchors = visibleGroupAnchors(doc).filter((item) => groupPath(item.href || item.getAttribute('href')));
    const candidates = new Map();
    const root = doc.scrollingElement || doc.documentElement;
    function add(element) {
      if (!element || candidates.has(element)) return;
      if (element !== root && element.closest?.('[role="article"], [role="listitem"]')) return;
      const height = Number(element.clientHeight) || 0;
      if (height < 140 || element.scrollHeight <= height + 30) return;
      const overflow = view.getComputedStyle(element).overflowY;
      if (element !== root && !/auto|scroll/.test(overflow)) return;
      const links = element.querySelectorAll ? element.querySelectorAll('a[href*="/groups/"]').length : anchors.length;
      // Prefer a results viewport containing several groups, not an inner
      // scrolling description/card or the Facebook left-navigation pane.
      candidates.set(element, element === root ? -1 : Math.min(links, 50) * 1000 + Math.min(height, 1000));
    }
    for (const anchor of anchors.slice(0, 5)) {
      let element = anchor.parentElement;
      while (element) { add(element); element = element.parentElement; }
    }
    add(scope === doc ? null : scope);
    if (scope !== doc && scope.querySelectorAll) {
      for (const element of [...scope.querySelectorAll('div[role="feed"], div[role="region"], div[style*="overflow"]')].slice(0, 100)) add(element);
    }
    add(root);
    let attempted = 0;
    for (const [element] of [...candidates].sort((a, b) => b[1] - a[1])) {
      if ([...candidates.keys()].some((outer) => outer !== root && outer !== element && outer.contains?.(element))) continue;
      const before = Number(element.scrollTop) || 0;
      const maximum = Math.max(0, element.scrollHeight - element.clientHeight);
      if (before >= maximum - 2) continue;
      attempted += 1;
      element.scrollTop = Math.min(maximum, before + Math.max(400, Math.round(element.clientHeight * .9)));
      if (element.scrollTop > before + 2) {
        // A real scroll event is dispatched by the browser, unlike synthetic
        // wheel events which cannot trigger native scrolling.
        return { moved: true, pixels: element.scrollTop - before, attempted };
      }
    }
    return { moved: false, pixels: 0, attempted };
  }

  async function collect(limit = 20, options = {}) {
    const filters = normalizeGroupFilters(options.filters);
    const doc = options.document || document;
    const pageUrl = options.pageUrl || (() => location.href);
    const now = options.now || Date.now;
    const wait = options.wait || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const scroll = options.scroll || (() => scrollSearchResults(doc, window));
    const deadline = now() + 22000;
    const collected = new Map();
    let idleRounds = 0;
    let rounds = 0;
    let result;
    let reason = 'time_limit';
    const diagnostics = { scroll_attempts: 0, scroll_moves: 0, hidden_page: false, unresolved_group_links: 0 };
    do {
      result = readVisibleGroups(doc, pageUrl(), 300);
      if (!result.ok) return result;
      diagnostics.hidden_page ||= doc.visibilityState === 'hidden';
      diagnostics.unresolved_group_links = Math.max(diagnostics.unresolved_group_links, result.unresolved_group_links || 0);
      const previousCount = collected.size;
      for (const group of result.groups) {
        if (collected.has(group.id) || collected.size < 300) {
          const previous = collected.get(group.id);
          collected.set(group.id, { ...previous, ...group,
            member_count: group.member_count ?? previous?.member_count ?? null,
            posts_per_day: group.posts_per_day ?? previous?.posts_per_day ?? null,
            members_text: group.members_text || previous?.members_text || '',
            posts_per_day_text: group.posts_per_day_text || previous?.posts_per_day_text || '' });
        }
      }
      if ([...collected.values()].filter((group) => matchesGroupFilters(group, filters)).length >= limit) { reason = 'limit'; break; }
      if (collected.size >= 300) { reason = 'scan_limit'; break; }
      idleRounds = collected.size > previousCount ? 0 : idleRounds + 1;
      if (idleRounds >= (collected.size ? 7 : 12)) {
        reason = diagnostics.scroll_moves ? 'no_new_results' : 'scroll_stalled'; break;
      }
      // Scroll only the search result container. No joining, clicking results,
      // scraping members, or navigating past login/checkpoint screens.
      const movement = scroll();
      diagnostics.scroll_attempts += 1;
      if (movement?.moved) diagnostics.scroll_moves += 1;
      await wait(1000);
      rounds += 1;
    } while (now() < deadline && rounds < 22);
    const scanned = [...collected.values()];
    const matching = scanned.filter((group) => matchesGroupFilters(group, filters));
    const groups = matching.slice(0, limit);
    const excludedExisting = scanned.filter((group) => filters.exclude_ids.includes(group.id)).length;
    const detail = reason === 'scroll_stalled' ? 'Khung kết quả không cuộn được; kiểm tra tab Facebook đang mở đúng trang tìm nhóm.'
      : reason === 'time_limit' || reason === 'scan_limit' ? 'Đã chạm giới hạn quét của lần tìm này.'
        : 'Chưa thấy thêm nhóm mới sau nhiều lượt cuộn; không xác nhận rằng Facebook đã hết kết quả.';
    return { ...result, groups, requested_limit: limit, stopped_reason: reason, diagnostics,
      scanned_count: scanned.length, excluded_existing_count: excludedExisting,
      excluded_filter_count: scanned.length - excludedExisting - matching.length,
      warning: groups.length >= limit ? '' : scanned.length
        ? `Đã tìm được ${groups.length}/${limit} nhóm phù hợp sau khi đọc ${scanned.length} nhóm. Bỏ qua ${excludedExisting} nhóm đã lưu và ${scanned.length - excludedExisting - matching.length} nhóm không đạt hoặc thiếu số liệu. ${detail}${diagnostics.unresolved_group_links ? ` Có ${diagnostics.unresolved_group_links} link nhóm chưa xác định được ID.` : ''}${diagnostics.hidden_page ? ' Tab Facebook đã ở nền trong lúc tìm; giữ tab ở phía trước để Facebook tải tiếp.' : ''}`
        : result?.warning || 'Facebook chưa trả về group đọc được. Kiểm tra tab Facebook hoặc thử từ khóa khác.' };
  }

  return { groupLink, parseGroupCount, extractGroupStats, normalizeGroupFilters, matchesGroupFilters, readVisibleGroups, scrollSearchResults, collect };
});
