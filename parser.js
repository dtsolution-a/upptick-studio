// Excel workbook -> list of posts. Browser (window.parseWorkbook) aur Node dono me chalta hai.
(function (root) {
  const URL_RE = /https?:\/\/[^\s"')]+/;

  function parseWorkbook(wb, XLSX) {
    const posts = [];
    for (const sheetName of wb.SheetNames) {
      const ws = wb.Sheets[sheetName];
      if (!ws['!ref']) continue;
      const range = XLSX.utils.decode_range(ws['!ref']);
      const cell = (r, c) => ws[XLSX.utils.encode_cell({ r, c })];
      const text = (r, c) => {
        const x = c === undefined ? undefined : cell(r, c);
        return x && x.v !== undefined ? String(x.v).trim() : '';
      };

      const headers = [];
      for (let c = 0; c <= range.e.c; c++) headers[c] = text(0, c).toLowerCase();
      const hasHeader = headers[0] === 'date';
      const col = (re) => {
        const i = hasHeader ? headers.findIndex((h) => re.test(h || '')) : -1;
        return i < 0 ? undefined : i;
      };
      const cols = {
        format: col(/^format/),
        concept: col(/^concept/),
        theme: col(/^(theme|pillar)/),
        script: col(/script|scene timeline/),
        onScreen: col(/^on-screen/),
        caption: col(/^caption/),
        optCaption: col(/^optimized caption/),
        hashtags: col(/^hashtags/),
        hook: col(/^optimized hook/),
        sound: col(/^sound/),
        time: col(/^best post time/),
        rewamped: col(/^rew/),
      };
      const textCols = new Set([cols.script, cols.onScreen, cols.caption, cols.optCaption]);
      const isStories = /stor/i.test(sheetName);

      for (let r = hasHeader ? 1 : 0; r <= range.e.r; r++) {
        const a = cell(r, 0);
        if (!a || typeof a.v !== 'number' || a.v < 40000 || a.v > 60000) continue;
        const date = new Date(Math.round(a.v - 25569) * 86400000).toISOString().slice(0, 10);

        const media = [];
        for (let c = 1; c <= range.e.c; c++) {
          if (textCols.has(c)) continue;
          const x = cell(r, c);
          if (!x) continue;
          const value = text(r, c);
          const url = (x.l && x.l.Target) || (value.match(URL_RE) || [])[0];
          if (!url || !/^https?:/.test(url) || media.some((m) => m.url === url)) continue;
          const name = URL_RE.test(value) ? '' : value;
          const item = { url, name };
          if (c === cols.rewamped) { item.latest = true; media.unshift(item); } else media.push(item);
        }

        let format = text(r, cols.format);
        let title = text(r, cols.concept) || text(r, cols.theme);
        let caption = text(r, cols.optCaption) || text(r, cols.caption);
        let note = text(r, cols.script) || text(r, cols.onScreen);

        if (isStories) {
          // Stories sheet me header nahi hota: B = text/file, C = description
          format = 'Story';
          title = text(r, 1);
          note = media.some((m) => m.name === text(r, 2)) ? '' : text(r, 2);
          caption = /^(IMG_|DSC)/i.test(title) ? '' : title;
        } else if (/jumma/i.test(sheetName)) {
          format = 'Jumma';
          title = 'Jumma post';
          caption = text(r, cols.onScreen);
          note = '';
        }

        let hashtags = text(r, cols.hashtags);
        if (hashtags && caption.includes(hashtags)) hashtags = '';

        if (!format && !title && !caption && !media.length) continue;
        posts.push({
          id: `${sheetName}-${r + 1}`,
          date, format, title, caption, hashtags, note, media,
          hook: text(r, cols.hook),
          sound: text(r, cols.sound),
          time: text(r, cols.time),
        });
      }
    }
    return posts.sort((a, b) => a.date.localeCompare(b.date));
  }

  if (typeof module !== 'undefined') module.exports = parseWorkbook;
  else root.parseWorkbook = parseWorkbook;
})(this);
