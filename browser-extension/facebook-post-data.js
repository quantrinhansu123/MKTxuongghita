(() => {
  const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFE0E\uFE0F\uFEFF]/g;

  function normalize(value) {
    return String(value || '')
      .normalize('NFC')
      .replace(INVISIBLE, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseCountToken(value) {
    const text = normalize(value).toLocaleLowerCase('vi');
    const match = text.match(/(\d[\d.,\s]*)(?:\s*)(nghìn|nghin|triệu|trieu|tr|k|m|b)?/i);
    if (!match) return null;
    const suffix = String(match[2] || '').toLocaleLowerCase('vi');
    const raw = match[1].replace(/\s+/g, '');
    if (!suffix) {
      const integer = Number(raw.replace(/[.,]/g, ''));
      return Number.isFinite(integer) ? Math.max(0, Math.round(integer)) : null;
    }
    const decimal = Number(raw.replace(',', '.').replace(/\.(?=.*\.)/g, ''));
    if (!Number.isFinite(decimal)) return null;
    const multiplier = ['k', 'nghìn', 'nghin'].includes(suffix)
      ? 1_000
      : ['m', 'triệu', 'trieu', 'tr'].includes(suffix) ? 1_000_000 : 1_000_000_000;
    return Math.max(0, Math.round(decimal * multiplier));
  }

  function metricFromText(text, patterns) {
    const normalized = normalize(text);
    for (const pattern of patterns) {
      const match = normalized.match(pattern);
      if (match?.[1]) return parseCountToken(match[1]);
    }
    return null;
  }

  function extractMetricCounts(values) {
    const texts = (Array.isArray(values) ? values : [values]).map(normalize).filter(Boolean);
    let reactionCount = null;
    let commentCount = null;
    let shareCount = null;
    for (const text of texts) {
      if (reactionCount === null) {
        reactionCount = metricFromText(text, [
          /(\d[\d.,\s]*(?:k|m|b|nghìn|nghin|triệu|trieu|tr)?)\s*(?:người\s*)?(?:đã\s*)?(?:bày tỏ cảm xúc|cảm xúc)/i,
          /(\d[\d.,\s]*(?:k|m|b)?)\s*reactions?/i,
          /(?:bày tỏ cảm xúc|cảm xúc|reactions?|yêu thích|love)\s*[:·-]?\s*(\d[\d.,\s]*(?:k|m|b|nghìn|nghin|triệu|trieu|tr)?)/i,
          /(?:thích|like|xem ai đã bày tỏ cảm xúc|see who reacted)[^\d]{0,80}(\d[\d.,\s]*(?:k|m|b|nghìn|nghin|triệu|trieu|tr)?)/i,
          /(?:xem ai đã bày tỏ cảm xúc|see who reacted)[^\d]*(\d[\d.,\s]*(?:k|m|b)?)/i,
        ]);
      }
      if (commentCount === null) {
        commentCount = metricFromText(text, [
          /(\d[\d.,\s]*(?:k|m|b|nghìn|nghin|triệu|trieu|tr)?)\s*(?:lượt\s*)?bình luận/i,
          /(\d[\d.,\s]*(?:k|m|b)?)\s*comments?/i,
          /(?:bình luận|comments?)[^\d]{0,80}(\d[\d.,\s]*(?:k|m|b|nghìn|nghin|triệu|trieu|tr)?)/i,
        ]);
      }
      if (shareCount === null) {
        shareCount = metricFromText(text, [
          /(\d[\d.,\s]*(?:k|m|b|nghìn|nghin|triệu|trieu|tr)?)\s*(?:lượt\s*)?chia sẻ/i,
          /(\d[\d.,\s]*(?:k|m|b)?)\s*shares?/i,
          /(?:chia sẻ|shares?)[^\d]{0,80}(\d[\d.,\s]*(?:k|m|b|nghìn|nghin|triệu|trieu|tr)?)/i,
        ]);
      }
    }
    return { reactionCount, commentCount, shareCount };
  }

  const ENGLISH_MONTHS = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12,
  };

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function validCalendarDate(year, month, day) {
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
    if (year < 2004 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
    const probe = new Date(Date.UTC(year, month - 1, day));
    return probe.getUTCFullYear() === year
      && probe.getUTCMonth() === month - 1
      && probe.getUTCDate() === day;
  }

  function formatDateOnly(year, month, day) {
    return `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
  }

  function parseClockTime(hourRaw, minuteRaw, meridiemRaw = '') {
    let hour = Number(hourRaw);
    const minute = Number(minuteRaw);
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59) return null;
    const meridiem = String(meridiemRaw || '').trim().toLowerCase();
    if (meridiem) {
      if (hour < 1 || hour > 12) return null;
      if (meridiem === 'pm' || meridiem === 'ch') {
        if (hour < 12) hour += 12;
      } else if (meridiem === 'am' || meridiem === 'sa') {
        if (hour === 12) hour = 0;
      } else {
        return null;
      }
    } else if (hour < 0 || hour > 23) {
      return null;
    }
    return { hour, minute };
  }

  function inferYearForMonthDay(month, day, now) {
    const year = now.getFullYear();
    const candidate = new Date(year, month - 1, day, 0, 0, 0, 0);
    if (candidate.getTime() > now.getTime() + 24 * 3600 * 1000) return year - 1;
    return year;
  }

  function formatParsedDate(year, month, day, clock) {
    if (!validCalendarDate(year, month, day)) return '';
    if (!clock) return formatDateOnly(year, month, day);
    const date = new Date(year, month - 1, day, clock.hour, clock.minute, 0, 0);
    return Number.isFinite(date.getTime()) ? date.toISOString() : '';
  }

  function parseFacebookPostDate(rawValue, referenceDate = new Date()) {
    const now = referenceDate instanceof Date && Number.isFinite(referenceDate.getTime())
      ? referenceDate
      : new Date();
    let text = normalize(rawValue);
    if (!text || text.length > 140) return '';

    text = text
      .replace(/\s*[·•|]\s*(?:công khai|bạn bè|chỉ mình tôi|chia sẻ với.*|shared with.*|public|friends|only me|đã chỉnh sửa|edited).*$/i, '')
      .replace(/^[\s·•|,:-]+|[\s·•|,:-]+$/g, '')
      .trim();
    if (!text) return '';

    const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[t\s](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(z|[+-]\d{2}:?\d{2})?)?$/i);
    if (isoMatch) {
      const year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]);
      const day = Number(isoMatch[3]);
      if (!validCalendarDate(year, month, day)) return '';
      if (!isoMatch[4]) return formatDateOnly(year, month, day);
      if (isoMatch[7]) {
        const parsed = new Date(text);
        return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : '';
      }
      const clock = parseClockTime(isoMatch[4], isoMatch[5]);
      return clock ? formatParsedDate(year, month, day, clock) : '';
    }

    const cleaned = text
      .replace(/^(?:thứ\s*(?:hai|ba|tư|năm|sáu|bảy|[2-7])|chủ\s*nhật|cn|t[2-7])\s*,?\s*/i, '')
      .replace(/^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\.?\s*,?\s*/i, '')
      .replace(/^ngày\s+/i, '')
      .replace(/\s+(?:đã chỉnh sửa|edited)$/i, '')
      .trim();
    if (!cleaned) return '';

    const relativeNow = cleaned.match(/^(?:vừa\s*(?:xong|mới)|just\s*now|now)$/i);
    if (relativeNow) return now.toISOString();

    const relativeSmall = cleaned.match(/^(\d{1,3})\s*(giây|sec(?:ond)?s?|s|phút|min(?:ute)?s?|p|m|giờ|tiếng|hours?|hrs?|g|h)(?:\s*(?:trước|ago))?$/i);
    if (relativeSmall) {
      const amount = Number(relativeSmall[1]);
      const unit = relativeSmall[2].toLowerCase();
      if (amount > 0) {
        const ms = /^(giây|sec|s)/.test(unit)
          ? amount * 1000
          : /^(phút|min|p|m)/.test(unit)
            ? amount * 60_000
            : amount * 3_600_000;
        return new Date(now.getTime() - ms).toISOString();
      }
    }

    const relativeLarge = cleaned.match(/^(\d{1,3})\s*(ngày|days?|d|tuần|weeks?|wks?|w|tháng|months?|mos?|năm|years?|yrs?|y)(?:\s*(?:trước|ago))?$/i);
    if (relativeLarge) {
      const amount = Number(relativeLarge[1]);
      const unit = relativeLarge[2].toLowerCase();
      if (amount > 0) {
        const target = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (/^(ngày|day|d)/.test(unit)) target.setDate(target.getDate() - amount);
        else if (/^(tuần|week|wk|w)/.test(unit)) target.setDate(target.getDate() - amount * 7);
        else if (/^(tháng|month|mo)/.test(unit)) target.setMonth(target.getMonth() - amount);
        else target.setFullYear(target.getFullYear() - amount);
        return formatDateOnly(target.getFullYear(), target.getMonth() + 1, target.getDate());
      }
    }

    const todayOrYesterday = cleaned.match(/^(hôm\s*nay|today|hôm\s*qua|yesterday)(?:\s*(?:vào\s*lúc|lúc|at|,)?\s*(\d{1,2}):(\d{2})(?:\s*(am|pm|sa|ch))?)?$/i);
    if (todayOrYesterday) {
      const offsetDays = /^(?:hôm\s*qua|yesterday)/i.test(todayOrYesterday[1]) ? -1 : 0;
      const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays);
      const clock = todayOrYesterday[2] ? parseClockTime(todayOrYesterday[2], todayOrYesterday[3], todayOrYesterday[4]) : null;
      if (todayOrYesterday[2] && !clock) return '';
      return formatParsedDate(target.getFullYear(), target.getMonth() + 1, target.getDate(), clock);
    }

    const dmyMatch = cleaned.match(/^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?(?:\s*(?:vào\s*lúc|lúc|at|,)?\s*(\d{1,2}):(\d{2})(?:\s*(am|pm|sa|ch))?)?$/i);
    if (dmyMatch) {
      let day = Number(dmyMatch[1]);
      let month = Number(dmyMatch[2]);
      if (month > 12 && day <= 12) [day, month] = [month, day];
      const rawYear = dmyMatch[3] ? Number(dmyMatch[3]) : null;
      const year = rawYear === null ? inferYearForMonthDay(month, day, now) : (rawYear < 100 ? 2000 + rawYear : rawYear);
      const clock = dmyMatch[4] ? parseClockTime(dmyMatch[4], dmyMatch[5], dmyMatch[6]) : null;
      if (dmyMatch[4] && !clock) return '';
      return formatParsedDate(year, month, day, clock);
    }

    const timeFirstDmy = cleaned.match(/^(?:vào\s*lúc\s+|lúc\s+)?(\d{1,2}):(\d{2})(?:\s*(am|pm|sa|ch))?\s*[,·-]?\s*(?:ngày\s+)?(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2,4}))?$/i);
    if (timeFirstDmy) {
      let day = Number(timeFirstDmy[4]);
      let month = Number(timeFirstDmy[5]);
      if (month > 12 && day <= 12) [day, month] = [month, day];
      const rawYear = timeFirstDmy[6] ? Number(timeFirstDmy[6]) : null;
      const year = rawYear === null ? inferYearForMonthDay(month, day, now) : (rawYear < 100 ? 2000 + rawYear : rawYear);
      const clock = parseClockTime(timeFirstDmy[1], timeFirstDmy[2], timeFirstDmy[3]);
      return clock ? formatParsedDate(year, month, day, clock) : '';
    }

    const viDate = cleaned.match(/^(\d{1,2})\s*(?:tháng|thg\.?)\s*(\d{1,2})(?:\s*,?\s*(?:năm\s*)?(\d{4}))?(?:\s*(?:vào\s*lúc|lúc|,)?\s*(\d{1,2}):(\d{2})(?:\s*(am|pm|sa|ch))?)?$/i);
    if (viDate) {
      const day = Number(viDate[1]);
      const month = Number(viDate[2]);
      const year = viDate[3] ? Number(viDate[3]) : inferYearForMonthDay(month, day, now);
      const clock = viDate[4] ? parseClockTime(viDate[4], viDate[5], viDate[6]) : null;
      if (viDate[4] && !clock) return '';
      return formatParsedDate(year, month, day, clock);
    }

    const timeFirstVi = cleaned.match(/^(?:vào\s*lúc\s+|lúc\s+)?(\d{1,2}):(\d{2})(?:\s*(am|pm|sa|ch))?\s*[,·-]?\s*(?:ngày\s+)?(\d{1,2})\s*(?:tháng|thg\.?)\s*(\d{1,2})(?:\s*,?\s*(?:năm\s*)?(\d{4}))?$/i);
    if (timeFirstVi) {
      const day = Number(timeFirstVi[4]);
      const month = Number(timeFirstVi[5]);
      const year = timeFirstVi[6] ? Number(timeFirstVi[6]) : inferYearForMonthDay(month, day, now);
      const clock = parseClockTime(timeFirstVi[1], timeFirstVi[2], timeFirstVi[3]);
      return clock ? formatParsedDate(year, month, day, clock) : '';
    }

    const monthPattern = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
    const enMdy = cleaned.match(new RegExp(`^${monthPattern}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?(?:\\s*(?:at|,)?\\s*(\\d{1,2}):(\\d{2})(?:\\s*(am|pm))?)?$`, 'i'));
    if (enMdy) {
      const month = ENGLISH_MONTHS[enMdy[1].toLowerCase()];
      const day = Number(enMdy[2]);
      const year = enMdy[3] ? Number(enMdy[3]) : inferYearForMonthDay(month, day, now);
      const clock = enMdy[4] ? parseClockTime(enMdy[4], enMdy[5], enMdy[6]) : null;
      if (enMdy[4] && !clock) return '';
      return formatParsedDate(year, month, day, clock);
    }

    const enDmy = cleaned.match(new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+${monthPattern}\\.?(?:\\s*,?\\s*(\\d{4}))?(?:\\s*(?:at|,)?\\s*(\\d{1,2}):(\\d{2})(?:\\s*(am|pm))?)?$`, 'i'));
    if (enDmy) {
      const day = Number(enDmy[1]);
      const month = ENGLISH_MONTHS[enDmy[2].toLowerCase()];
      const year = enDmy[3] ? Number(enDmy[3]) : inferYearForMonthDay(month, day, now);
      const clock = enDmy[4] ? parseClockTime(enDmy[4], enDmy[5], enDmy[6]) : null;
      if (enDmy[4] && !clock) return '';
      return formatParsedDate(year, month, day, clock);
    }

    return '';
  }

  globalThis.STREALFacebookPostData = Object.freeze({
    normalize,
    parseCountToken,
    extractMetricCounts,
    parseFacebookPostDate,
  });
})();
