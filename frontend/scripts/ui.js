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
  category = location.hash === "#find-torrents" ? "Find torrents" : "Home",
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
      ? files.filter((v) => v.opened && !v.finished && !v.hiddenFromContinue)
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
      const rank = x => x.finished ? 0 : x.position ? 2 : 1;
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
  return `<a class="imdb" href="https://www.imdb.com/title/${info.id}/" target="_blank" rel="noopener noreferrer" aria-label="${label}" title="${label}"><span class="imdb-score"><b>IMDb</b> ${score} <span aria-hidden="true">↗</span></span>${votes ? `<span class="imdb-votes">${votes}</span>` : ""}</a>`;
}
function watchBadge(v) {
  if (v.group || (!v.finished && !(v.position > 0))) return "";
  return `<span class="watch-badge">${v.finished ? "✓ Completed" : "Resume · " + timeLabel(v.position)}</span>`;
}
function cover(v, direct = true) {
  return `<span class="poster">${v.art ? `<img loading="lazy" src="/art/${esc(v.art)}" alt="">` : `<strong>${esc(v.title)}</strong>`}${watchBadge(v)}${!direct || v.available === false ? "" : `<span class="play-overlay" aria-hidden="true">${icon("play")}</span>`}</span>`;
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
  const quickLabel = target && esc((target.position && !target.finished ? "Resume " : "Play ") + v.title + (v.group ? " · " + episode(target) : ""));
  const quick = target?.available && v.kind !== kinds[2]
    ? `<div class="quick-zone"><button class="quick-play" data-act="play" data-id="${target.id}" aria-label="${quickLabel}" title="${quickLabel}">${icon("play")}</button></div>` : "";
  const runtime = tv(v) && !v.group && (v.duration || v.publishedMinutes)
    ? `<span class="episode-time" title="${v.duration ? 'File duration' : 'Published runtime via TMDB'}">${v.duration ? timeLabel(v.duration) : v.publishedMinutes + " min"}</span>` : "";
  return `<article class="${v.available === false ? "unavailable" : ""}">
    <button class="card" data-act="${v.kind === kinds[2] ? "play" : "title"}" data-group="${!!v.group}" data-id="${v.id}" title="${esc(v.title)}">
      ${cover(v, v.kind === kinds[2])}${part}${status}<b>${esc(v.title)}</b>
      <small>${runtime}${esc(detail(v))}</small>
    </button>${quick}${rating(v)}${versions}<div class="card-tools">${remove}${edit}</div></article>`;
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
  return `<article><a class="card catalog-card" href="${url}" target="_blank" rel="noopener noreferrer" aria-label="View ${esc(v.title)} on IMDb"><span class="poster">${v.art ? `<img loading="lazy" src="/art/${esc(v.art)}" alt="">` : `<strong>${esc(v.title)}</strong>`}<span class="play-overlay" aria-hidden="true">↗</span></span><b>${esc(v.title)}</b><small>${esc(v.kind)} · ${esc(v.date || "")}</small></a>${rating({ title: v.title, imdb: { id: v.id, score: v.score, votes: v.votes } })}</article>`;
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
        v.opened &&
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
  const facts = [date, runtime, v.group && detail(v), data.certificate, v.group && data.status, v.collection].filter(Boolean);
  return facts.map(value => `<span>${esc(value)}</span>`).join("");
}

function trailerLinks(data) {
  const links = [];
  if (/^vi\d+$/.test(data.imdbTrailer))
    links.push(["IMDb trailer", "https://www.imdb.com/video/" + data.imdbTrailer + "/"]);
  for (const clip of data.trailers || []) {
    if (/^[\w-]{11}$/.test(clip.key))
      links.push([clip.name, "https://www.youtube.com/watch?v=" + clip.key]);
  }
  return links.map(([name, url], i) => `<a class="trailer" href="${url}" target="_blank" rel="noopener noreferrer" title="${esc(name)}">${icon("play")}${i ? esc(name) : "Watch trailer"} ↗</a>`).join("");
}

const pendingTitles = new Map();
function renderTitle(v) {
  const page = $("#titlePage");
  const image = v.backdrop || v.frame || v.art;
  const target = v.group ? v.playTarget : v;
  const label = v.group ? "TV series" : tv(v) ? detail(v) : v.kind === kinds[0] ? "Movie" : "Video";
  const resume = target?.position && !target.finished;
  const action = target?.available
    ? `<button class="red" data-act="play" data-id="${target.id}">${icon("play")}${resume ? "Resume" : "Play"}${v.group ? " · " + episode(target) : ""}${resume ? " · " + timeLabel(target.position) : ""}</button>`
    : '<span class="offline-label">Unavailable on your drives. Reconnect your drive and refresh.</span>';
  page.innerHTML = `${image ? `<img class="backdrop" src="/art/${esc(image)}" alt="">` : ""}
    <div class="title-copy">
      <div class="title-nav"><button class="plain" data-act="return-title">← Back</button>
        <button class="plain" data-act="edit" data-id="${v.id}" data-group="${!!v.group}">${icon("edit")} Edit details</button></div>
      <div class="eyebrow">${esc(label)}</div><h1>${esc(v.title)}</h1>
      <div class="title-meta">${rating(v)}<div class="facts">${titleFacts(v,{})}</div></div>
      <div class="genres"></div>
      <div class="actions">${action}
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
    const story = summary.querySelector(".story");
    if (story.scrollHeight > story.clientHeight + 1) {
      const toggle = document.createElement("button");
      toggle.className = "plain story-toggle";
      toggle.textContent = "Read more";
      toggle.setAttribute("aria-expanded","false");
      toggle.onclick = () => {
        const expanded = story.classList.toggle("expanded");
        toggle.textContent = expanded ? "Show less" : "Read more";
        toggle.setAttribute("aria-expanded",String(expanded));
      };
      story.after(toggle);
    }
  });
}
function render() {
  const offsets = new Map(
    [...document.querySelectorAll(".rail")].map((rail) => [
      rail.querySelector("h3").textContent,
      rail.querySelector(".shelf").scrollLeft,
    ]),
  );
  railObserver.disconnect();
  let list = groups(),
    hero = $("#hero"),
    heading = $("#heading"),
    body = $("#content");
  $("nav").innerHTML = ["Home", ...kinds, "Find torrents"]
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
  hero.hidden = !!(chosen || series || category !== "Home");
  const finding = category === "Find torrents";
  $("#releasePage").hidden = !finding;
  body.closest(".library").hidden = finding || !!(chosen && !chosen.group);
  search.closest(".search").hidden = finding;
  if (finding) {
    if (!$("#releaseQuery").value.trim()) browseReleases();
    return;
  }
  const { video: v, label } = homeFeature(list);
  const backdrop =
    v && (tv(v) && !v.group ? v.art : v.backdrop || v.frame || v.art);
  if (!hero.hidden)
    hero.innerHTML = v
      ? `${backdrop ? `<img class="backdrop" src="/art/${backdrop}" alt="">` : ""}<div class="copy"><div class="eyebrow">${label}</div><h1>${esc(v.title)}</h1><p>${esc(detail(v))}</p>${rating(v)}<div class="actions"><button class="red" data-act="${v.group ? "series" : "play"}" data-id="${v.id}">${icon("play")}${v.group ? "View episodes" : v.position && !v.finished ? "Resume at " + timeLabel(v.position) : "Play"}</button>${label === "Continue watching" ? `<button data-act="finish" data-id="${v.id}">Mark as watched</button>` : ""}</div></div>${v.art ? `<button class="feature-cover hero-info ${tv(v) && !v.group ? "landscape" : ""}" data-act="title" data-id="${v.id}" data-group="${!!v.group}" aria-label="Details for ${esc(v.title)}"><img src="/art/${esc(v.art)}" alt=""></button>` : ""}`
      : `<div class="copy"><div class="eyebrow">Your local collection</div><h1>Your private<br>cinema<em>.</em></h1><p>Bring your movies, series and personal videos together. Choose a folder to start your library.</p><div class="actions"><button class="red" data-act="add">${icon("folder")}Add video folder</button></div></div>`;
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
    const seasons = [...new Set(eps.map((v) => v.season))];
    if (!seasons.includes(season)) season = seasons[0];
    heading.textContent = chosen ? "Episodes" : series;
    body.innerHTML =
      (chosen ? "" : `<button data-act="back">← Back to library</button> ${rating({ ...eps[0], group: true, title: series })}`) +
      `<div class="seasons">${seasons.map((n) => `<button class="${n === season ? "active" : ""}" data-act="season" data-id="${n}">Season ${n}</button>`).join("")}</div>` +
      catalogGrid(
        eps.filter((v) => v.season === season),
        true,
      );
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
    ]);
    $("#status").textContent =
      `${data.items.length} video${data.items.length === 1 ? "" : "s"} · ${data.status.message}`;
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
async function run(a, id, name, group) {
  const v = item(id);
  if (a === "dismiss-watching") {
    await api(a, { id });
    await load(true);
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
  if (a === "play") {
    if ((state.playerPrefs?.player || "app") === "app") {
      await window.reelPlayer.open(v);
      return;
    }
    try {
      await api("play", { id });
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
    history.replaceState({category,series,season,selection,y:scrollY}, "");
    selection = {id:r.id,group:!!r.group,series:r.series};
    series = r.group ? r.series : "";
    season = null;
    history.pushState({category,series,season,selection}, "", "#title-"+r.id+(r.group?"-series":""));
    search.value = "";
    search.blur();
    hide();
    render();
    window.scrollTo(0,0);
    return;
  }
  if (a === "return-title") {
    if (history.state?.selection) history.back();
    else return run("home");
    return;
  }
  if (["home", "nav", "back", "season"].includes(a)) {
    if (selection && a !== "season") {
      selection = null;
      history.replaceState({category}, "", location.pathname);
    }
    if (a === "season") season = +id;
    else {
      series = "";
      const oldCategory = category;
      category = a === "back" ? previous?.category || "Home" : name || "Home";
      if (oldCategory !== category && [oldCategory, category].includes("Find torrents")) {
        history.replaceState({category: oldCategory}, "");
        history.pushState({category}, "", category === "Find torrents" ? "#find-torrents" : location.pathname);
      }
    }
    search.value = a === "back" ? previous?.q || "" : "";
    hide();
    render();
    if (category === "Find torrents") $("#releaseQuery").focus();
    if (a !== "season") window.scrollTo(0, a === "back" ? previous?.y || 0 : 0);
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
  b.disabled = true;
  try {
    await run(
      b.dataset.act,
      b.dataset.id,
      b.dataset.name,
      b.dataset.group === "true",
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
  selected =
    selected < 0
      ? e.key === "ArrowDown"
        ? 0
        : results.length - 1
      : (selected + (e.key === "ArrowDown" ? 1 : -1) + results.length) %
        results.length;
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
