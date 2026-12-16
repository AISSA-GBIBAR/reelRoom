"use strict";
const $ = (s) => document.querySelector(s),
  esc = (x) =>
    String(x ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const paths = {
  sources:"M3 4h18v6H3zM3 14h18v6H3zM6 7h2m-2 10h2",
  forward: "M9 5l7 7-7 7",
  directory: "M2 20V5h7l3 3h10v12z",
  document: "M5 2h9l5 5v15H5zM14 2v6h5M9 13h6m-6 4h5",
  captions: "M2 5h20v14H2zM5 12h4m3 0h7M5 15h8m3 0h3",
  music: "M9 17V6l11-3v12M9 17a3 3 0 1 1-3-3h3m11 1a3 3 0 1 1-3-3h3",
  search: "M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0",
  settings: "M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10M10 4v4m5 2v4m-7 2v4",
  folder: "M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v10H2zM12 10v6m-3-3h6",
  refresh:
    "M20 4v6h-6M4 20v-6h6M5 9a8 8 0 0 1 14-2l1 3M4 14l1 3a8 8 0 0 0 14-2",
  edit: "M4 16L16 4l4 4L8 20H4zM14 6l4 4",
  play: "M6 3l15 9-15 9z",
  Movies: "M3 5h18v15H3zM3 10h18M8 5l-3 5m10-5-3 5m9-5-3 5",
  "TV Series": "M2 5h20v14H2zM8 22h8M9 2l3 3 3-3",
  "Other Videos": "M2 6h13v12H2zM15 10l7-4v12l-7-4z",
};
const icon = (k) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${k === "play" ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[k]}"/></svg>`;
document
  .querySelectorAll("[data-icon]")
  .forEach((e) => (e.innerHTML = icon(e.dataset.icon)));
const kinds = ["Movies", "TV Series", "Other Videos"],
  search = $("#search"),
  suggest = $("#suggest"),
  form = $("#editForm"),
  field = (n) => form.elements.namedItem(n);
let state = { items: [], roots: [], status: {} },
  category = location.hash === "#find-torrents" ? "Find torrents" : location.hash.startsWith("#stream") ? "Streaming" : "Home",
  series = "",
  season = null,
  editing = 0,
  results = [],
  selected = -1,
  timer,
  notice,
  stopped = false,
  last = "",
  seq = 0,
  previous = null,
  selection = null;
const header = $("body > header");
function updateHeader() {
  header.classList.toggle("scrolled", scrollY > 18);
}
window.addEventListener("scroll", updateHeader, {passive:true});
new ResizeObserver(() => document.documentElement.style.setProperty("--nav-height", header.offsetHeight + "px")).observe(header);
updateHeader();
const item = (id) => state.items.find((v) => v.id === +id),
  norm = (s) => s.normalize("NFKC").toLowerCase().trim(),
  tv = (v) => v.kind === kinds[1],
  episode = (v) =>
    `S${String(v.season).padStart(2, "0")} E${String(v.episode).padStart(2, "0")}`,
  sort = (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true });
function toast(msg) {
  let t = $("#toast");
  ($("dialog[open]") || document.body).append(t);
  t.textContent = msg;
  t.hidden = false;
  const start=/saved/i.test(msg) ? "scale(.95)" : "translateY("+motion.distance(12)+"px)";
  motion.play(t,[{opacity:0,transform:"translateX(-50%) "+start},{opacity:1,transform:"translateX(-50%)"}],"base","spring");
  clearTimeout(notice);
  notice = setTimeout(() => (t.hidden = true), 5200);
}
async function api(path, data = {}) {
  const r = await fetch("/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Reelroom": $("meta[name=session]").content,
    },
    body: JSON.stringify(data),
  });
  const v = await r.json();
  if (!r.ok) {
    const error = Error(v.error || "Session expired. Reload this page.");
    error.status = r.status;
    throw error;
  }
  return v;
}
// Positions in the library are milliseconds, player sessions use seconds.
const canResume = v => !!v && !v.finished && v.position >= 60000;
function titles(historyOnly = false) {
  const versions = new Map();
  for (const file of state.items) {
    const key = file.versionKey || file.id;
    if (!versions.has(key)) versions.set(key, []);
    versions.get(key).push(file);
  }
  const list = [];
  for (const files of versions.values()) {
    const candidates = historyOnly
      ? files.filter((v) => v.opened && canResume(v) && !v.hiddenFromContinue)
      : files;
    if (!candidates.length) continue;
    candidates.sort(
      (a, b) =>
        Number(b.available) - Number(a.available) ||
        b.opened - a.opened ||
        a.id - b.id,
    );
    list.push({ ...candidates[0], copies: files.length });
  }
  const collections = new Map();
  const familyNames = new Set(list.map((v) => v.collection));
  for (const v of list.filter((x) => x.collection)) {
    const parent = v.collection.replace(
      / (?:Prequel|Sequel) Collection$/i,
      " Collection",
    );
    if (familyNames.has(parent)) v.collection = parent;
    if (!collections.has(v.collection)) collections.set(v.collection, []);
    collections.get(v.collection).push(v);
  }
  for (const films of collections.values())
    if (films.length > 1) {
      films.sort(
        (a, b) =>
          String(a.released).localeCompare(String(b.released)) || sort(a, b),
      );
      films.forEach((v, i) => (v.part = i + 1));
    }
  return list;
}
function filmOrder(a, b) {
  const family = (v) => (v.part ? v.collection : v.title);
  return (
    family(a).localeCompare(family(b), undefined, { numeric: true }) ||
    (a.part || 0) - (b.part || 0) ||
    sort(a, b)
  );
}
function groups() {
  let map = new Map(),
    list = [];
  for (const v of titles()) {
    if (!tv(v)) {
      list.push(v);
      continue;
    }
    let k = norm(v.series),
      g = map.get(k);
    if (!g) {
      g = {
        ...v,
        title: v.series,
        group: true,
        copies: 0,
        available: false,
        count: 0,
        art: "",
        rank: -1,
      };
      map.set(k, g);
      list.push(g);
    }
    g.count++;
    if (v.available) {
      const current = g.playTarget;
      const rank = x => x.finished ? 0 : canResume(x) ? 2 : 1;
      if (!current || rank(v) > rank(current) || (rank(v) === rank(current) &&
          (rank(v) === 2 ? v.opened > current.opened :
            v.season < current.season || (v.season === current.season && v.episode < current.episode)))) {
        g.playTarget = v;
      }
    }
    g.copies = Math.max(g.copies, v.copies || 1);
    g.available ||= v.available;
    let rank = v.seriesCustom ? 3 : v.poster ? 2 : v.art ? 1 : 0;
    if (rank > g.rank)
      Object.assign(g, { rank, art: v.seriesArt || v.art, id: v.id });
  }
  return list.sort(filmOrder);
}
function detail(v) {
  return v.group
    ? `${v.count} episode${v.count === 1 ? "" : "s"}`
    : tv(v)
      ? `${v.series} · ${episode(v)}`
      : [v.kind, v.year].filter(Boolean).join(" · ");
}
function rating(v) {
  if (!v || v.kind === "Other Videos") return "";
  const info = v.group ? v.seriesImdb : v.imdb;
  if (!info || !/^tt[0-9]+$/.test(info.id))
    return '<span class="imdb missing" title="No verified IMDb match">IMDb · Unavailable</span>';
  const score =
    typeof info.score === "number" ? info.score.toFixed(1) + "/10" : "Unrated";
  const votes = Number.isFinite(info.votes)
    ? `${info.votes.toLocaleString()} ${info.votes === 1 ? "vote" : "votes"}`
    : "";
  const label = esc([v.title + " on IMDb", score, votes].filter(Boolean).join(" · "));
  return `<a class="imdb" href="https://www.imdb.com/title/${info.id}/" target="_blank" rel="noopener noreferrer" aria-label="${label}" title="${label}"><span class="imdb-score"><b>IMDb</b> ${Number.isFinite(info.score) ? `<span class="rr-numeral"><span class="rr-score" data-steps="${[0,.3,.6,.8,.95].map(n=>(n*info.score).toFixed(1)+"/10").join("&#10;")}">${score}</span></span>` : score} <span aria-hidden="true">↗</span></span>${votes ? `<span class="imdb-votes">${votes}</span>` : ""}</a>`;
}
function watchBadge(v) {
  if (v.group || (!v.finished && !canResume(v))) return "";
  return `<span class="watch-badge" style="--watched:${v.finished ? 100 : Math.min(100,100*v.position/(v.duration || Infinity))}%">${v.finished ? "✓ Completed" : "Resume · " + timeLabel(v.position)}</span>`;
}
function cover(v, direct = true) {
  return `<span class="poster">${v.remote ? `<img loading="lazy" alt="" src="${esc(streams.image(v))}">` : v.guideStill ? `<img loading="lazy" src="/episode-art/${esc(v.guideStill)}.jpg" alt="">` : v.art ? `<img loading="lazy" src="/art/${esc(v.art)}" alt="">` : `<strong>${esc(v.title)}</strong>`}${watchBadge(v)}${!direct || v.available === false ? "" : `<span class="play-overlay" aria-hidden="true">${icon("play")}</span>`}</span>`;
}
function findBadge() {
  return `<button class="cover-find" aria-label="Find this in Find torrents">${icon("search")}<span>Find this</span></button>`;
}
function card(v, history = false) {
  const versions =
    v.copies > 1
      ? `<button class="versions" data-act="versions" data-group="${!!v.group}" data-id="${v.id}">${v.copies} versions</button>`
      : "";
  const remove =
    history === true
      ? `<button data-act="dismiss-watching" data-id="${v.id}" aria-label="Remove ${esc(v.title)} from Continue watching" title="Remove from Continue watching">×</button>`
      : "";
  const edit = `<button class="edit" aria-label="Edit ${esc(v.title)}" title="Edit details" data-act="edit" data-id="${v.id}" data-group="${!!v.group}">${icon("edit")}</button>`;
  const status = v.available === false ? '<span class="offline-label">Unavailable on your drives</span>' : "";
  const part = v.part
    ? `<span class="part" title="${esc(v.collection)} · Release order">${v.part}</span>`
    : "";
  const target = v.group ? v.playTarget : v;
  const quickLabel = target && esc((canResume(target) ? "Resume " : "Play ") + v.title + (v.group ? " · " + episode(target) : ""));
  const quick = target?.available && v.kind !== kinds[2]
    ? `<div class="quick-zone">${canResume(target) ? `<button class="restart" data-act="restart" data-id="${target.id}">${icon("refresh")}Start over</button>` : ""}<button class="quick-play" data-act="play" data-id="${target.id}" aria-label="${quickLabel}" title="${quickLabel}">${icon("play")}</button></div>` : "";
  const runtime = tv(v) && !v.group && (v.duration || v.publishedMinutes)
    ? `<span class="episode-time" title="${v.duration ? 'File duration' : 'Published runtime via TMDB'}">${v.duration ? timeLabel(v.duration) : v.publishedMinutes + " min"}</span>` : "";
  return `<article class="${v.available === false ? "unavailable" : ""}">
    <button class="card" data-act="${v.kind === kinds[2] ? "play" : "title"}" data-group="${!!v.group}" data-id="${v.id}">
      ${cover(v, v.kind === kinds[2])}${part}${status}<b>${esc(v.title)}</b>
      <small>${runtime}${esc(detail(v))}</small>
    </button>${quick}${v.available===false ? streamOffline(v) : ""}${v.kind === kinds[2] ? "" : findBadge()}${rating(v)}${versions}<div class="card-tools">${remove}${edit}</div></article>`;
}
function matches() {
  const q = norm(search.value);
  if (!q) return [];
  const list = groups().concat(titles().filter(tv));
  return list
    .filter((v) =>
      norm(
        [v.title, v.series, v.year, tv(v) && !v.group ? episode(v) : ""].join(
          " ",
        ),
      ).includes(q),
    )
    .sort(
      (a, b) =>
        Number(norm(b.title).startsWith(q)) -
          Number(norm(a.title).startsWith(q)) ||
        Number(!!b.group) - Number(!!a.group) ||
        sort(a, b),
    );
}
function hide() {
  suggest.hidden = true;
  search.setAttribute("aria-expanded", "false");
  search.removeAttribute("aria-activedescendant");
  selected = -1;
}
function suggestions() {
  const opening=suggest.hidden;
  results = matches().slice(0, 8);
  hide();
  if (!search.value.trim()) return;
  suggest.innerHTML = results
    .map(
      (v, i) => {
        const score = (v.group ? v.seriesImdb : v.imdb)?.score;
        const art = v.art ? `<img src="/art/${esc(v.art)}" alt="">` : icon(v.kind);
        return `<button role="option" tabindex="-1" id="opt${i}" data-act="suggest" data-id="${i}"><span class="suggest-art">${art}</span><span class="suggest-name">${esc(v.title)}<small>${esc(detail(v))}</small></span>${Number.isFinite(score) ? `<span class="suggest-score">IMDb ${score.toFixed(1)}</span>` : ""}</button>`;
      },
    )
    .join("") || '<p class="no-match">No matching titles in your library.</p>';
  suggest.hidden = false;
  showOptions(suggest,opening);
  search.setAttribute("aria-expanded", "true");
}
function grid(list, wide = false, history = false) {
  return list.length
    ? `<div class="grid ${wide ? "wide" : ""}">${list.map((v) => card(v, history)).join("")}</div>`
    : '<p class="muted">No videos here yet.</p>';
}
function updateArrows(rail) {
  const shelf = rail.querySelector(".shelf");
  rail.querySelector('[data-slide="-1"]').disabled = shelf.scrollLeft <= 1;
  rail.querySelector('[data-slide="1"]').disabled =
    shelf.scrollLeft + shelf.clientWidth >= shelf.scrollWidth - 2;
}
const railObserver = new ResizeObserver((entries) =>
  entries.forEach(({ target }) => {
    if (target.isConnected) updateArrows(target.closest(".rail"));
  }),
);
function shelf(title, cards, options = {}) {
  if (!cards.length) return "";
  const arrows = [-1, 1]
    .map((direction) => {
      const side = direction < 0 ? "left" : "right";
      return `<button class="arrow edge-${side}" data-slide="${direction}" aria-label="Scroll ${esc(title)} ${side}"><span aria-hidden="true">${direction < 0 ? "❮" : "❯"}</span></button>`;
    })
    .join("");
  return `<section class="rail"><div class="rowhead"><div><h3>${esc(title)}</h3>${options.note ? `<small>${esc(options.note)}</small>` : ""}</div>${options.action || ""}</div><div class="rail-stage"><div class="shelf ${options.wide ? "wide" : ""}">${cards.join("")}</div>${arrows}</div></section>`;
}

function discoveryCard(v) {
  if (!/^tt[0-9]+$/.test(v.id)) return "";
  const url = `https://www.imdb.com/title/${v.id}/`;
  const local=state.items.some(file=>file.available && (file.seriesImdb||file.imdb)?.id===v.id);
  const online=local?"":`<button class="offline-stream" data-online="play" data-discovery="true">${icon("play")}Stream now</button>`;
  return `<article><a class="card catalog-card" data-kind="${esc(v.kind)}" href="${url}" target="_blank" rel="noopener noreferrer" aria-label="Details for ${esc(v.title)}"><span class="poster">${v.art ? `<img loading="lazy" src="/art/${esc(v.art)}" alt="">` : `<strong>${esc(v.title)}</strong>`}<span class="play-overlay" aria-hidden="true">↗</span></span><b>${esc(v.title)}</b><small>${esc(v.kind)} · ${esc(v.date || "")}</small></a>${online}${findBadge()}${rating({ title: v.title, imdb: { id: v.id, score: v.score, votes: v.votes } })}</article>`;
}

function discoveryRows() {
  const names = {
    trending: "Trending now",
    recent: "Recently released",
    movies: "Top movies of all time",
    series: "Top TV shows of all time",
  };
  return Object.entries(names)
    .map(([key, label]) => {
      const data = state.discovery?.[key];
      const urls = {
        trending: "https://www.imdb.com/chart/moviemeter/",
        recent: "https://www.imdb.com/calendar/",
        movies: "https://www.imdb.com/chart/top/",
        series: "https://www.imdb.com/chart/toptv/",
      };
      const action = `<a class="chart-link" href="${urls[key]}" target="_blank" rel="noopener noreferrer">IMDb ↗</a>`;
      if (!data)
        return `<section class="discovery-empty"><div class="rowhead"><h3>${label}</h3>${action}</div><small>${state.status.busy ? "Updating titles…" : "Online titles unavailable. Open the IMDb list."}</small></section>`;
      const asOf = new Date(data.updated * 1000).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      });
      return shelf(label, data.entries.map(discoveryCard), {
        action,
        note: `${data.source} · Updated ${asOf}`,
      });
    })
    .join("");
}

function homeFeature(titles) {
  titles = titles.filter((v) => v.available);
  const history = state.items
    .filter(
      (v) =>
        v.available &&
        !v.hiddenFromContinue &&
        v.opened && (v.finished || canResume(v)) &&
        v.kind !== "Other Videos",
    )
    .sort((a, b) => b.opened - a.opened);
  const last = history[0];
  if (last && !last.finished)
    return { video: last, label: "Continue watching" };
  if (last && tv(last)) {
    const next = state.items
      .filter(
        (v) =>
          v.available &&
          tv(v) &&
          norm(v.series) === norm(last.series) &&
          !v.finished &&
          (v.season > last.season ||
            (v.season === last.season && v.episode > last.episode)),
      )
      .sort((a, b) => a.season - b.season || a.episode - b.episode)[0];
    if (next) return { video: next, label: "Up next" };
  }
  const choices = titles.filter(
    (v) => v.kind !== "Other Videos" && !v.finished,
  );
  const pool = choices.length ? choices : titles;
  const daily = Math.floor(Date.now() / 86400000);
  return { video: pool[daily % pool.length], label: "Suggested for you" };
}

function timeLabel(ms) {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 3600) ? Math.floor(seconds / 3600) + ":" : ""}${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
const continueName = "Continue watching";
function watching() {
  return titles(true).sort((a, b) => b.opened - a.opened);
}
function quantity(n, noun) {
  return n.toLocaleString() + " " + noun + (n === 1 ? "" : "s");
}
function driveCount(name, entries) {
  const noun = name === "Episodes" ? "episode" : name === kinds[0] ? "movie" : name === kinds[1] ? "TV show" : "video";
  return quantity(entries.filter(v => v.available).length, noun) + " on your drives";
}
function updateCounts(list) {
  const total = quantity(state.items.length, "video");
  $("#libraryTotal").textContent = total + " in your library";
  const count = series ? driveCount("Episodes", titles().filter(v => tv(v) && norm(v.series) === norm(series)))
    : category === "Home" ? total
    : driveCount(category, category === continueName ? watching() : list.filter(v => v.kind === category));
  const status=$("#status"), text=[count, state.status.message].filter(Boolean).join(" · ");
  if (status.textContent!==text) {
    status.textContent=text;
    motion.rise(status,4);
  }
  scanFeedback();
}
function libraryRow(name, entries) {
  const missing = entries.filter((v) => !v.available);
  const cards = entries
    .filter((v) => v.available)
    .map((v) => card(v, name === continueName));
  if (missing.length) {
    if (cards.length) cards.push('<div class="offline-divider" role="separator" aria-orientation="vertical" aria-label="Unavailable on your drives"></div>');
    for (const v of missing) cards.push(card(v, name === continueName));
  }
  return shelf(name, cards, {
    note: driveCount(name, entries),
    wide: name === kinds[2],
    action: `<button data-act="nav" data-name="${esc(name)}">View all (${entries.length}) ›</button>`,
  });
}
function catalogGrid(entries, wide, history = false) {
  const online = entries.filter((v) => v.available),
    offline = entries.filter((v) => !v.available);
  const layout = (rows) => {
    if (history || !rows.some((v) => v.part)) return grid(rows, wide, history);
    const families = [
      ...new Set(rows.filter((v) => v.part).map((v) => v.collection)),
    ];
    const independent = rows.filter((v) => !v.part);
    return (
      (independent.length ? grid(independent, wide) : "") +
      families
        .map((f) =>
          shelf(
            f,
            rows
              .filter((v) => v.collection === f)
              .sort(filmOrder)
              .map((v) => card(v)),
            { note: "Release order" },
          ),
        )
        .join("")
    );
  };
  return (
    (online.length || !offline.length ? layout(online) : "") +
    (offline.length
      ? `<section id="unavailable"><h3>Unavailable on your drives</h3>${layout(offline)}</section>`
      : "")
  );
}
function titleFacts(v, data) {
  const date = data.date || v.released || v.year;
  const minutes = data.runtime || v.publishedMinutes;
  const runtime = !v.group && (v.duration ? timeLabel(v.duration) : minutes ? minutes + " min" : "");
  const totals = v.group && data.episodes && data.seasons
    ? [quantity(data.seasons, "season"), quantity(data.episodes, "episode") + " · " + data.countSource]
    : [];
  const facts = [date, runtime, ...totals, v.group && (detail(v) + " in library"), data.certificate, v.group && data.status, v.collection].filter(Boolean);
  return facts.map(value => `<span>${esc(value)}</span>`).join("");
}

function trailerLinks(data) {
  const links = [];
  for (const clip of data.trailers || []) {
    if (/^[\w-]{11}$/.test(clip.key))
      links.push([clip.name, "https://www.youtube.com/watch?v=" + clip.key]);
  }
  if (/^vi\d+$/.test(data.imdbTrailer))
    links.push(["IMDb trailer", "https://www.imdb.com/video/" + data.imdbTrailer + "/"]);
  return links.map(([name, url], i) => `<a class="trailer" href="${url}" target="_blank" rel="noopener noreferrer" title="${esc(name)}">${icon("play")}${i ? esc(name) : "Watch trailer"}</a>`).join("");
}

const pendingTitles = new Map();
function renderTitle(v) {
  const page = $("#titlePage");
  delete page.dataset.entering;
  const image = v.backdrop || v.frame || v.art;
  const target = v.group ? v.playTarget : v;
  const label = v.group ? "TV series" : tv(v) ? detail(v) : v.kind === kinds[0] ? "Movie" : "Video";
  const resume = canResume(target);
  const action = target?.available
    ? `<button class="red" data-act="play" data-id="${target.id}">${icon("play")}${resume ? "Resume" : "Play"}${v.group ? " · " + episode(target) : ""}${resume ? " · " + timeLabel(target.position) : ""}</button>`
    : '<span class="offline-label">Unavailable on your drives. Reconnect your drive and refresh.</span>' + streamOffline(v,true);
  page.innerHTML = `${image ? `<img class="backdrop" src="/art/${esc(image)}" alt="">` : ""}
    <div class="title-copy">
      <div class="title-nav"><button class="plain" data-act="return-title">← Back</button>
        <button class="plain" data-act="edit" data-id="${v.id}" data-group="${!!v.group}">${icon("edit")} Edit details</button></div>
      <div class="eyebrow">${esc(label)}</div><h1>${esc(v.title)}</h1>
      <div class="title-meta">${rating(v)}<div class="facts">${titleFacts(v,{})}</div></div>
      <div class="genres"></div>
      <div class="actions">${action}${resume && target.available ? `<button data-act="restart" data-id="${target.id}">${icon("refresh")}Start over</button>` : ""}
        ${tv(v) && !v.group ? `<button data-act="series" data-id="${v.id}">View series</button>` : ""}
      </div>
      <div class="synopsis" aria-live="polite">Loading details…</div>
    </div>
    ${v.art ? `<img class="feature-cover ${tv(v) && !v.group ? "landscape" : ""}" src="/art/${esc(v.art)}" alt="${esc(v.title)} cover">` : ""}`;
  const summary = page.querySelector(".synopsis");
  const key = v.id + "/" + !!v.group;
  if (!pendingTitles.has(key)) {
    pendingTitles.set(key, api("details", {id:v.id, group:!!v.group})
      .catch(() => ({})).finally(() => pendingTitles.delete(key)));
  }
  pendingTitles.get(key).then(data => {
    if (!summary.isConnected) return;
    page.querySelector(".facts").innerHTML = titleFacts(v, data);
    page.querySelector(".genres").textContent = (data.genres || []).join("  ·  ");
    const credits = [
      ["Directed by", data.directors], ["Created by", data.creators],
      ["Starring", data.cast], ["Production", data.countries]
    ].filter(([, names]) => names?.length)
      .map(([name, names]) => `<dt>${name}</dt><dd>${esc(names.join(", "))}</dd>`).join("");
    const imdb = (v.group ? v.seriesImdb : v.imdb)?.id;
    const imdbLink = /^tt\d+$/.test(imdb) ? `<a href="https://www.imdb.com/title/${imdb}/" target="_blank" rel="noopener noreferrer">Full details on IMDb ↗</a>` : "";
    const trailers = trailerLinks(data);
    if (trailers) page.querySelector(".actions").insertAdjacentHTML("beforeend", trailers);
    summary.innerHTML = `<p class="story">${esc(data.overview || (v.kind === kinds[2] ? "" : "No synopsis available for this title."))}</p>
      ${credits ? `<dl>${credits}</dl>` : ""}
      <div class="title-sources">${imdbLink}<small>${data.sources?.length ? "Details from " + esc(data.sources.join(" & ")) : ""}</small></div>`;
    if (page.dataset.entering) {
      [...summary.children].forEach((el,i)=>motion.rise(el,10,i*motion.ms("stagger-step")));
    }
    const story = summary.querySelector(".story");
    if (story.scrollHeight > story.clientHeight + 1) {
      const toggle = document.createElement("button");
      toggle.className = "plain story-toggle";
      toggle.textContent = "Read more";
      toggle.setAttribute("aria-expanded","false");
      toggle.onclick = () => {
        const following = [toggle,...summary.querySelectorAll("dl,.title-sources"),page.querySelector(".feature-cover"),$("#content")].filter(Boolean);
        const bounds = following.map(el=>el.getBoundingClientRect());
        const expanded = story.classList.toggle("expanded");
        following.forEach((el,i)=>motion.flip(el,bounds[i]));
        motion.play(story,[{opacity:.58},{opacity:1}]);
        toggle.textContent = expanded ? "Show less" : "Read more";
        toggle.setAttribute("aria-expanded",String(expanded));
      };
      story.after(toggle);
    }
  });
}
function episodeGuide(v) {
  return state.guides?.[v.seriesImdb?.id] || [];
}
function featureFacts(v) {
  if (tv(v)) {
    const guide = episodeGuide(v);
    const rows = guide.length ? guide : titles().filter(x => tv(x) && norm(x.series) === norm(v.series));
    const seasons = quantity(new Set(rows.map(x => x.season)).size, "season");
    return v.group ? "TV Series · " + seasons + " · " + quantity(rows.length,"episode")
      : detail(v) + " · " + seasons + (v.duration ? " · " + timeLabel(v.duration) : "");
  }
  return detail(v) + (v.duration ? " · " + timeLabel(v.duration) : "");
}

document.addEventListener("error", event => {
  if (event.target.matches?.(".guide-missing img")) event.target.remove();
}, true);

function seriesEpisodes(local) {
  const show = local[0], guide = episodeGuide(show);
  const rows = new Map(guide.map(ep => [episode(ep),{...ep, published:true}]));
  for (const file of local) {
    const key = episode(file);
    const row = rows.get(key) || {season:file.season,episode:file.episode};
    (row.files ||= []).push(file);
    rows.set(key,row);
  }
  const all = [...rows.values()].sort((a,b)=>a.season-b.season || a.episode-b.episode);
  const seasons = [...new Set(all.map(ep=>ep.season))];
  if (!seasons.includes(season)) season = seasons[0];
  const selected = all.filter(ep=>ep.season === season);
  const available = ep => ep.files?.some(file=>file.available);
  const count = selected.filter(available).length;
  const find = ep => `<button class="find-missing" data-act="find-episode" data-id="${show.id}" data-name="${season}:${ep?.episode || 0}">${icon("search")}${ep ? "Find torrent" : "Find full season"}</button>`;
  const tabs = seasons.map(n => {
    const entries = all.filter(ep=>ep.season === n);
    const missing = entries.some(available) ? "" : '<span class="season-missing">Missing</span>';
    return `<button class="${n === season ? "active" : ""}" aria-pressed="${n === season}" data-act="season" data-id="${n}"><span>Season ${n}${missing}</span><small>${quantity(entries.length,"episode")}</small></button>`;
  }).join("");
  const cards = selected.map(ep => {
    if (ep.files) return ep.files.map(file => {
      const badge = file.available ? '<span class="on-drive">✓ On your drive</span>'
        : ep.published ? find(ep) : "";
      const display = ep.published && !file.available
        ? {...file, guideStill:file.art ? null : ep.id, imdb:ep.score != null ? ep : file.imdb || ep} : file;
      return card(display).replace("</article>",badge + "</article>");
    }).join("");
    const title = ep.title || "Episode " + ep.episode;
    const future = ep.aired && ep.aired > new Date().toISOString().slice(0,10);
    return `<article class="guide-missing">
      <a class="card" href="https://www.imdb.com/title/${esc(ep.id)}/" target="_blank" rel="noopener noreferrer">
        <span class="poster"><strong>${episode(ep)}</strong><img loading="lazy" alt="" src="/episode-art/${esc(ep.id)}.jpg"><span>${episode(ep)} ↗</span></span>
        <b>${esc(title)}</b><small>${esc([future ? "Upcoming" : "Missing",ep.aired, ep.minutes && ep.minutes+" min"].filter(Boolean).join(" · "))}</small>
      </a>${streamOffline(show,false,ep)}${findBadge()}${rating({title,imdb:ep})}${find(ep)}</article>`;
  }).join("");
  return `<div class="seasons">${tabs}</div>
    <div class="guide-head"><small>${guide.length ? "IMDb episode guide" : "Library episodes"} · ${count} of ${selected.length} on your drives</small>${selected.some(ep=>ep.published && !available(ep)) ? find() : ""}</div>
    <div class="grid wide episode-grid">${cards}</div>`;
}

let heroTimer, heroKey;
function renderFeature(list, advance = false) {
  const hero = $("#hero");
  const elapsed=advance ? 0 : Math.min(14999,heroTimer?.currentTime || 0);
  const old=advance && [...hero.querySelectorAll(":scope > :is(.backdrop,.copy,.feature-cover):not(.rr-old)")].map(el=>{
    el.style.transform=getComputedStyle(el).transform;
    return {el,x:el.offsetLeft,y:el.offsetTop,width:el.offsetWidth,height:el.offsetHeight};
  });
  heroTimer?.cancel();
  if (hero.hidden) return;
  const first = homeFeature(list);
  const key = v => tv(v) ? "tv:" + norm(v.series) : v.id;
  const slides = first.video ? [first, ...list
    .filter(v => v.available && v.kind !== kinds[2] && key(v) !== key(first.video))
    .map(video => ({video, label:"Suggested for you"}))] : [];
  const current = slides.findIndex(slide => key(slide.video) === heroKey);
  const index = advance && slides.length ? (current + 1) % slides.length : Math.max(current, 0);
  const {video:v, label} = slides[index] || first;
  heroKey = v && key(v);
  const backdrop =
    v && (tv(v) && !v.group ? v.art : v.backdrop || v.frame || v.art);
  if (!hero.hidden)
    hero.innerHTML = v
      ? `${backdrop ? `<img class="backdrop" src="/art/${backdrop}" alt="">` : ""}<div class="copy"><div class="eyebrow">${label}</div><h1>${esc(v.title)}</h1><p>${esc(featureFacts(v))}</p>${rating(v)}<div class="actions"><button class="red" data-act="${v.group ? "series" : "play"}" data-id="${v.id}">${icon("play")}${v.group ? "View episodes" : canResume(v) ? "Resume at " + timeLabel(v.position) : "Play"}</button>${label === "Continue watching" ? `<button data-act="finish" data-id="${v.id}">Mark as watched</button>` : ""}</div></div>${v.art ? `<button class="feature-cover hero-info ${tv(v) && !v.group ? "landscape" : ""}" data-act="title" data-id="${v.id}" data-group="${!!v.group}" aria-label="Details for ${esc(v.title)}"><img src="/art/${esc(v.art)}" alt=""></button>` : ""}`
      : `<div class="copy"><div class="eyebrow">Your local collection</div><h1>Your private<br>cinema<em>.</em></h1><p>Bring your movies, series and personal videos together. Choose a folder to start your library.</p><div class="actions"><button class="red" data-act="add">${icon("folder")}Add video folder</button></div></div>`;
  if (slides.length > 1) {
    hero.insertAdjacentHTML("beforeend", `<button class="hero-next" aria-label="Next featured title" title="Next featured title" data-act="next-feature">${icon("forward")}</button>`);
  }
  animateFeature(hero,old,slides.length>1,elapsed);
}
let lastView;
function render() {
  const view = [category,selection?.id,series,season].join("|");
  const changed = lastView !== view;
  lastView = view;
  const offsets = new Map(
    [...document.querySelectorAll(".rail")].map((rail) => [
      rail.querySelector("h3").textContent,
      rail.querySelector(".shelf").scrollLeft,
    ]),
  );
  railObserver.disconnect();
  cardObserver.disconnect();
  railReveal.disconnect();
  let list = groups(),
    hero = $("#hero"),
    heading = $("#heading"),
    body = $("#content");
  $("nav").innerHTML = ["Home", ...kinds, "Streaming", "Find torrents"]
    .map(
      (k) =>
        `<button class="${category === k ? "active" : ""}" data-act="nav" data-name="${k}">${k}</button>`,
    )
    .join("");
  const chosen = selection && (selection.group ? list.find(v => v.group && norm(v.series) === norm(selection.series)) : item(selection.id));
  if (!chosen) selection = null;
  $("#titlePage").hidden = !chosen;
  if (chosen) renderTitle(chosen);
  else $("#titlePage").replaceChildren();
  updateCounts(list);
  hero.hidden = !!(chosen || series || category !== "Home");
  if (hero.hidden) heroTimer?.cancel();
  const streaming = category === "Streaming";
  $("#streamPage").hidden = !streaming;
  const finding = category === "Find torrents";
  $("#releasePage").hidden = !finding;
  body.closest(".library").hidden = streaming || finding || !!(chosen && !chosen.group);
  search.closest(".search").hidden = finding || streaming;
  if (streaming) return streams.render();
  if (finding) {
    if (!$("#releaseQuery").value.trim()) browseReleases();
    return;
  }
  if (!hero.hidden) renderFeature(list);
  heading.textContent = "My library";
  if (chosen && !chosen.group) {
    body.replaceChildren();
    return;
  }
  if (series) {
    const eps = titles()
      .filter((v) => tv(v) && norm(v.series) === norm(series))
      .sort(
        (a, b) => a.season - b.season || a.episode - b.episode || sort(a, b),
      );
    if (!eps.length) {
      series = "";
      return render();
    }
    heading.textContent = chosen ? "Episodes" : series;
    body.innerHTML = seriesEpisodes(eps);
  } else if (category !== "Home") {
    heading.textContent = category;
    body.innerHTML = catalogGrid(
      category === continueName
        ? watching()
        : list.filter((v) => v.kind === category),
      category === kinds[2],
      category === continueName,
    );
  } else if (!list.length) {
    body.innerHTML = `<div class="intro">${kinds.map((k, i) => `<button data-act="add">${icon(k)}<span>${k}<small>${["Films and their posters", "Grouped by season and episode", "Clips and personal recordings"][i]}</small></span></button>`).join("")}</div>`;
  } else
    body.innerHTML = kinds
      .map((k) => {
        const entries = list.filter((v) => v.kind === k);
        return libraryRow(k, entries);
      })
      .join("");
  if (!series && category === "Home") {
    const unfinished = watching();
    if (unfinished.length)
      body.insertAdjacentHTML(
        "afterbegin",
        libraryRow(continueName, unfinished),
      );
    body.insertAdjacentHTML("beforeend", discoveryRows());
  }
  if (series && changed) body.querySelector(".episode-grid").dataset.entering="true";
  observeCards(body);
  body.querySelectorAll(".rail").forEach((rail) => {
    const shelf = rail.querySelector(".shelf");
    shelf.scrollLeft = offsets.get(rail.querySelector("h3").textContent) || 0;
    shelf.onscroll = () => updateArrows(rail);
    railObserver.observe(shelf);
    updateArrows(rail);
  });
}
function settings() {
  window.reelPlayer?.settings();
  $("#folders").innerHTML =
    state.roots
      .map(
        (f, i) =>
          `<div class="folder"><span>${esc(f.path)}${f.online ? "" : " · Unavailable"}</span><button data-act="remove" data-id="${i}">Remove</button></div>`,
      )
      .join("") || "<p>No folders selected.</p>";
  $("#keyStatus").textContent = state.key
    ? "Online lookup configured."
    : "Local covers only. No TMDB key configured.";
  $("#location").textContent =
    `Database, artwork and app.log are stored in ${state.home}`;
}
async function load(force = false) {
  clearTimeout(timer);
  const id = ++seq;
  try {
    const data = await api("state");
    if (id !== seq || stopped) return;
    state = data;
    let key = JSON.stringify([
      data.items,
      data.roots,
      data.key,
      data.discovery,
      data.guides,
    ]);
    if (!state.status.busy) document.querySelectorAll(".poster.rr-loading:not(:has(img))").forEach(p=>p.classList.remove("rr-loading"));
    if (!force && key === last) updateCounts(groups());
    if (force || key !== last) {
      last = key;
      render();
      settings();
      if (document.activeElement === search) suggestions();
    }
  } catch (e) {
    $("#status").textContent =
      "Connection lost. Reopen Reelroom from the shortcut.";
  } finally {
    if (id === seq && !stopped)
      timer = setTimeout(() => load(), state.status.busy ? 1100 : 12000);
  }
}
function tvFields() {
  let on = field("kind").value === kinds[1];
  $("#tvFields").hidden = $("#groupLabel").hidden = !on;
  field("series").required = on;
}
field("kind").onchange = tvFields;
function edit(v, group) {
  editing = v.id;
  form.reset();
  for (const k of ["title", "kind", "year", "series", "season", "episode"])
    field(k).value = v[k];
  field("seriesCover").checked = group;
  field("renameSeries").checked = group;
  $("#filepath").textContent = v.path;
  tvFields();
  $("#editor").showModal();
}
async function run(a, id, name, group, source) {
  if (a === "next-feature") return renderFeature(groups(), true);
  const v = item(id);
  if (a === "find-episode") return findEpisode(v,name);
  if (a === "dismiss-watching") {
    await api(a, { id });
    const closeGap = watchingExit(id);
    await load(true);
    closeGap();
    return;
  }
  if (a === "versions") {
    const duplicated = new Set(
      group
        ? titles()
            .filter(
              (x) => tv(x) && norm(x.series) === norm(v.series) && x.copies > 1,
            )
            .map((x) => x.versionKey)
        : [v.versionKey],
    );
    const files = state.items
      .filter((x) => duplicated.has(x.versionKey))
      .sort(
        (a, b) =>
          a.season - b.season ||
          a.episode - b.episode ||
          a.path.localeCompare(b.path),
      );
    $("#versionsTitle").textContent =
      (group ? v.series : v.title) + " · Versions";
    $("#versionRows").innerHTML = files
      .map(
        (x) =>
          `<div class="version-row"><div><b>${tv(x) ? esc(episode(x)) + " · " : ""}${x.available ? "On this drive" : "Unavailable on your drives"}</b><small>${esc(x.path)}</small></div><button data-act="version-play" data-id="${x.id}">Play</button><button data-act="delete-version" data-id="${x.id}" title="Delete this file from disk" aria-label="Delete ${esc(x.path)} from disk" ${x.available ? "" : "disabled"}>🗑</button></div>`,
      )
      .join("");
    $("#versionsDialog").showModal();
    return;
  }
  if (a === "delete-version") {
    if (
      !confirm(
        "Permanently delete this video file from its drive?\n\n" + v.path,
      )
    )
      return;
    await api(a, { id, stamp: v.stamp });
    $("#versionsDialog").close();
    await load(true);
    toast("Selected file deleted");
    return;
  }
  if (a === "version-play") {
    $("#versionsDialog").close();
    return run("play", id);
  }
  if (a === "settings") {
    settings();
    $("#settings").showModal();
    return;
  }
  if (a === "edit") {
    edit(v, group);
    return;
  }
  if (a === "finish") {
    await api("finish", { id });
    await load();
    return;
  }
  if (a === "play" || a === "restart") {
    const restart = a === "restart";
    if (restart && !confirm(`Start “${v.title}” from the beginning? Your saved position at ${timeLabel(v.position)} will be replaced.`)) return;
    if ((state.playerPrefs?.player || "app") === "app") {
      await window.reelPlayer.open(v,source,restart);
      return;
    }
    try {
      await api("play", { id, restart });
    } catch (error) {
      await load(true);
      throw error;
    }
    await load();
    return;
  }
  if (["title", "suggest", "series"].includes(a)) {
    const r = a === "suggest" ? results[id] :
      group || a === "series" ? groups().find(x => x.group && norm(x.series) === norm(v.series)) : v;
    if (!r) return;
    const from = source?.querySelector(".poster,img")?.getBoundingClientRect();
    history.replaceState(librarySnapshot(a === "title" ? source : null), "");
    selection = {id:r.id,group:!!r.group,series:r.series};
    series = r.group ? r.series : "";
    season = null;
    history.pushState({category,series,season,selection}, "", "#title-"+r.id+(r.group?"-series":""));
    search.value = "";
    search.blur();
    hide();
    render();
    window.scrollTo(0,0);
    enterTitle(from);
    return;
  }
  if (a === "return-title") {
    if (history.state?.selection) history.back();
    else return run("home");
    return;
  }
  if (["home", "nav", "back", "season"].includes(a)) {
    const saved=librarySnapshot();
    if (selection && a !== "season") {
      selection = null;
      history.replaceState({category}, "", location.pathname);
    }
    const before = a === "season" && $(".seasons .active")?.getBoundingClientRect();
    if (a === "season") season = +id;
    else {
      series = "";
      const oldCategory = category;
      category = a === "back" ? previous?.category || "Home" : name || "Home";
      if ((oldCategory !== category || history.state?.streamTitle) && [oldCategory, category].some(k=>k==="Find torrents" || k==="Streaming")) {
        history.replaceState(saved, "");
        history.pushState({category}, "", category === "Find torrents" ? "#find-torrents" : category==="Streaming" ? "#stream" : location.pathname);
      }
    }
    search.value = a === "back" ? previous?.q || "" : "";
    hide();
    if (a === "season") {
      render();
      switchSeason(before);
    } else return changePage(()=>{
      render();
      if (category === "Find torrents") $("#releaseQuery").focus();
      window.scrollTo(0,a==="back" ? previous?.y || 0 : 0);
    },a==="back");
    return;
  }
  if (a === "stop") {
    await api("stop");
    stopped = true;
    clearTimeout(timer);
    $("#settings").close();
    $("main").innerHTML =
      '<section class="library"><h2>Reelroom has stopped.</h2><p>Close this tab and use the desktop shortcut to reopen your library.</p></section>';
    $("header").hidden = true;
    return;
  }
  if (a === "remove") {
    if (
      !confirm(
        "Remove this folder from your library? Your files will stay on disk.",
      )
    )
      return;
    await api("remove", { path: state.roots[id].path });
  } else if (a === "clearKey") {
    await api("key", { key: "" });
    $("#key").value = "";
  } else if (a === "reset") {
    if (
      !confirm(
        "Restore detected details and remove the custom cover for this video?",
      )
    )
      return;
    await api("edit", { id: editing, reset: true });
    $("#editor").close();
  } else if (a === "refresh" || a === "add") {
    await api(a);
    if (a === "refresh") toast("Checking your video folders…");
  }
  await load(true);
}
document.addEventListener("click", async (e) => {
  if (!e.target.closest(".search")) hide();
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.slide) {
    const shelf = b.closest(".rail").querySelector(".shelf");
    shelf.scrollBy({
      left: Number(b.dataset.slide) * shelf.clientWidth * 0.85,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    return;
  }
  if (b.hasAttribute("data-close")) {
    b.closest("dialog").close();
    return;
  }
  if (!b.dataset.act) return;
  if (b.matches(".unavailable .card[data-act=play]")) {
    toast("Unavailable on your drives. Reconnect the drive and refresh.");
    motion.play(b, [0,-4,3,-2,0].map(x=>({transform:"translateX("+motion.distance(x)+"px)"})));
    return;
  }
  b.disabled = true;
  try {
    await run(
      b.dataset.act,
      b.dataset.id,
      b.dataset.name,
      b.dataset.group === "true", b,
    );
  } catch (e) {
    toast(e.message);
  } finally {
    b.disabled = false;
  }
});
search.oninput = () => {
  suggestions();
};
search.onfocus = suggestions;
search.onkeydown = (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    suggest.classList.add("rr-escape");
    hide();
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    if (results.length) run("suggest", Math.max(0,selected)).catch((e) => toast(e.message));
    else hide();
    return;
  }
  if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
  e.preventDefault();
  if (suggest.hidden) suggestions();
  if (!results.length) return;
  const previousIndex=selected;
  selected =
    selected < 0
      ? e.key === "ArrowDown"
        ? 0
        : results.length - 1
      : (selected + (e.key === "ArrowDown" ? 1 : -1) + results.length) %
        results.length;
  moveHighlight(suggest,previousIndex,selected);
  Array.from(suggest.children).forEach((b, i) => {
    b.classList.toggle("selected", i === selected);
    b.setAttribute("aria-selected", i === selected);
  });
  search.setAttribute("aria-activedescendant", "opt" + selected);
  suggest.children[selected].scrollIntoView({ block: "nearest" });
};
$("#keyForm").onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api("key", { key: $("#key").value });
    $("#key").value = "";
    await load(true);
    toast("Saved. Checking for posters…");
  } catch (e) {
    toast(e.message);
  }
};
form.onsubmit = async (e) => {
  e.preventDefault();
  try {
    let data = Object.fromEntries(new FormData(form));
    data.id = editing;
    let f = $("#upload").files[0];
    if (f) {
      if (f.size > 10000000) throw Error("Choose an image under 10 MB.");
      let bytes = new Uint8Array(await f.arrayBuffer()),
        s = "";
      for (let i = 0; i < bytes.length; i += 8192)
        s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      data.image = btoa(s);
    }
    await api("edit", data);
    $("#editor").close();
    await load(true);
    toast("Changes saved");
  } catch (e) {
    toast(e.message);
  }
};
if (location.search === "?launch") {
  history.replaceState(null, "", "/");
  api("launch").catch((e) => toast(e.message));
}
window.addEventListener("DOMContentLoaded", () => {
  selection = history.state?.selection || null;
  if (selection) {
    category = history.state.category;
    series = history.state.series;
    season = history.state.season;
  }
  load(true);
});

// Motion primitives shared by the three deferred scripts. CSS owns all timing.
const motion = (() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const css = getComputedStyle(document.documentElement);
  const token = key => css.getPropertyValue("--" + key).trim();
  const ms = key => parseFloat(token(key==="stagger-step" ? key : "dur-"+key)) / Number(token("motion-speed"));
  const distance = px => reduced.matches ? 0 : px * Number(token("motion-intensity"));
  function play(el, frames, duration="base", ease="out", delay=0) {
    if (!el?.animate) return;
    if (reduced.matches) {
      frames = frames.map(({opacity}) => ({opacity:opacity ?? 1}));
      if (frames.every(f=>f.opacity === 1)) return;
      duration="fast"; delay=0;
    }
    return el.animate(frames, {duration:ms(duration),easing:token("ease-"+ease),delay,fill:"backwards"});
  }
  function rise(el, y=12, delay=0) {
    return play(el,[{opacity:0,transform:"translateY("+distance(y)+"px)"},{opacity:1,transform:"none"}],"base","out",delay);
  }
  function flip(el, from, scale=false, duration="base") {
    if (!from || !el || reduced.matches) return;
    const to = el.getBoundingClientRect();
    if (!to.width || !to.height || !from.width) return;
    const x = from.left-to.left+(from.width-to.width)/2;
    const y = from.top-to.top+(from.height-to.height)/2;
    const transform = "translate("+x+"px,"+y+"px)" + (scale ? " scale("+from.width/to.width+","+from.height/to.height+")" : "");
    return play(el,[{transform},{transform:"none"}],duration);
  }
  return {play,rise,flip,reduced,distance,ms,token};
})();

// 3. Observe visible cards only. Keep first-view effects stable through scan rerenders.
const seenCards = new Set();
const cardObserver = new IntersectionObserver(entries => {
  const counts=new Map();
  for (const {target,isIntersecting} of entries) {
    if (!isIntersecting || !target.isConnected) continue;
    cardObserver.unobserve(target);
    const card = target.querySelector(".card");
    if (!card) continue;
    const index=counts.get(target.parentElement) || 0;
    counts.set(target.parentElement,index+1);
    const poster=card.querySelector(".poster"), img=poster?.querySelector("img");
    poster?.classList.toggle("rr-loading",img ? !img.complete : state.status.busy);
    const key = [target.closest(".rail")?.querySelector("h3")?.textContent,
      card.dataset.id || img?.src || card.href,card.querySelector("b")?.textContent].join("|");
    if (target.closest(".episode-grid") && target.parentElement.dataset.entering)
      motion.rise(target,12,Math.min(4,index)*motion.ms("stagger-step"));
    if (seenCards.has(key)) continue;
    seenCards.add(key);
    target.classList.add("rr-seen");
    if (!target.closest(".episode-grid")) {
      motion.rise(target,10,Math.min(4,index)*motion.ms("stagger-step"));
    }
  }
});
function observeCards(root) {
  root.querySelectorAll(".rail").forEach(el=>railReveal.observe(el));
  root.querySelectorAll("article:has(> .card)").forEach(el=>cardObserver.observe(el));
}

// Snapshot only the visible Continue watching row. The API and progress stay untouched.
function watchingExit(id) {
  const tools = [...document.querySelectorAll('[data-act="dismiss-watching"]')];
  const positions = new Map();
  for (const b of tools) {
    const card = b.closest("article"), rect = card.getBoundingClientRect();
    if (rect.right < 0 || rect.left > innerWidth || rect.top > innerHeight || rect.bottom < 0) continue;
    positions.set(b.dataset.id,rect);
    if (b.dataset.id === String(id)) {
      const ghost = card.querySelector(".poster").cloneNode(true);
      const bounds = card.querySelector(".poster").getBoundingClientRect();
      ghost.inert = true;
      ghost.style.cssText = `position:fixed;pointer-events:none;z-index:5;left:${bounds.left}px;top:${bounds.top}px;width:${bounds.width}px;height:${bounds.height}px`;
      document.body.append(ghost);
      motion.play(ghost,[{opacity:1,transform:"none"},{opacity:0,transform:"scale(.86)"}],"fast","in").onfinish=()=>ghost.remove();
    }
  }
  return () => document.querySelectorAll('[data-act="dismiss-watching"]').forEach(b=>{
    motion.flip(b.closest("article"),positions.get(b.dataset.id));
  });
}

// 5. Keep coordinates and identity in history, never DOM nodes.
history.scrollRestoration="manual";
function librarySnapshot(source) {
  return {streamTitle:history.state?.streamTitle,category,series,season,selection,y:scrollY,
    shelves:[...document.querySelectorAll("#content .rail")].map(r=>[r.querySelector("h3").textContent,r.querySelector(".shelf").scrollLeft]),
    origin:source && {hero:source.matches(".hero-info"),id:source.dataset.id,
      shelf:source.closest(".rail")?.querySelector("h3").textContent}};
}
function restoreLibrary(saved, from) {
  const offsets=new Map(saved?.shelves);
  let parent=$("#content");
  for (const rail of document.querySelectorAll("#content .rail")) {
    const key=rail.querySelector("h3").textContent;
    if (offsets.has(key)) rail.querySelector(".shelf").scrollLeft=offsets.get(key);
    if (key===saved?.origin?.shelf) parent=rail;
  }
  window.scrollTo(0,saved?.y || 0);
  if (!saved?.origin || !from?.width || from.bottom<=0 || motion.reduced.matches) return;
  const card=saved.origin.hero ? $("#hero .hero-info") :
    [...parent.querySelectorAll(".card")].find(c=>c.dataset.id===saved.origin.id);
  const target=card?.querySelector("img"), to=target?.getBoundingClientRect();
  if (!to?.width) return;
  // A fixed clone can cross a clipped shelf without changing scroll geometry.
  const ghost=target.cloneNode();
  ghost.loading="eager";
  ghost.inert=true;
  ghost.style.cssText=`position:fixed;z-index:8;object-fit:cover;border-radius:10px;pointer-events:none;left:${to.left}px;top:${to.top}px;width:${to.width}px;height:${to.height}px`;
  document.body.append(ghost);
  const flight=motion.flip(ghost,from,true,"slow");
  if (!flight) return ghost.remove();
  flight.onfinish=flight.oncancel=()=>ghost.remove();
  motion.play(target,[{opacity:0},{opacity:0,offset:.78},{opacity:1}],"slow");
}
function enterTitle(from) {
  const page=$("#titlePage");
  page.dataset.entering="true";
  motion.flip(page.querySelector(".feature-cover"),from,true,"slow");
  page.querySelectorAll(".eyebrow,h1,.title-meta,.genres,.actions").forEach((el,i)=>motion.rise(el,12,i*motion.ms("stagger-step")));
}
function switchSeason(before) {
  const tab=$(".seasons .active");
  if (!tab || !before) return;
  const after=tab.getBoundingClientRect();
  tab.style.setProperty("--rr-from", `translate(${before.x-after.x+(before.width-after.width)/2}px,${before.y-after.y}px) scaleX(${before.width/after.width})`);
  tab.classList.add("rr-switch");
}

// 1. Page changes only. Never snapshot playback, scans or search input.
let routing;
function changePage(update, back=false) {
  const root=document.documentElement;
  const before=$("nav .active")?.getBoundingClientRect();
  function commit() {
    update();
    const tab=$("nav .active");
    if (!tab || !before || motion.reduced.matches) return;
    const after=tab.getBoundingClientRect();
    tab.style.setProperty("--rr-from",`translate(${before.x-after.x}px,${before.bottom-after.bottom}px) scaleX(${before.width/after.width})`);
    tab.classList.add("rr-switch");
  }
  routing?.skipTransition();
  if (!document.startViewTransition || motion.reduced.matches || $("#cinema").open) {
    commit();
    motion.rise($("main"),back ? -12 : 12);
    return;
  }
  root.classList.add("rr-routing");
  root.classList.toggle("rr-back",back);
  const transition=routing=document.startViewTransition(commit);
  transition.finished.finally(()=>{
    if (routing===transition) {
      root.classList.remove("rr-routing","rr-back");
      routing=null;
    }
  });
  return transition.updateCallbackDone;
}
const seenRails=new Set(), loadedArt=new Set();
const railReveal=new IntersectionObserver(entries=>{
  for (const {target,isIntersecting} of entries) {
    if (!isIntersecting || !target.isConnected) continue;
    railReveal.unobserve(target);
    const key=target.querySelector("h3").textContent;
    if (seenRails.has(key)) continue;
    seenRails.add(key);
    motion.play(target,[{opacity:.12,transform:"translateY("+motion.distance(24)+"px)"},{opacity:1,transform:"none"}],"slow");
  }
});
function finishArt(img) {
  const parent=img.closest(".poster,.release-cover");
  if (!parent) return;
  parent.classList.remove("rr-loading");
  if (img.naturalWidth && !loadedArt.has(img.src)) {
    loadedArt.add(img.src);
    parent.classList.add("rr-loaded");
  }
}
for (const type of ["load","error"]) document.addEventListener(type,e=>{
  if (e.target instanceof HTMLImageElement) finishArt(e.target);
},true);

// 2. Keep the clock and the image pan on the same timeline, including pauses.
let heroEffects=[];
function syncHero() {
  const hero=$("#hero");
  const paused=document.hidden || !!$("dialog[open]") || hero.matches(":focus-within");
  for (const effect of heroEffects) {
    if (paused && effect.playState==="running") effect.pause();
    if (!paused && effect.playState==="paused") effect.play();
  }
}
new MutationObserver(syncHero).observe(document.body,{attributes:true,subtree:true,attributeFilter:["open"]});
document.addEventListener("visibilitychange",syncHero);
for (const event of ["focusin","focusout"]) $("#hero").addEventListener(event,()=>queueMicrotask(syncHero));
function animateFeature(hero,old,rotate,elapsed) {
  heroEffects=[];
  const photo=hero.querySelector(".backdrop");
  if (old) {
    for (const {el,x,y,width,height} of old) {
      el.inert=true;
      el.setAttribute("aria-hidden","true");
      el.classList.add("rr-old");
      Object.assign(el.style,{left:x+"px",top:y+"px",width:width+"px",height:height+"px",margin:"0"});
      hero.append(el);
      const bg=el.matches(".backdrop");
      const anim=motion.play(el,[{opacity:bg ? .79 : 1,transform:el.style.transform||"none"},
        {opacity:0,transform:bg ? el.style.transform : "translateX("+motion.distance(-15)+"px)"}],bg?"hero":"fast","in");
      anim.onfinish=()=>el.remove();
      heroEffects.push(anim);
    }
    heroEffects.push(motion.play(hero.querySelector(".copy:not(.rr-old)"),[
      {opacity:0,transform:"translateX("+motion.distance(18)+"px)"},{opacity:1,transform:"none"}],"slow","out",motion.ms("fast")*.65));
    const poster=hero.querySelector(".feature-cover:not(.rr-old)");
    if (poster) heroEffects.push(motion.play(poster,[{opacity:0,transform:"scale(.94)"},{opacity:1,transform:"none"}],"slow"));
  }
  if (!rotate) return;
  const line=document.createElement("span");
  line.className="rr-clock";
  line.setAttribute("aria-hidden","true");
  hero.append(line);
  heroTimer=line.animate(motion.reduced.matches ? [{opacity:0},{opacity:0}] : [{transform:"scaleX(0)"},{transform:"scaleX(1)"}],15000);
  heroTimer.onfinish=()=>{if (line.isConnected && !hero.hidden) renderFeature(groups(),true);};
  heroEffects.push(heroTimer);
  if (photo && !motion.reduced.matches) {
    const zoom=photo.animate([{transform:"scale(1)"},{transform:"scale("+(1+motion.distance(.045))+")"}],15000);
    zoom.currentTime=elapsed;
    heroEffects.push(zoom);
  }
  heroTimer.currentTime=elapsed;
  syncHero();
}

// 6. Preserve the live combobox and its ARIA option IDs.
function showOptions(list, opening=true) {
  list.classList.remove("rr-escape");
  if (!opening || list.hidden) return;
  motion.rise(list,-8);
  [...list.children].forEach((el,i)=>motion.rise(el,-5,i*motion.ms("stagger-step")/2));
}
function moveHighlight(list,previous,current) {
  const row=list.children[current], old=list.children[previous];
  row.style.setProperty("--rr-from","translateY("+motion.distance(old ? old.offsetTop-row.offsetTop : 0)+"px)");
}

// 7. Update only when the scanner's status actually changes.
let successTimer;
function scanFeedback() {
  const button=$('[data-act="refresh"]');
  if (!button) return;
  const scanning=button.classList.contains("rr-scanning");
  button.classList.toggle("rr-scanning", !!state.status.busy);
  if (state.status.busy) button.classList.remove("rr-complete");
  if (scanning && !state.status.busy && state.status.message?.startsWith("Up to date")) {
    clearTimeout(successTimer);
    button.classList.add("rr-complete");
    successTimer=setTimeout(()=>button.classList.remove("rr-complete"),1400);
  }
}


// Trailers stay inside a native dialog. Reset the frame to stop sound on Escape.
const trailerPlayer = $("#trailerPlayer");
document.addEventListener("click", e => {
  const link = e.target.closest(".trailer");
  if (!link) return;
  e.preventDefault();
  const url = new URL(link.href);
  const key = url.searchParams.get("v");
  const imdb = url.pathname.match(/^\/video\/(vi\d+)\/$/);
  const src = key && /^[\w-]{11}$/.test(key)
    ? "https://www.youtube-nocookie.com/embed/"+key+"?autoplay=1&rel=0"
    : imdb && "https://www.imdb.com/videoembed/"+imdb[1]+"/";
  if (!src) return;
  trailerPlayer.querySelector("strong").textContent = link.title;
  trailerPlayer.querySelector("a").href = link.href;
  // Insert with src already assigned so the player adds no Back history entry.
  const frame = $("#trailerTemplate").content.firstElementChild.cloneNode();
  frame.src = src;
  trailerPlayer.querySelector("a").before(frame);
  trailerPlayer.showModal();
});
trailerPlayer.onclose = () => trailerPlayer.querySelector("iframe")?.remove();

// Cover actions share the existing search and episode filters.
function localCover(card) {
  if (card.closest(".stream-card")) return streams.lookup(card);
  if (card.dataset.group === "true") return groups().find(g=>g.group && g.id === +card.dataset.id);
  if (card.dataset.id) return item(card.dataset.id);
  const id = card.parentElement.querySelector(".imdb[href]")?.href.match(/tt\d+/)?.[0];
  if (!id) return;
  return groups().find(g=>(g.group ? g.seriesImdb : g.imdb)?.id === id);
}
function findCover(article) {
  const card = article.querySelector(".card");
  const missing = article.querySelector(".find-missing");
  if (missing) return missing.click();
  if (!card.dataset.id && !card.matches(".catalog-card")) return card.click();
  const v = localCover(card);
  if (v && tv(v) && !v.group && v.seriesImdb?.id)
    return findEpisode(v, v.season+":"+v.episode);
  const isSeries = v ? tv(v) : card.dataset.kind === kinds[1];
  const title = v?.series && isSeries ? v.series : card.querySelector("b").textContent;
  const info = v ? (isSeries ? v.seriesImdb : v.imdb) :
    {id:card.href.match(/tt\d+/)?.[0],score:null};
  history.replaceState(librarySnapshot(),"");
  history.pushState({category:"Find torrents"},"","#find-torrents");
  category = "Find torrents";
  selection = season = null;
  series = "";
  releaseKind.value = isSeries ? "series" : "movie";
  releaseQuery.value = title;
  render();
  window.scrollTo(0,0);
  return searchReleases(info?.id ? {...info,title,year:v?.year} : undefined);
}

// A single non-modal preview floats outside the scrolling shelf.
const peek = document.createElement("aside");
peek.id = "coverPeek";
peek.hidden = true;
document.body.append(peek);
let hoveredCover, peekTimer, leaveTimer;
function closePeek() {
  clearTimeout(peekTimer);
  clearTimeout(leaveTimer);
  hoveredCover = null;
  peek.hidden = true;
}
function previewCover(article) {
  const card = article.querySelector(".card");
  if (!article.isConnected || !article.matches(":hover") || document.querySelector("dialog[open]")) return closePeek();
  const v = localCover(card);
  const target = v?.group ? v.playTarget : v;
  const rect = card.querySelector(".poster").getBoundingClientRect();
  const facts = v ? featureFacts(v) : card.querySelector("small")?.textContent;
  const score = article.querySelector(".imdb-score")?.textContent;
  const label = target?.available ? (canResume(target) ? "Resume · "+timeLabel(target.position) : "Play")
    : article.querySelector(".cover-find") ? "Find this" : "";
  peek.innerHTML = `<strong>${esc(card.querySelector("b").textContent)}</strong>
    <small>${esc(facts)}${score ? " · "+esc(score) : ""}</small><p></p>
    ${label ? `<button class="red">${icon(target?.available ? "play" : "search")}${label}</button>` : ""}`;
  peek.hidden = false;
  const place = () => {
    const x = Math.max(10,Math.min(innerWidth-peek.offsetWidth-10,rect.left+(rect.width-peek.offsetWidth)/2));
    const y = rect.top-peek.offsetHeight;
    peek.style.left = x+"px";
    peek.style.top = Math.max(8,y>68 ? y+2 : Math.min(innerHeight-peek.offsetHeight-8,rect.top+4))+"px";
  };
  place();
  peek.onclick = e => {
    if (!e.target.closest("button")) return;
    closePeek();
    if (target?.remote) streams.choose(target,card);
    else if (target?.available) run("play",target.id,null,false,card).catch(err=>toast(err.message));
    else findCover(article);
  };
  if (v && v.kind !== kinds[2]) {
    const story = peek.querySelector("p");
    (v.remote ? streams.details(v) : api("details",{id:v.id,group:!!v.group})).then(data=>{
      if (!story.isConnected || hoveredCover !== article || !data.overview) return;
      story.textContent = data.overview;
      place();
    }).catch(()=>{});
  }
}
document.addEventListener("pointerover", e => {
  if (e.pointerType !== "mouse") return;
  const article = e.target.closest("main article");
  if (peek.contains(e.target) || (article && article === hoveredCover)) {
    clearTimeout(leaveTimer);
    return;
  }
  if (!article?.querySelector(":scope > .card .poster") || !e.target.closest(".poster,.quick-zone,.cover-find,.card-tools,.versions")) return;
  closePeek();
  hoveredCover = article;
  peekTimer = setTimeout(()=>previewCover(article),3000);
});
document.addEventListener("pointerout", e => {
  if (!hoveredCover || (!hoveredCover.contains(e.target) && !peek.contains(e.target))) return;
  if (e.relatedTarget instanceof Node && (hoveredCover.contains(e.relatedTarget) || peek.contains(e.relatedTarget))) return;
  leaveTimer = setTimeout(closePeek,160);
});
document.addEventListener("click",e=>{
  const badge = e.target.closest(".cover-find");
  if (badge) findCover(badge.closest("article"));
  closePeek();
});
document.addEventListener("keydown",e=>{if(e.key==="Escape") closePeek();});
window.addEventListener("scroll",closePeek,true);
window.addEventListener("resize",closePeek);
window.addEventListener("blur",closePeek);
